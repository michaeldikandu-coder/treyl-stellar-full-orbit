package main

import (
	"context"
	"crypto/sha256"
	"encoding/base32"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
)

// No signing material is stored here. Only the Treyl treasury passkey can
// authorize a createAccount transaction. Each digest can fund one address.
const activationSchema = `
CREATE TABLE IF NOT EXISTS activation_access (
 token bytea PRIMARY KEY, owner text NOT NULL, purpose text NOT NULL, expires timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS stellar_activations (
 id text PRIMARY KEY, owner text NOT NULL, destination text NOT NULL, recipient text NOT NULL,
 funder text NOT NULL, micros text NOT NULL, digest text UNIQUE NOT NULL,
 checked_at timestamptz, created timestamptz NOT NULL DEFAULT now(), state text NOT NULL DEFAULT 'checking',
 payout text UNIQUE);
CREATE UNIQUE INDEX IF NOT EXISTS one_stellar_activation ON stellar_activations(destination) WHERE state <> 'failed';
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_activation ON stellar_activations(owner) WHERE state IN ('checking','paid');
CREATE TABLE IF NOT EXISTS activation_alerts (
 order_id text PRIMARY KEY REFERENCES stellar_activations(id) ON DELETE CASCADE,
 created timestamptz NOT NULL DEFAULT now(), attempted timestamptz NOT NULL DEFAULT now(), sent timestamptz);
CREATE TABLE IF NOT EXISTS activation_automation (
 order_id text PRIMARY KEY REFERENCES stellar_activations(id), digest text UNIQUE NOT NULL,
 signed_at timestamptz, tx_hash text UNIQUE, expires timestamptz);
CREATE TABLE IF NOT EXISTS activation_worker (
 funder text PRIMARY KEY, recipient text NOT NULL, micros text NOT NULL, seen timestamptz NOT NULL);`

const activationXLM = "1.5100000"
const activationStroops int64 = 15100000

type treasury struct {
	gateway
	Sui, Stellar, Micros string
	Automatic            bool
}
type activationRow struct {
	ID, Owner, Destination, Recipient, Funder, Micros, Digest, State string
	Created                                                          time.Time
}

const activationCols = "id,owner,destination,recipient,funder,micros,digest,state,created"

func validStellarAccount(a string) bool {
	if !stellar.MatchString(a) {
		return false
	}
	raw, err := base32.StdEncoding.DecodeString(a)
	if err != nil || len(raw) != 35 || raw[0] != 48 {
		return false
	}
	var crc uint16
	for _, b := range raw[:33] {
		crc ^= uint16(b) << 8
		for i := 0; i < 8; i++ {
			if crc&0x8000 != 0 {
				crc = (crc << 1) ^ 0x1021
			} else {
				crc <<= 1
			}
		}
	}
	return binary.LittleEndian.Uint16(raw[33:]) == crc
}

func configuredTreasury(g gateway) (treasury, bool) {
	a := treasury{g, os.Getenv("TREYL_ACTIVATION_SUI"), os.Getenv("TREYL_ACTIVATION_STELLAR"), os.Getenv("TREYL_ACTIVATION_MICROS"), os.Getenv("TREYL_ACTIVATION_AUTOMATIC") == "true"}
	n, err := strconv.ParseUint(a.Micros, 10, 63)
	mode := os.Getenv("TREYL_ACTIVATION_AUTOMATIC")
	enabled := (mode == "" || mode == "false" || mode == "true") && g.db != nil && wallet.MatchString(a.Sui) && a.Sui != "0x"+strings.Repeat("0", 64) && validStellarAccount(a.Stellar) && err == nil && n > 0 && strconv.FormatUint(n, 10) == a.Micros
	return a, enabled
}
func mountActivation(api chi.Router, g gateway) error {
	a, enabled := configuredTreasury(g)
	enabled = enabled && (validBankOrigin(g.origin) || g.origin == "http://localhost:3200" || g.origin == "http://127.0.0.1:3200")
	api.Get("/api/v1/activation", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "application/json")
		if !enabled {
			json.NewEncoder(w).Encode(map[string]bool{"enabled": false})
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"enabled": true, "sui": a.Sui, "stellar": a.Stellar, "micros": a.Micros, "xlm": activationXLM, "automatic": a.Automatic})
	})
	if !enabled {
		return nil
	}
	if !a.Automatic {
		api.Get("/api/v1/activation/notifications", a.scheduledAlerts)
		if os.Getenv("VERCEL") != "1" {
			go a.pollAlerts()
		}
	}
	api.Post("/api/v1/activation/{step}", a.handle)
	return nil
}

func activationToken(s string) []byte { h := sha256.Sum256([]byte(s)); return h[:] }

func (a treasury) handle(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	if r.Header.Get("Origin") != a.origin || r.Header.Get("Content-Type") != "application/json" {
		w.WriteHeader(403)
		return
	}
	var f struct {
		Public                                                             []byte
		Proof                                                              bankProof
		Nonce, Session, Destination, Digest, Recipient, Funder, Micros, ID string
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&f) != nil {
		w.WriteHeader(400)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 17*time.Second)
	defer cancel()
	step := chi.URLParam(r, "step")
	if step == "challenge" || step == "login" {
		if len(f.Public) != 33 {
			w.WriteHeader(400)
			return
		}
		owner := walletAddress(f.Public)
		purpose := "challenge"
		if step == "login" {
			if !ticket.MatchString(f.Nonce) || !validAssertion(a.origin, f.Nonce, f.Public, f.Proof) {
				w.WriteHeader(401)
				return
			}
			tag, err := a.db.Exec(ctx, "DELETE FROM activation_access WHERE token=$1 AND owner=$2 AND purpose='challenge' AND expires>now()", activationToken(f.Nonce), owner)
			if err != nil || tag.RowsAffected() != 1 {
				w.WriteHeader(401)
				return
			}
			purpose = "session"
		}
		key := bankID()
		_, err := a.db.Exec(ctx, `WITH cleanup AS (DELETE FROM activation_access WHERE expires<=now()) INSERT INTO activation_access VALUES($1,$2,$3,now()+interval '5 minutes')`, activationToken(key), owner, purpose)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		json.NewEncoder(w).Encode(key)
		return
	}
	var owner string
	purpose := "session"
	if step == "pending" {
		purpose = "alerts"
	}
	if !ticket.MatchString(f.Session) || a.db.QueryRow(ctx, "SELECT owner FROM activation_access WHERE token=$1 AND purpose=$2 AND expires>now()", activationToken(f.Session), purpose).Scan(&owner) != nil {
		w.WriteHeader(401)
		return
	}
	switch step {
	case "watch", "pending":
		if owner != a.Sui || a.Automatic {
			w.WriteHeader(403)
			return
		}
		if step == "watch" {
			key := bankID()
			if _, err := a.db.Exec(ctx, "INSERT INTO activation_access VALUES($1,$2,'alerts',now()+interval '12 hours')", activationToken(key), owner); err != nil {
				w.WriteHeader(503)
				return
			}
			json.NewEncoder(w).Encode(key)
			return
		}
		n, err := a.scanAlerts(ctx)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		json.NewEncoder(w).Encode(n)
	case "reserve":
		// Old clients would submit without a committed hold.
		w.WriteHeader(409)
	case "commit":
		tag, err := a.db.Exec(ctx, `UPDATE stellar_activations SET state='checking' WHERE id=$1 AND owner=$2 AND digest=$3 AND recipient=$4 AND funder=$5 AND micros=$6 AND state='held' AND created>clock_timestamp()-interval '2 minutes' AND EXISTS(SELECT 1 FROM activation_automation WHERE order_id=$1)=$7`, f.ID, owner, f.Digest, a.Sui, a.Stellar, a.Micros, a.Automatic)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if tag.RowsAffected() != 1 {
			w.WriteHeader(409)
			return
		}
		json.NewEncoder(w).Encode(f.ID)
	case "hold":
		if owner == a.Sui || f.Recipient != a.Sui || f.Funder != a.Stellar || f.Micros != a.Micros || !digest.MatchString(f.Digest) || !validStellarAccount(f.Destination) || f.Destination == a.Stellar {
			w.WriteHeader(400)
			return
		}
		id, err := a.reserve(ctx, owner, f.Destination, f.Digest)
		if err != nil {
			w.WriteHeader(409)
			return
		}
		json.NewEncoder(w).Encode(id)
	case "review":
		if owner != a.Sui {
			w.WriteHeader(403)
			return
		}
		rows, err := a.db.Query(ctx, "SELECT "+activationCols+" FROM stellar_activations WHERE recipient=$1 AND funder=$2 AND state='checking' AND created<now()-interval '15 minutes' ORDER BY created LIMIT 25", a.Sui, a.Stellar)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[activationRow])
		if err != nil {
			w.WriteHeader(503)
			return
		}
		json.NewEncoder(w).Encode(list)
	case "status", "queue":
		admin := step == "queue"
		if admin && (owner != a.Sui || a.Automatic) {
			w.WriteHeader(403)
			return
		}
		filter := "owner=$1 AND state IN ('checking','paid')"
		if admin {
			filter = "recipient=$1 AND state IN ('checking','paid') AND NOT EXISTS (SELECT 1 FROM activation_automation WHERE order_id=stellar_activations.id)"
		}
		rows, err := a.db.Query(ctx, "SELECT "+activationCols+" FROM stellar_activations WHERE "+filter+" ORDER BY (state='paid') DESC, checked_at NULLS FIRST,created LIMIT 4", owner)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[activationRow])
		if err != nil {
			w.WriteHeader(503)
			return
		}
		result := []activationRow{}

		for _, order := range list {
			if order.Funder != a.Stellar || order.Recipient != a.Sui {
				w.WriteHeader(409)
				return
			}
			if _, err := a.db.Exec(ctx, "UPDATE stellar_activations SET checked_at=now() WHERE id=$1", order.ID); err != nil {
				w.WriteHeader(503)
				return
			}
			if order.State == "checking" {
				a.checkPayment(ctx, &order)

			}
			if order.State == "paid" {
				if a.settled(ctx, order) {
					order.State = "complete"
				} else if !a.Automatic {
					a.sendAlert(ctx, order.ID)
				}
			}
			if !admin || order.State == "paid" {
				result = append(result, order)
				if admin {
					break
				}
			}
		}
		json.NewEncoder(w).Encode(result)
	default:
		w.WriteHeader(404)
	}
}

func stellarUnits(s string) (int64, error) {
	if !decimalValue.MatchString(s) {
		return 0, errRead
	}
	w, f, _ := strings.Cut(s, ".")
	if len(f) > 7 {
		return 0, errRead
	}
	return strconv.ParseInt(w+(f + "0000000")[:7], 10, 64)
}

func (a treasury) reserve(ctx context.Context, owner, dest, id string) (string, error) {
	target := nativeHolding{Address: dest}
	if target.readStellar(ctx) != nil || target.Active {
		return "", errRead
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return "", err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(81293024)"); err != nil {
		return "", err
	}
	// Only a hold that never crossed the submission gate may be reclaimed.
	// Lock expired rows before removing their unsigned automation entries.
	if _, err = tx.Exec(ctx, `SELECT id FROM stellar_activations WHERE state='held' AND created<=now()-interval '2 minutes' FOR UPDATE`); err != nil {
		return "", err
	}
	if _, err = tx.Exec(ctx, `DELETE FROM activation_automation WHERE signed_at IS NULL AND order_id IN (SELECT id FROM stellar_activations WHERE state='held' AND created<=now()-interval '2 minutes')`); err != nil {
		return "", err
	}
	if _, err = tx.Exec(ctx, `DELETE FROM stellar_activations WHERE state='held' AND created<=now()-interval '2 minutes'`); err != nil {
		return "", err
	}
	var busy bool
	if err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM stellar_activations WHERE owner=$1 AND state IN ('held','checking','paid'))`, owner).Scan(&busy); err != nil || busy {
		return "", errRead
	}
	if a.Automatic {
		var ready bool
		if tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM activation_worker WHERE funder=$1 AND recipient=$2 AND micros=$3 AND seen>now()-interval '90 seconds')
   AND NOT EXISTS(SELECT 1 FROM activation_automation j JOIN stellar_activations o ON o.id=j.order_id
   WHERE o.state='paid' AND j.signed_at IS NOT NULL)
   AND (SELECT count(*) FROM activation_automation j JOIN stellar_activations o ON o.id=j.order_id
   WHERE o.state IN ('held','checking','paid') OR j.expires>now()-interval '24 hours') < $4`, a.Stellar, a.Sui, a.Micros, automaticLimit).Scan(&ready) != nil || !ready {
			return "", errRead
		}
	}
	var pending int64
	if err = tx.QueryRow(ctx, "SELECT count(*) FROM stellar_activations WHERE state IN ('held','paid','checking')").Scan(&pending); err != nil {
		return "", err
	}
	var ledgers struct {
		Embedded struct {
			Records []struct {
				Reserve int64 `json:"base_reserve_in_stroops"`
				Fee     int64 `json:"base_fee_in_stroops"`
			} `json:"records"`
		} `json:"_embedded"`
	}
	if marketJSON(ctx, mainHorizon+"/ledgers?order=desc&limit=1", nil, &ledgers) != nil || len(ledgers.Embedded.Records) != 1 || ledgers.Embedded.Records[0].Reserve != 5000000 || ledgers.Embedded.Records[0].Fee > 100000 {
		return "", errRead
	}
	var account struct {
		ID         string
		Sub        *int64 `json:"subentry_count"`
		Sponsoring *int64 `json:"num_sponsoring"`
		Thresholds struct {
			Medium int `json:"med_threshold"`
		}
		Signers []struct {
			Key    string
			Weight int
		}
		Balances []struct {
			Type    string `json:"asset_type"`
			Balance string
			Selling string `json:"selling_liabilities"`
		}
	}
	if marketJSON(ctx, mainHorizon+"/accounts/"+a.Stellar, nil, &account) != nil || account.ID != a.Stellar || account.Sub == nil || account.Sponsoring == nil {
		return "", errRead
	}
	signer, covered := false, false
	for _, s := range account.Signers {
		if s.Key == account.ID && s.Weight > 0 && s.Weight >= account.Thresholds.Medium {
			signer = true
		}
	}
	for _, b := range account.Balances {
		if b.Type != "native" {
			continue
		}
		balance, e := stellarUnits(b.Balance)
		selling, e2 := stellarUnits(b.Selling)
		// Count the full reserve even for sponsored entries and allow up to 0.01 XLM fee.
		covered = e == nil && e2 == nil && balance-selling-(2+*account.Sub+*account.Sponsoring)*5000000 >= (pending+1)*(activationStroops+100000)
	}
	if !signer || !covered {
		return "", errRead
	}
	order := bankID()
	_, err = tx.Exec(ctx, `INSERT INTO stellar_activations(id,owner,destination,recipient,funder,micros,digest,state) VALUES($1,$2,$3,$4,$5,$6,$7,'held')`, order, owner, dest, a.Sui, a.Stellar, a.Micros, id)
	if err != nil {
		return "", err
	}
	if a.Automatic {
		if _, err = tx.Exec(ctx, "INSERT INTO activation_automation(order_id,digest) VALUES($1,$2)", order, id); err != nil {
			return "", err
		}
	}
	return order, tx.Commit(ctx)
}

func paymentState(o activationRow, t Tx) string {
	created, err := time.Parse(time.RFC3339Nano, t.Effects.Timestamp)
	if err != nil || created.Before(o.Created.Add(-10*time.Second)) || t.Digest != o.Digest || t.Sender.Address != o.Owner {
		return "checking"
	}
	if t.Effects.Status == "FAILURE" {
		return "failed"
	}
	rec, ok := verify(t, o.Digest)
	if ok && rec.Sender == o.Owner && rec.Asset == "USDC" && rec.Amount == o.Micros && rec.Recipient == o.Recipient {
		return "paid"
	}
	return "checking"
}
func verifiedPaymentState(ctx context.Context, o activationRow) string {
	var result struct {
		Errors []json.RawMessage
		Data   struct {
			ChainIdentifier string
			Transaction     Tx
		}
	}
	if graphRead(ctx, map[string]any{"query": query, "variables": map[string]string{"id": o.Digest}}, &result) != nil || len(result.Errors) > 0 || result.Data.ChainIdentifier != chain {
		return "checking"
	}
	return paymentState(o, result.Data.Transaction)
}

func (a treasury) checkPayment(ctx context.Context, o *activationRow) {
	state := verifiedPaymentState(ctx, *o)
	if state == "checking" {
		return
	}
	tag, err := a.db.Exec(ctx, "UPDATE stellar_activations SET state=$1 WHERE id=$2 AND state='checking'", state, o.ID)
	if err == nil && tag.RowsAffected() == 1 {
		o.State = state
	}
}

func (a treasury) settled(ctx context.Context, o activationRow) bool {
	var operations struct {
		Embedded struct {
			Records []struct {
				Type, Account, Funder string
				Starting              string `json:"starting_balance"`
				Success               bool   `json:"transaction_successful"`
				Hash                  string `json:"transaction_hash"`
			}
		} `json:"_embedded"`
	}
	if marketJSON(ctx, mainHorizon+"/accounts/"+o.Destination+"/operations?order=asc&limit=1", nil, &operations) != nil || len(operations.Embedded.Records) != 1 {
		return false
	}
	op := operations.Embedded.Records[0]
	if op.Type != "create_account" || !op.Success || op.Account != o.Destination || op.Funder != o.Funder || op.Starting != activationXLM || !ticket.MatchString(op.Hash) {
		return false
	}
	var tx struct {
		Hash, Memo string
		Successful bool
		Source     string `json:"source_account"`
		Count      int    `json:"operation_count"`
	}
	if marketJSON(ctx, mainHorizon+"/transactions/"+op.Hash, nil, &tx) != nil || tx.Hash != op.Hash || !tx.Successful || tx.Source != o.Funder || tx.Count != 1 || tx.Memo != o.ID[:28] {
		return false
	}
	tag, err := a.db.Exec(ctx, "UPDATE stellar_activations SET state='complete',payout=$1 WHERE id=$2 AND state='paid' AND NOT EXISTS(SELECT 1 FROM activation_automation WHERE order_id=$2 AND tx_hash IS DISTINCT FROM $1)", op.Hash, o.ID)
	return err == nil && tag.RowsAffected() == 1
}
