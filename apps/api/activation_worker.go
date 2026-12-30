package main

import (
	"bytes"
	"context"
	"encoding/json"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const automaticLimit = 3

type signedCreation struct{ Source, Hash, Envelope string }
type workerSigner func(context.Context, map[string]any) (signedCreation, error)

func managedSigner(ctx context.Context, input map[string]any) (signedCreation, error) {
	var out signedCreation
	data, err := json.Marshal(input)
	if err != nil {
		return out, errRead
	}
	cmd := exec.CommandContext(ctx, "node", "packages/chain/treasury-worker.ts")
	cmd.Env = []string{"TREYL_KMS_VERSION=" + os.Getenv("TREYL_KMS_VERSION")}
	cmd.Stdin = bytes.NewReader(data)
	raw, err := cmd.Output()
	if err != nil || json.Unmarshal(raw, &out) != nil {
		return out, errRead
	}
	return out, nil
}

// No HTTP listener. Run separately under a workload identity with access to
// one managed Ed25519 key, never in the web process.
func runActivationWorker() {
	if os.Getenv("TREYL_KMS_VERSION") == "" || os.Getenv("DATABASE_URL") == "" {
		log.Fatal("Missing worker settings")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal("Worker database configuration unavailable")
	}
	defer db.Close()
	a, ok := configuredTreasury(gateway{db: db})
	if !ok || !a.Automatic {
		log.Fatal("Automatic activation not configured")
	}
	for {
		tick, cancel := context.WithTimeout(ctx, 50*time.Second)
		if a.workerTick(tick, managedSigner) != nil {
			log.Print("Activation worker paused. Check signer, ledger and outstanding orders.")
		}
		cancel()
		time.Sleep(12 * time.Second)
	}
}

func (a treasury) workerTick(ctx context.Context, sign workerSigner) error {
	if !a.Automatic {
		return errRead
	}
	key, err := sign(ctx, map[string]any{"inspect": true})
	if err != nil || key.Source != a.Stellar {
		return errRead
	}
	// Pick the oldest unchecked order first. Even a permanently missing digest
	// must not prevent other customers' payments from being checked.
	rows, err := a.db.Query(ctx, "SELECT "+activationCols+` FROM stellar_activations o WHERE funder=$1 AND recipient=$2 AND micros=$3 AND state IN ('checking','paid')
 AND EXISTS(SELECT 1 FROM activation_automation j WHERE j.order_id=o.id AND j.digest=o.digest)
 ORDER BY checked_at NULLS FIRST,created LIMIT 1`, a.Stellar, a.Sui, a.Micros)
	if err != nil {
		return errRead
	}
	o, err := pgx.CollectOneRow(rows, pgx.RowToStructByPos[activationRow])
	if err != nil && err != pgx.ErrNoRows {
		return errRead
	}
	if err == nil {
		if _, err = a.db.Exec(ctx, "UPDATE stellar_activations SET checked_at=now() WHERE id=$1", o.ID); err != nil {
			return errRead
		}
		if o.State == "checking" {
			a.checkPayment(ctx, &o)
		}
		if o.State == "paid" {
			if a.settled(ctx, o) {
				return nil
			}
			if err = a.automaticPayout(ctx, o, sign); err != nil {
				return err
			}
		}
	}
	_, err = a.db.Exec(ctx, `INSERT INTO activation_worker VALUES($1,$2,$3,now())
 ON CONFLICT(funder) DO UPDATE SET recipient=excluded.recipient,micros=excluded.micros,seen=now()`, a.Stellar, a.Sui, a.Micros)
	return err
}

func (a treasury) automaticPayout(ctx context.Context, o activationRow, sign workerSigner) error {
	if !a.Automatic || o.State != "paid" || !ticket.MatchString(o.ID) || !digest.MatchString(o.Digest) || o.Funder != a.Stellar || o.Recipient != a.Sui || o.Micros != a.Micros || o.Owner == o.Recipient || !validStellarAccount(o.Destination) || o.Destination == a.Stellar {
		return errRead
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return errRead
	}
	defer tx.Rollback(ctx)
	// Only one sequence number may be in flight, including across replicas.
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(81293025)"); err != nil {
		return errRead
	}
	var eligible bool
	// Add the entire transaction validity window to the rolling limit.
	err = tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM activation_automation j JOIN stellar_activations o ON o.id=j.order_id
 WHERE o.id=$1 AND j.digest=$2 AND o.digest=j.digest AND j.signed_at IS NULL AND o.state='paid' AND o.destination=$3 AND o.funder=$4 AND o.recipient=$5 AND o.micros=$6 AND o.owner=$7)
 AND NOT EXISTS(SELECT 1 FROM activation_automation j JOIN stellar_activations o ON o.id=j.order_id WHERE j.signed_at IS NOT NULL AND o.state='paid')
 AND (SELECT count(*) FROM activation_automation WHERE expires>clock_timestamp()-interval '24 hours') < $8`,
		o.ID, o.Digest, o.Destination, o.Funder, o.Recipient, o.Micros, o.Owner, automaticLimit).Scan(&eligible)
	if err != nil || !eligible || verifiedPaymentState(ctx, o) != "paid" {
		return errRead
	}
	dest := nativeHolding{Address: o.Destination}
	if dest.readStellar(ctx) != nil || dest.Active {
		return errRead
	}
	var account struct {
		ID, Sequence string
		Sub          *int64 `json:"subentry_count"`
		Sponsoring   *int64 `json:"num_sponsoring"`
		Signers      []struct {
			Key    string
			Weight int
		}
		Thresholds struct {
			Medium int `json:"med_threshold"`
		}
		Balances []struct {
			Type    string `json:"asset_type"`
			Balance string
			Selling string `json:"selling_liabilities"`
		}
	}
	var ledger struct {
		Embedded struct {
			Records []struct {
				Reserve int64 `json:"base_reserve_in_stroops"`
				Fee     int64 `json:"base_fee_in_stroops"`
			}
		} `json:"_embedded"`
	}
	var stats struct {
		Charged struct {
			P90 int64 `json:"p90,string"`
		} `json:"fee_charged"`
	}
	if marketJSON(ctx, mainHorizon+"/accounts/"+a.Stellar, nil, &account) != nil || account.ID != a.Stellar || account.Sequence == "" || account.Sub == nil || account.Sponsoring == nil ||
		marketJSON(ctx, mainHorizon+"/ledgers?order=desc&limit=1", nil, &ledger) != nil || len(ledger.Embedded.Records) != 1 || ledger.Embedded.Records[0].Reserve != 5000000 ||
		marketJSON(ctx, mainHorizon+"/fee_stats", nil, &stats) != nil {
		return errRead
	}
	fee := max(ledger.Embedded.Records[0].Fee, stats.Charged.P90)
	if fee < 100 || fee > 100000 || len(account.Signers) != 1 || account.Signers[0].Key != a.Stellar || account.Signers[0].Weight < max(1, account.Thresholds.Medium) {
		return errRead
	}
	funded := false
	for _, b := range account.Balances {
		if b.Type != "native" {
			continue
		}
		balance, e := stellarUnits(b.Balance)
		liabilities, l := stellarUnits(b.Selling)
		funded = e == nil && l == nil && balance-liabilities >= (2+*account.Sub+*account.Sponsoring)*5000000+activationStroops+fee
	}
	if !funded {
		return errRead
	}
	var end int64
	if tx.QueryRow(ctx, "SELECT floor(extract(epoch FROM clock_timestamp()))::bigint + 110").Scan(&end) != nil {
		return errRead
	}
	signed, err := sign(ctx, map[string]any{"source": a.Stellar, "destination": o.Destination, "order": o.ID, "expires": end, "sequence": account.Sequence, "fee": fee})
	if err != nil || !ticket.MatchString(signed.Hash) || signed.Envelope == "" {
		return errRead
	}
	// Persist the attempt before broadcasting. An ambiguous result must be
	// reconciled by exact hash. Never sign a replacement automatically.
	tag, err := tx.Exec(ctx, `UPDATE activation_automation SET signed_at=clock_timestamp(),expires=to_timestamp($2),tx_hash=$3
 WHERE order_id=$1 AND signed_at IS NULL AND clock_timestamp()<to_timestamp($2)`, o.ID, end, signed.Hash)
	if err != nil || tag.RowsAffected() != 1 || tx.Commit(ctx) != nil {
		return errRead
	}
	req, err := http.NewRequestWithContext(ctx, "POST", mainHorizon+"/transactions", strings.NewReader(url.Values{"tx": {signed.Envelope}}.Encode()))
	if err != nil {
		return errRead
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := marketClient.Do(req)
	if err != nil {
		return errRead
	}
	defer res.Body.Close()
	var receipt struct {
		Hash       string
		Successful bool
	}
	if res.StatusCode != 200 || json.NewDecoder(res.Body).Decode(&receipt) != nil || !receipt.Successful || receipt.Hash != signed.Hash || !a.settled(ctx, o) {
		return errRead
	}
	return nil
}
