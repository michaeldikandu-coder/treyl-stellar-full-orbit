package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"encoding/json"
	"fmt"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

const fixtureTreasury = "GAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQDZ7H"
const fixtureDestination = "GABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEJXA"

func activationTransfer(o activationRow) Tx {
	var tx Tx
	tx.Digest = o.Digest
	tx.Sender.Address = o.Owner
	tx.Effects.Status = "SUCCESS"
	tx.Effects.Timestamp = time.Now().UTC().Format(time.RFC3339Nano)
	debit := Change{Owner: tx.Sender, Amount: "-" + o.Micros}
	debit.CoinType.Repr = usdc
	credit := debit
	credit.Amount = o.Micros
	credit.Owner.Address = o.Recipient
	tx.Effects.BalanceChanges.Nodes = []Change{debit, credit}
	return tx
}
func TestActivationChecks(t *testing.T) {
	if !validStellarAccount(fixtureDestination) || validStellarAccount(fixtureDestination[:55]+"B") {
		t.Fatal("address checksum")
	}
	o := activationRow{Owner: "0x" + strings.Repeat("a", 64), Recipient: "0x" + strings.Repeat("b", 64), Micros: "225001", Digest: strings.Repeat("2", 44), Created: time.Now()}
	tx := activationTransfer(o)
	if paymentState(o, tx) != "paid" {
		t.Fatal("exact payment")
	}
	for _, alter := range []func(*Tx){
		func(x *Tx) { x.Effects.Timestamp = "2000-01-01T00:00:00Z" },
		func(x *Tx) { x.Effects.BalanceChanges.Nodes[1].Amount = "225002" },
		func(x *Tx) { x.Effects.BalanceChanges.Nodes[1].Owner.Address = "0x" + strings.Repeat("c", 64) },
		func(x *Tx) { x.Effects.Status = "FAILURE" },
		func(x *Tx) { x.Sender.Address = o.Recipient },
		func(x *Tx) { x.Digest = "other" },
	} {
		x := activationTransfer(o)
		alter(&x)
		if paymentState(o, x) == "paid" {
			t.Fatal("accepted mismatched payment")
		}
	}
}
func TestActivationLocal(t *testing.T) {
	dsn := os.Getenv("TREYL_TEST_DB")
	if dsn == "" {
		t.Skip("isolated Postgres required")
	}
	ctx := context.Background()
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal("database configuration")
	}
	cfg.MaxConns = 1
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal("test database")
	}
	defer db.Close()
	origin := "http://localhost:3200"
	admin, user := newTestKey(t), newTestKey(t)
	a := treasury{gateway{db: db, origin: origin}, walletAddress(compressed(admin)), fixtureTreasury, "225001", false}
	mailCalls := 0
	var notificationKey string
	t.Setenv("TREYL_ACTIVATION_NOTIFY_TO", "receiver@example.org")
	t.Setenv("TREYL_ACTIVATION_NOTIFY_FROM", "sender@example.org")
	t.Setenv("RESEND_API_KEY", "test")
	a.client = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != "https://api.resend.com/emails" || !strings.HasPrefix(r.Header.Get("Idempotency-Key"), "treyl-activation-") {
			t.Fatal("invalid notification")
		}
		mailCalls++
		if mailCalls == 1 {
			notificationKey = r.Header.Get("Idempotency-Key")
			return &http.Response{StatusCode: 503, Body: io.NopCloser(strings.NewReader(""))}, nil
		}
		if notificationKey != r.Header.Get("Idempotency-Key") {
			t.Fatal("retry key changed")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"id":"accepted"}`))}, nil
	})}
	api := chi.NewRouter()
	t.Setenv("TREYL_ACTIVATION_AUTOMATIC", "false")
	t.Setenv("TREYL_ACTIVATION_SUI", a.Sui)
	t.Setenv("TREYL_ACTIVATION_STELLAR", a.Stellar)
	t.Setenv("TREYL_ACTIVATION_MICROS", a.Micros)
	t.Setenv("VERCEL", "1")
	if _, err = db.Exec(ctx, strings.ReplaceAll(activationSchema, "CREATE TABLE", "CREATE TEMP TABLE")); err != nil {
		t.Fatal(err)
	}
	if err := mountActivation(api, a.gateway); err != nil {
		t.Fatal(err)
	}
	config := httptest.NewRecorder()
	api.ServeHTTP(config, httptest.NewRequest("GET", "/api/v1/activation", nil))
	if !strings.Contains(config.Body.String(), `"enabled":true`) {
		t.Fatal("configured activation endpoint disabled")
	}
	call := func(step string, v any, status int) string {
		t.Helper()
		data, _ := json.Marshal(v)
		req := httptest.NewRequest("POST", "/api/v1/activation/"+step, bytes.NewReader(data))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		api.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s %d", step, w.Code)
		}
		return strings.Trim(w.Body.String(), "\n\"")
	}
	login := func(k *ecdsa.PrivateKey) string {
		x := bankAccess{Public: compressed(k)}
		x.Nonce = call("challenge", x, 200)
		x.Proof = fixtureProof(t, k, x.Nonce, origin)
		session := call("login", x, 200)
		call("login", x, 401)
		return session
	}
	u, op := login(user), login(admin)
	o := activationRow{Owner: walletAddress(compressed(user)), Recipient: a.Sui, Funder: a.Stellar, Destination: fixtureDestination, Micros: a.Micros, Digest: strings.Repeat("2", 44)}
	old := marketClient
	defer func() { marketClient = old }()
	funds := "1.0000000"
	paid, delivered := false, false
	submits := 0
	hash := strings.Repeat("d", 64)
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		code := 200
		var body string
		switch r.URL.String() {
		case mainHorizon:
			body = `{"network_passphrase":"Public Global Stellar Network ; September 2015"}`
		case mainHorizon + "/accounts/" + o.Destination, mainHorizon + "/accounts/GABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQHGPC":
			code = 404
		case mainHorizon + "/ledgers?order=desc&limit=1":
			body = `{"_embedded":{"records":[{"base_reserve_in_stroops":5000000,"base_fee_in_stroops":100}]}}`
		case mainHorizon + "/fee_stats":
			body = `{"fee_charged":{"p90":"100"}}`
		case mainHorizon + "/transactions":
			if r.Method != "POST" || r.FormValue("tx") != "test-envelope" {
				t.Fatal("invalid submission")
			}
			submits++
			code = 504
		case mainHorizon + "/accounts/" + a.Stellar:
			body = fmt.Sprintf(`{"id":"%s","sequence":"105","subentry_count":0,"num_sponsoring":0,"thresholds":{"med_threshold":1},"signers":[{"key":"%s","weight":1}],"balances":[{"asset_type":"native","balance":"%s","selling_liabilities":"0"}]}`, a.Stellar, a.Stellar, funds)
		case mainnetGraph:
			tx := activationTransfer(o)
			if !paid {
				tx.Effects.Status = "PENDING"
			}
			b, _ := json.Marshal(tx)
			body = fmt.Sprintf(`{"data":{"chainIdentifier":"%s","transaction":%s}}`, chain, b)
		case mainHorizon + "/accounts/" + o.Destination + "/operations?order=asc&limit=1":
			if !delivered {
				code = 404
			} else {
				body = fmt.Sprintf(`{"_embedded":{"records":[{"type":"create_account","account":"%s","funder":"%s","transaction_hash":"%s","transaction_successful":true,"starting_balance":"1.5100000"}]}}`, o.Destination, a.Stellar, hash)
			}
		case mainHorizon + "/transactions/" + hash:
			body = fmt.Sprintf(`{"successful":true,"operation_count":1,"source_account":"%s","hash":"%s","memo":"%s"}`, a.Stellar, hash, o.ID[:28])
		default:
			t.Fatal("unexpected URL")
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	input := map[string]string{"session": u, "recipient": o.Recipient, "funder": o.Funder, "destination": o.Destination, "micros": o.Micros, "digest": o.Digest}
	call("reserve", input, 409)
	funds = "10.0000000"
	call("reserve", input, 409)
	input["id"] = call("hold", input, 200)
	if _, err = db.Exec(ctx, "UPDATE stellar_activations SET created=now()-interval '3 minutes' WHERE id=$1", input["id"]); err != nil {
		t.Fatal(err)
	}
	call("commit", input, 409)
	o.ID = call("hold", input, 200)
	input["id"] = o.ID
	call("hold", input, 409)
	call("commit", input, 200)
	call("commit", input, 409)
	call("review", input, 403)
	call("reserve", input, 409)
	call("queue", input, 403)
	queue := map[string]string{"session": op}
	if _, err = db.Exec(ctx, "UPDATE stellar_activations SET created=now()-interval '20 minutes' WHERE id=$1", o.ID); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(call("review", queue, 200), o.ID) {
		t.Fatal("missing unresolved payment")
	}
	call("hold", input, 409)
	call("watch", input, 403)
	watch := map[string]string{"session": call("watch", queue, 200)}
	call("queue", watch, 401)
	if call("pending", watch, 200) != "0" || mailCalls != 0 {
		t.Fatal("unpaid notification")
	}
	if call("queue", queue, 200) != "[]" {
		t.Fatal("premature approval")
	}
	paid = true
	if !strings.Contains(call("queue", queue, 200), o.ID) {
		t.Fatal("missing order")
	}
	if call("pending", watch, 200) != "1" || mailCalls != 1 {
		t.Fatal("missing alert")
	}
	call("status", input, 200)
	if mailCalls != 1 {
		t.Fatal("duplicate notification")
	}
	if _, err = db.Exec(ctx, "UPDATE activation_alerts SET attempted=now()-interval '3 minutes' WHERE order_id=$1", o.ID); err != nil {
		t.Fatal(err)
	}
	call("status", input, 200)
	if _, err = db.Exec(ctx, "UPDATE activation_alerts SET attempted=now()-interval '3 minutes' WHERE order_id=$1", o.ID); err != nil {
		t.Fatal(err)
	}
	call("status", input, 200)
	if mailCalls != 2 {
		t.Fatal("retry or accepted notification deduplication failed")
	}
	t.Setenv("CRON_SECRET", strings.Repeat("d", 40))
	for _, authorized := range []bool{false, true} {
		req := httptest.NewRequest("GET", "/api/v1/activation/notifications", nil)
		expected := 401
		if authorized {
			req.Header.Set("Authorization", "Bearer "+os.Getenv("CRON_SECRET"))
			expected = 204
		}
		out := httptest.NewRecorder()
		api.ServeHTTP(out, req)
		if out.Code != expected {
			t.Fatal("scheduled notification authorization")
		}
	}
	delivered = true
	if !strings.Contains(call("status", input, 200), "complete") {
		t.Fatal("unverified payout")
	}
	if call("pending", watch, 200) != "0" {
		t.Fatal("stale alert")
	}
	if call("queue", queue, 200) != "[]" {
		t.Fatal("duplicate")
	}
	call("reserve", input, 409)

	// Reset the isolated test fixtures. Only new, explicitly automatic reservations qualify.
	if _, err = db.Exec(ctx, "DELETE FROM stellar_activations"); err != nil {
		t.Fatal(err)
	}
	a.Automatic = true
	delivered = false
	paid = false
	if _, err = a.reserve(ctx, o.Owner, o.Destination, o.Digest); err == nil {
		t.Fatal("offline worker")
	}
	signed := 0
	sign := func(_ context.Context, in map[string]any) (signedCreation, error) {
		if in["inspect"] == true {
			return signedCreation{Source: a.Stellar}, nil
		}
		if in["destination"] != o.Destination || in["order"] != o.ID || in["source"] != a.Stellar || in["sequence"] != "105" {
			t.Fatal("unexpected job")
		}
		signed++
		return signedCreation{Hash: hash, Envelope: "test-envelope"}, nil
	}
	if err = a.workerTick(ctx, sign); err != nil {
		t.Fatal(err)
	}
	o.ID, err = a.reserve(ctx, o.Owner, o.Destination, o.Digest)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(ctx, "UPDATE stellar_activations SET state='checking' WHERE id=$1 AND state='held'", o.ID); err != nil {
		t.Fatal(err)
	}
	if err = a.workerTick(ctx, sign); err != nil || signed != 0 {
		t.Fatal("signed unpaid order")
	}
	paid = true
	if call("queue", queue, 200) != "[]" {
		t.Fatal("manual queue included automated payment")
	}
	funds = "1.0000000"
	if a.workerTick(ctx, sign) == nil || signed != 0 {
		t.Fatal("insufficient reserve")
	}
	funds = "10.0000000"
	paid = false
	if a.workerTick(ctx, sign) == nil || signed != 0 {
		t.Fatal("did not reverify payment")
	}
	paid = true
	if a.workerTick(ctx, sign) == nil || signed != 1 || submits != 1 {
		t.Fatal("lost reply")
	}
	if a.workerTick(ctx, sign) == nil || signed != 1 || submits != 1 {
		t.Fatal("double signed or submitted")
	}
	delivered = true
	if err = a.workerTick(ctx, sign); err != nil || signed != 1 || submits != 1 {
		t.Fatal("reconciliation")
	}
	var state string
	if db.QueryRow(ctx, "SELECT state FROM stellar_activations WHERE id=$1", o.ID).Scan(&state) != nil || state != "complete" {
		t.Fatal("unconfirmed")
	}
	for i := 1; i < 3; i++ {
		id := fmt.Sprintf("limit%d", i)
		if _, err = db.Exec(ctx, `INSERT INTO stellar_activations(id,owner,destination,recipient,funder,micros,digest,state) VALUES($1,$1,$1,$1,$1,'300000',$1,'complete')`, id); err != nil {
			t.Fatal(err)
		}
		if _, err = db.Exec(ctx, `INSERT INTO activation_automation(order_id,digest,signed_at,expires) VALUES($1,$1,now(),now()+interval '2 minutes')`, id); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = a.reserve(ctx, o.Owner, "GABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQHGPC", strings.Repeat("4", 44)); err == nil {
		t.Fatal("fourth payout")
	}
	if _, err = db.Exec(ctx, "UPDATE activation_automation SET expires=now()-interval '25 hours', signed_at=now()-interval '26 hours' WHERE order_id='limit1'"); err != nil {
		t.Fatal(err)
	}
	if _, err = a.reserve(ctx, o.Owner, "GABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQHGPC", strings.Repeat("4", 44)); err != nil {
		t.Fatal("expired capacity not released")
	}

}
