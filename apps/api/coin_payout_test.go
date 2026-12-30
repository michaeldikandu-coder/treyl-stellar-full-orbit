package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const networksJSON = `{"items":[{"chain":"base","asset":"USDC","decimals":6,"chainName":"Base"},{"chain":"example","asset":"NEW","decimals":4,"chainName":"Example"},{"chain":"injective","asset":"INJ","decimals":18,"chainName":"Injective"},{"chain":"stellar","asset":"USDC","decimals":7,"chainName":"Stellar"}]}`

func TestCoinPayoutQuote(t *testing.T) {
	g := fixtureGateway(t, new(int))
	code := ""
	g.client.Transport = fakeTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/v1/connect/naira/payouts/networks" && r.Method == "GET" {
			return sampleResponse(networksJSON), nil
		}
		if r.URL.Path != "/v1/connect/naira/payouts/quote" || r.Method != "POST" {
			t.Fatal("unexpected request")
		}
		var input struct{ From map[string]string }
		if json.NewDecoder(r.Body).Decode(&input) != nil || input.From["asset"] != "USDC" || input.From["amount"] != "2" || len(input.From) != 3 {
			t.Fatal(input)
		}
		if code != "" {
			resp := sampleResponse(fmt.Sprintf(`{"code":"%s","error":"Provider message"}`, code))
			resp.StatusCode = 400
			return resp, nil
		}
		return sampleResponse(`{"quote":{"expectedNgn":"2930.25","minNgn":2850}}`), nil
	})
	ctx := context.Background()
	nets, err := g.payoutNetworks(ctx)
	if err != nil || len(nets) != 3 || nets[1].Asset != "NEW" {
		t.Fatal(err, nets)
	}
	f := payoutFrom{Chain: "stellar", Asset: "USDC", Amount: "2"}
	q, err := g.coinQuote(ctx, f)
	if err != nil || q.Expected.String() != "2930.25" || q.Minimum.String() != "2850" || f.validate(nets) != nil {
		t.Fatal(q, err)
	}
	for _, c := range []string{"unsupported_asset", "below_minimum", "payout_limit", "private"} {
		code = c
		_, err = g.coinQuote(ctx, f)
		w := httptest.NewRecorder()
		payoutFailure(w, err)
		if strings.Contains(w.Body.String(), "Provider message") != (c != "private") {
			t.Fatal(c, w.Body)
		}
	}
	f.Chain = "base"
	if f.validate(nets) == nil {
		t.Fatal("missing refund")
	}
	f.RefundTo = "0x" + strings.Repeat("1", 40)
	if f.validate(nets) != nil {
		t.Fatal("valid source")
	}
	f.Amount = "1.1234567"
	if f.validate(nets) == nil {
		t.Fatal("excess precision")
	}
}

func TestCoinDeposit(t *testing.T) {
	f := payoutFrom{Chain: "stellar", Asset: "USDC", Amount: "2"}
	var b bankResult
	b.Payout.ID = "test"
	b.Deposit.Amount = "2.000000"
	b.Deposit.Asset = "USDC"
	b.Deposit.Address = fixtureDestination
	b.Deposit.ExpiresAt = time.Now().Add(time.Hour).Format(time.RFC3339)
	if _, _, err := b.coinInstructions(f, "", ""); err == nil {
		t.Fatal("no memo")
	}
	b.Deposit.Memo = "10000000000000010"
	if _, d, err := b.coinInstructions(f, "", ""); err != nil || d.Memo != b.Deposit.Memo || d.Chain != "stellar" {
		t.Fatal(d, err)
	}
	for _, key := range []string{"amount", "chain", "asset", "expired", "address"} {
		bad := b
		switch key {
		case "amount":
			bad.Deposit.Amount = "2.01"
		case "chain":
			bad.Deposit.Chain = "other"
		case "asset":
			bad.Deposit.Asset = "XLM"
		case "expired":
			bad.Deposit.ExpiresAt = "2000-01-01T00:00:00Z"
		case "address":
			bad.Deposit.Address = "bad"
		}
		if _, _, err := bad.coinInstructions(f, "", ""); err == nil {
			t.Fatal(key)
		}
	}
}

func TestCoinPayoutLocal(t *testing.T) {
	dsn := os.Getenv("TREYL_TEST_DB")
	if dsn == "" {
		t.Skip("isolated postgres required")
	}
	ctx := context.Background()
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	cfg.MaxConns = 1
	db, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(ctx, strings.ReplaceAll(schema+bankSchema+identitySchema, "CREATE TABLE", "CREATE TEMP TABLE")); err != nil {
		t.Fatal(err)
	}
	g := fixtureGateway(t, new(int))
	g.db = db
	api := chi.NewRouter()
	api.Post("/{action}", g.bank)
	token := testAccess(t, api, g.origin)
	created, cancelled := 0, 0
	var providerReceipt string
	source := "0x" + strings.Repeat("a", 40)
	dest := "0x" + strings.Repeat("b", 40)
	g.client.Transport = fakeTransport(func(r *http.Request) (*http.Response, error) {
		switch r.URL.Path {
		case "/v1/connect/naira/payouts/networks":
			return sampleResponse(networksJSON), nil
		case "/v1/connect/naira/payouts/p1":
			if providerReceipt != "" {
				return sampleResponse(providerReceipt), nil
			}
			return sampleResponse(`{"payout":{"status":"processing"}}`), nil
		case "/v1/connect/naira/verify-bank":
			return sampleResponse(`{"accountName":"Test"}`), nil
		case "/v1/connect/naira/payouts/p2/cancel":
			if r.Method != "POST" {
				t.Fatal("not POST")
			}
			cancelled++
			return sampleResponse(`{"ok":true}`), nil
		case "/v1/connect/naira/payouts":
			if r.Method == "GET" {
				var fixture struct{ Payout map[string]any }
				if json.Unmarshal([]byte(providerReceipt), &fixture) != nil || fixture.Payout["customerRef"] != r.URL.Query().Get("customerRef") {
					t.Fatal("wrong activity scope")
				}
				fixture.Payout["createdAt"] = "2026-12-28T13:00:00Z"
				fixture.Payout["bank"] = "private"
				body, _ := json.Marshal(map[string]any{"items": []any{fixture.Payout}})
				return sampleResponse(string(body)), nil
			}
			var input map[string]any
			if json.NewDecoder(r.Body).Decode(&input) != nil || input["idempotencyKey"] != r.Header.Get("Idempotency-Key") || input["bankCode"] != "100004" {
				t.Fatal(input)
			}
			created++
			if input["from"] == nil {
				if input["amountNgn"] != float64(3000) {
					t.Fatal(input)
				}
				return sampleResponse(fmt.Sprintf(`{"payout":{"id":"fixed","amountNgn":3000},"deposit":{"address":"%s","asset":"USDC","amount":"2","memo":"10000000000000008","klyroFeeUsdc":"0.01","expiresAt":"2099-01-01T00:00:00Z"}}`, fixtureDestination)), nil
			}
			if _, ok := input["amountNgn"]; ok || input["from"].(map[string]any)["refundTo"] != source {
				t.Fatal("mixed modes")
			}
			return sampleResponse(fmt.Sprintf(`{"payout":{"id":"p%d","status":"awaiting_deposit","amountNgn":2950.32},"deposit":{"address":"%s","chain":"base","asset":"USDC","amount":"2","memo":null,"expiresAt":"2099-01-01T00:00:00Z"}}`, created, dest)), nil
		}
		t.Fatal(r.URL.Path)
		return nil, nil
	})
	post := func(path string, body any, status int) string {
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest("POST", "/"+path, strings.NewReader(string(raw)))
		req.Header.Set("Origin", g.origin)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Treyl-Bank", token)
		w := httptest.NewRecorder()
		api.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s got %d want %d", path, w.Code, status)
		}
		return w.Body.String()
	}
	f := bankForm{Ref: strings.Repeat("a", 64), BankCode: "100004", AccountNumber: "1234567890", Holder: "Test", From: &payoutFrom{"base", "USDC", "2", source}, AmountNgn: 3000}
	post("payouts", f, 400)
	f.AmountNgn = 0
	for range 2 {
		if !strings.Contains(post("payouts", f, 200), dest) {
			t.Fatal("missing deposit")
		}
	}
	if created != 1 {
		t.Fatal("duplicate creation")
	}
	event := func(id, status, paid, delivery string, want int) {
		name := "naira.payout." + status
		raw := fmt.Sprintf(`{"event":"%s","data":{"id":"%s","status":"%s","paidNgn":%s}}`, name, id, status, paid)
		req := httptest.NewRequest("POST", "/", strings.NewReader(raw))
		req.Header.Set("X-Klyro-Event", name)
		req.Header.Set("X-Klyro-Delivery", delivery)
		req.Header.Set("X-Klyro-Signature", signature(raw, time.Now().Unix()))
		w := httptest.NewRecorder()
		g.webhook(w, req)
		if w.Code != want {
			t.Fatal(status, w.Code)
		}
	}
	var expected instructions
	if err := json.Unmarshal([]byte(post("payouts", f, 200)), &expected); err != nil || !expected.WalletFunding {
		t.Fatal("missing wallet instructions")
	}
	claim := bankForm{Ref: f.Ref, Expected: expected, FundingHash: "0x" + strings.Repeat("3", 64), FundingFrom: source}
	claim.Expected.Amount = "3"
	post("fund-payout", claim, 409)
	claim.Expected = expected
	post("fund-payout", claim, 200)
	post("fund-payout", claim, 409)
	post("cancel-payout", fRef(f), 409)
	if !strings.Contains(post("status", fRef(f), 200), "pending") {
		t.Fatal("claim is not payout success")
	}
	customer, _, ok := g.bankCustomer(ctx, token)
	if !ok {
		t.Fatal("bank customer")
	}
	providerReceipt = fmt.Sprintf(`{"payout":{"id":"p1","customerRef":"%s","metadata":{"treyl":"%s"},"depositTx":"%s","status":"success","paidNgn":"2470.12","refund":null}}`, customer, f.Ref, claim.FundingHash)
	if body := post("status", fRef(f), 200); !strings.Contains(body, "2470.12") || !strings.Contains(body, "success") {
		t.Fatal("missing provider receipt")
	}
	if body := post("activity", bankForm{}, 200); !strings.Contains(body, "2470.12") || strings.Contains(body, "private") || strings.Contains(body, source) {
		t.Fatal("invalid activity response")
	}
	providerReceipt = ""
	if !strings.Contains(post("status", fRef(f), 200), "pending") {
		t.Fatal("read fallback wrote to ledger")
	}
	event("p1", "converting", "null", "1", 204)
	event("p1", "awaiting_deposit", "null", "2", 204)
	if !strings.Contains(post("status", fRef(f), 200), "converting") {
		t.Fatal("regressed")
	}
	post("cancel-payout", fRef(f), 409)
	event("p1", "success", "null", "3", 422)
	event("p1", "success", `"2877.50"`, "4", 204)
	event("p1", "success", "3000", "4", 204)
	event("p1", "success", "3000", "5", 204)
	if !strings.Contains(post("status", fRef(f), 200), "2877.50") {
		t.Fatal("wrong final payment")
	}
	f.Ref = strings.Repeat("b", 64)
	post("payouts", f, 200)
	post("cancel-payout", fRef(f), 200)
	post("cancel-payout", fRef(f), 409)
	if cancelled != 1 {
		t.Fatal("cancel count")
	}
	f.Ref = strings.Repeat("c", 64)
	post("payouts", f, 200)
	event("p3", "refund_due", "null", "6", 204)
	if !strings.Contains(post("status", fRef(f), 200), "refundReview") {
		t.Fatal("missing review")
	}
	f.Ref = strings.Repeat("d", 64)
	f.From = nil
	f.AmountNgn = 3000
	post("payouts", f, 200)
}
func fRef(f bankForm) map[string]string { return map[string]string{"ref": f.Ref} }

func TestExpiredUnfunded(t *testing.T) {
	customer, ref := strings.Repeat("c", 64), strings.Repeat("a", 64)
	row := fmt.Sprintf(`{"id":"cso_test","customerRef":"%s","metadata":{"treyl":"%s"},"deadline":"2026-01-01T00:00:00Z","status":"expired","depositTx":null,"paidNgn":null,"refund":null}`, customer, ref)
	g := fixtureGateway(t, new(int))
	for _, items := range []string{row, "", row + "," + row, strings.Replace(row, customer, "other", 1), strings.Replace(row, ref, "other", 1), strings.Replace(row, "expired", "processing", 1), strings.Replace(row, "2026", "2099", 1), strings.Replace(row, `"depositTx":null,`, "", 1), strings.Replace(row, `"depositTx":null`, `"depositTx":"tx"`, 1), strings.Replace(row, `"paidNgn":null`, `"paidNgn":2471`, 1), strings.Replace(row, `"refund":null`, `"refund":{}`, 1)} {
		g.client.Transport = fakeTransport(func(r *http.Request) (*http.Response, error) {
			if r.Method != "GET" || r.URL.Query().Get("customerRef") != customer || r.URL.Path != "/v1/connect/naira/payouts" {
				t.Fatal("unexpected lookup")
			}
			return sampleResponse(`{"items":[` + items + `]}`), nil
		})
		if g.expiredUnfunded(context.Background(), customer, ref) != (items == row) {
			t.Fatal("wrong expiry decision", items)
		}
	}
}

func TestCoinFeeBudget(t *testing.T) {
	f := payoutFrom{Chain: "stellar", Asset: "USDC", Amount: "1.69"}
	var b bankResult
	b.Payout.ID = "cso_sample"
	b.Payout.AmountUsdc = "1.68"
	b.Payout.KlyroFeeUsdc = "0.0084"
	b.Deposit.Amount = "1.6884000"
	b.Deposit.Asset = "USDC"
	b.Deposit.Address = fixtureDestination
	b.Deposit.Memo = "10000000000000010"
	b.Deposit.ExpiresAt = time.Now().Add(time.Minute).Format(time.RFC3339)
	if _, d, e := b.coinInstructions(f, "", ""); e != nil || d.Fee != "0.0084" || d.Amount != "1.6884000" || !d.WalletFunding {
		t.Fatal("fee reconciliation", e)
	}
	for _, v := range []string{"1.68841", "1.6884001", "1.6901", "1.68", "0"} {
		bad := b
		bad.Deposit.Amount = v
		if _, _, err := bad.coinInstructions(f, "", ""); err == nil {
			t.Fatal("accepted mismatched amount", v)
		}
	}
	b.Deposit.KlyroFeeUsdc = "0.0083"
	if _, _, err := b.coinInstructions(f, "", ""); err == nil {
		t.Fatal("accepted conflicting fees")
	}
	b.Deposit.KlyroFeeUsdc = ""
	f.Amount = "1.68"
	if _, _, err := b.coinInstructions(f, "", ""); err == nil {
		t.Fatal("exceeded budget")
	}
}

func TestBankPaymentReceipt(t *testing.T) {
	g := fixtureGateway(t, new(int))
	const valid = `{"payout":{"id":"p1","customerRef":"buyer","metadata":{"treyl":"order"},"depositTx":"tx","status":"success","paidNgn":"2470.12","refund":null}}`
	for _, change := range [][2]string{{"", ""}, {"p1", "p2"}, {"buyer", "other"}, {"order", "different"}, {"tx", "wrong"}, {"success", "processing"}, {"2470.12", "0"}, {"2470.12", "2470.123"}, {"null", "{}"}} {
		body := strings.Replace(valid, change[0], change[1], 1)
		g.client.Transport = fakeTransport(func(r *http.Request) (*http.Response, error) {
			if r.Method != "GET" || r.URL.Path != "/v1/connect/naira/payouts/p1" {
				t.Fatal("unexpected request")
			}
			return sampleResponse(body), nil
		})
		got := g.confirmedBankPayment(context.Background(), "p1", "buyer", "order", "tx")
		if (body == valid && got != "2470.12") || (body != valid && got != "") {
			t.Fatal(change, got)
		}
	}
}

func TestBankActivity(t *testing.T) {
	g := fixtureGateway(t, new(int))
	s := savedActivity{Kind: "payouts", Ref: "order", Status: "pending"}
	s.Data.FundingHash = "tx"
	g.client.Transport = fakeTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != "GET" || r.URL.Query().Get("customerRef") != "buyer" {
			t.Fatal("wrong customer")
		}
		if r.URL.Query().Get("before") == "" {
			return sampleResponse(`{"items":[{"id":"p1","customerRef":"other","metadata":{"treyl":"order"},"createdAt":"2026-12-28T13:00:00Z"}],"before":"next"}`), nil
		}
		return sampleResponse(`{"items":[{"id":"p1","customerRef":"buyer","metadata":{"treyl":"order"},"status":"success","paidNgn":"2470.12","refund":null,"depositTx":"tx","createdAt":"2026-12-28T13:00:00Z"}]}`), nil
	})
	rows, err := g.activityList(context.Background(), "buyer", "payouts", map[string]savedActivity{"p1": s})
	if err != nil || len(rows) != 1 || rows[0].State != "Paid" || rows[0].Value != "2470.12" {
		t.Fatal("missing confirmed payout")
	}
	var p activityOrder
	p.Metadata.Treyl = "order"
	p.CustomerRef = "buyer"
	p.CreatedAt = "2026-12-28T13:00:00Z"
	p.Status = "success"
	p.DepositTx = "wrong"
	p.PaidNgn = "2470.12"
	p.Refund = json.RawMessage("null")
	if a, _ := s.display(p, "buyer"); a.State == "Paid" {
		t.Fatal("wrong payment")
	}
	s.Kind = "orders"
	s.Data.AmountNgn = 1078
	for status, want := range map[string]string{"delivered": "Needs review", "settlement_review": "Needs review", "received": "Pending", "wallet_delivered": "Received"} {
		s.Status = status
		if a, ok := s.display(p, "buyer"); !ok || a.State != want {
			t.Fatal(status)
		}
	}
}
