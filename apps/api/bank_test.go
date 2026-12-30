package main

import (
	"context"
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

func TestDepositInstructions(t *testing.T) {
	var b bankResult
	b.Payout.ID = "p"
	p := &b.Deposit
	p.Asset = "USDC"
	p.Address = fixtureDestination
	p.Memo = "1000000000000042"
	p.KlyroFeeUsdc = "0.05"
	p.Amount = "10.05"
	p.ExpiresAt = time.Now().Add(time.Hour).Format(time.RFC3339)
	if _, d, err := b.instructions(true, 15000); err != nil || d.Memo != p.Memo || d.Fee != "0.05" {
		t.Fatal(err)
	}
	p.Memo = "18446744073709551616"
	if _, _, err := b.instructions(true, 15000); err == nil {
		t.Fatal("oversize memo")
	}
	p.Memo = "1000000000000042"
	p.Amount = "10.0500001"
	if _, _, err := b.instructions(true, 15000); err == nil {
		t.Fatal("fractional micro-USDC")
	}
	p.Amount = "10.05"
	p.Memo = ""
	if _, _, err := b.instructions(true, 15000); err == nil {
		t.Fatal("missing memo")
	}
}
func TestBankLocal(t *testing.T) {
	dsn := os.Getenv("TREYL_TEST_DB")
	if dsn == "" {
		t.Skip("optional isolated Postgres test")
	}
	ctx := context.Background()
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	config.MaxConns = 1
	db, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(ctx, strings.ReplaceAll(schema+bankSchema+identitySchema, "CREATE TABLE", "CREATE TEMP TABLE")); err != nil {
		t.Fatal(err)
	}
	count := 0
	g := fixtureGateway(t, &count)
	g.db = db
	var destination string
	var requested bankOrder
	var mutate func(*bankOrder)
	refuse := false
	g.client.Transport = fakeTransport(func(r *http.Request) (*http.Response, error) {
		body := `{"verified":true}`
		if strings.HasSuffix(r.URL.Path, "/orders/abc") {
			data, _ := json.Marshal(map[string]any{"order": requested})
			body = string(data)
		} else if strings.HasSuffix(r.URL.Path, "/orders") && r.Method == "GET" {
			data, _ := json.Marshal(map[string]any{"items": []bankOrder{requested}})
			body = string(data)
		} else if strings.HasSuffix(r.URL.Path, "/orders") {
			if refuse {
				return &http.Response{StatusCode: 400, Body: io.NopCloser(strings.NewReader(`{"code":"settle_required","error":"1234567890"}`))}, nil
			}
			count++
			if r.Header.Get("Idempotency-Key") == "" {
				t.Fatal("missing retry key")
			}
			requested = bankOrder{}
			if json.NewDecoder(r.Body).Decode(&requested) != nil || !requested.targets(destination) {
				t.Fatal("wrong order destination")
			}
			requested.Settle.To = json.RawMessage(`"address"`)
			requested.ID = "abc"
			requested.Status = "awaiting_payment"
			requested.AmountNgn = 5010
			requested.ExpiresAt = "2099-01-01T00:00:00Z"
			requested.PayTo.Bank = "Test"
			requested.PayTo.AccountNumber = "1234567890"
			requested.PayTo.AccountName = "Fixture"
			if mutate != nil {
				mutate(&requested)
			}
			data, _ := json.Marshal(map[string]any{"order": requested})
			body = string(data)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	api := chi.NewRouter()
	api.Post("/{action}", g.bank)
	token := testAccess(t, api, g.origin)
	if err := db.QueryRow(ctx, "SELECT wallet FROM bank_sessions").Scan(&destination); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, "UPDATE bank_wallets SET submitted=true"); err != nil {
		t.Fatal(err)
	}
	ref := strings.Repeat("a", 64)
	for i := range 3 {
		if i == 2 {
			if _, err := db.Exec(ctx, "update pg_temp.treyl_bank set details=null,provider_id=null where ref=$1", ref); err != nil {
				t.Fatal(err)
			}
		}
		r := httptest.NewRequest("POST", "/orders", strings.NewReader(fmt.Sprintf(`{"ref":"%s","amountNgn":5000,"wallet":"attacker","settle":{"address":"attacker"}}`, ref)))
		r.Header.Set("Origin", g.origin)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Treyl-Bank", token)
		w := httptest.NewRecorder()
		api.ServeHTTP(w, r)
		if w.Code != 200 || !strings.Contains(w.Body.String(), "5010") {
			t.Fatal(i, w.Code)
		}
	}
	if count != 1 {
		t.Fatal("duplicate")
	}
	original := requested
	post := func(action, id string) *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/"+action, strings.NewReader(fmt.Sprintf(`{"ref":"%s","amountNgn":5000}`, id)))
		r.Header.Set("Origin", g.origin)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Treyl-Bank", token)
		w := httptest.NewRecorder()
		api.ServeHTTP(w, r)
		if strings.Contains(w.Body.String(), "1234567890") {
			t.Fatal("unsafe bank details")
		}
		return w
	}
	refuse = true
	if w := post("orders", strings.Repeat("3", 64)); w.Code != 422 || !strings.Contains(w.Body.String(), "settle_required") {
		t.Fatal("provider refusal", w.Code)
	}
	refuse = false
	requested.Settle.To = json.RawMessage(`"app"`)
	if post("orders", ref).Code != 422 || post("status", ref).Code != 200 {
		t.Fatal("saved app destination")
	}
	requested = original
	if _, err := db.Exec(ctx, "update pg_temp.treyl_bank set details=details-'Wallet' where ref=$1", ref); err != nil {
		t.Fatal(err)
	}
	if post("orders", ref).Code != 422 || post("status", ref).Code != 200 {
		t.Fatal("legacy deposit")
	}
	for i, change := range []func(*bankOrder){
		func(o *bankOrder) { o.Settle.Address = "0x" + strings.Repeat("9", 64) },
		func(o *bankOrder) { o.Settle.Chain = "base" },
		func(o *bankOrder) { o.Settle.Asset = "SUI" },
		func(o *bankOrder) { o.Settle.Address = "" },
		func(o *bankOrder) { o.Settle.To = json.RawMessage(`"app"`) },
		func(o *bankOrder) { o.Settle.To = json.RawMessage(`null`) },
	} {
		mutate = change
		id := strings.Repeat(string("cdef12"[i]), 64)
		for range 2 {
			w := post("orders", id)
			if w.Code != 422 || !strings.Contains(w.Body.String(), "destination_mismatch") {
				t.Fatalf("unsafe order %d %d", i, w.Code)
			}
			var empty bool
			if err := db.QueryRow(ctx, "select details is null and provider_id is null from treyl_bank where ref=$1", id).Scan(&empty); err != nil || !empty {
				t.Fatal("saved unverified details")
			}
		}
	}
	requested = original
	mutate = nil
	if _, err := db.Exec(ctx, "update pg_temp.treyl_bank set details=jsonb_set(details,'{Wallet}',to_jsonb($2::text)) where ref=$1", ref, destination); err != nil {
		t.Fatal(err)
	}
	for i, stage := range []string{"received", "delivered", "delivered", "processing"} {
		event := "naira.order." + stage
		raw, _ := json.Marshal(map[string]any{"event": event, "data": map[string]string{"status": stage, "id": "abc"}})
		r := httptest.NewRequest("POST", "/", strings.NewReader(string(raw)))
		r.Header.Set("X-Klyro-Event", event)
		r.Header.Set("X-Klyro-Delivery", fmt.Sprint(i))
		r.Header.Set("X-Klyro-Signature", signature(string(raw), time.Now().Unix()))
		w := httptest.NewRecorder()
		g.webhook(w, r)
		if w.Code != 204 {
			t.Fatal(w.Code)
		}
	}
	var status string
	if db.QueryRow(ctx, "select status from treyl_bank where ref=$1", ref).Scan(&status) != nil || status != "received" {
		t.Fatal(status)
	}
	customer, _, ok := g.bankCustomer(ctx, token)
	if !ok {
		t.Fatal("customer")
	}
	testDirectOrder(t, g, requested, token)
	if _, err := db.Exec(ctx, "update pg_temp.treyl_bank set status='received' where ref=$1", ref); err != nil {
		t.Fatal(err)
	}
	raw := `{"event":"naira.order.delivered","data":{"id":"abc","status":"delivered","settle":{"asRequested":false}}}`
	r := httptest.NewRequest("POST", "/", strings.NewReader(raw))
	r.Header.Set("X-Klyro-Event", "naira.order.delivered")
	r.Header.Set("X-Klyro-Delivery", "fallback")
	r.Header.Set("X-Klyro-Signature", signature(raw, time.Now().Unix()))
	w := httptest.NewRecorder()
	g.webhook(w, r)
	if w.Code != 204 || !strings.Contains(post("status", ref).Body.String(), "settlement_review") {
		t.Fatal("fallback", w.Code)
	}
	payoutRef := strings.Repeat("b", 64)
	quote := instructions{AmountNgn: 1000, AccountName: "Example", AccountNumber: "1234", Address: fixtureDestination, Memo: "10000000000000008", Amount: "0.69345", Fee: "0.00345", ExpiresAt: time.Now().Add(time.Hour).Format(time.RFC3339)}
	rawQuote, _ := json.Marshal(quote)
	if _, err = db.Exec(ctx, "INSERT INTO treyl_bank(ref,customer,kind,fingerprint,provider_id,details) VALUES($1,$2,'payouts','test','test',$3)", payoutRef, customer, rawQuote); err != nil {
		t.Fatal(err)
	}
	claim := func(q instructions, want int) {
		t.Helper()
		body, _ := json.Marshal(bankForm{Ref: payoutRef, FundingFrom: fixtureTreasury, FundingHash: strings.Repeat("3", 64), Expected: q})
		r := httptest.NewRequest("POST", "/fund-payout", strings.NewReader(string(body)))
		r.Header.Set("Origin", g.origin)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Treyl-Bank", token)
		w := httptest.NewRecorder()
		api.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("claim got %d expected %d", w.Code, want)
		}
	}
	changed := quote
	changed.Memo = "2"
	claim(changed, 409)
	changed = quote
	changed.Amount = "1"
	claim(changed, 409)
	if _, err = db.Exec(ctx, "UPDATE treyl_bank SET status='processing' WHERE ref=$1", payoutRef); err != nil {
		t.Fatal(err)
	}
	claim(quote, 409)
	if _, err = db.Exec(ctx, "UPDATE treyl_bank SET status='pending' WHERE ref=$1", payoutRef); err != nil {
		t.Fatal(err)
	}
	expired := quote
	expired.ExpiresAt = time.Now().Add(-time.Minute).Format(time.RFC3339)
	oldQuote, _ := json.Marshal(expired)
	if _, err = db.Exec(ctx, "UPDATE treyl_bank SET details=$1 WHERE ref=$2", oldQuote, payoutRef); err != nil {
		t.Fatal(err)
	}
	claim(expired, 409)
	if _, err = db.Exec(ctx, "UPDATE treyl_bank SET details=$1 WHERE ref=$2", rawQuote, payoutRef); err != nil {
		t.Fatal(err)
	}
	claim(quote, 200)
	claim(quote, 409)
	if db.QueryRow(ctx, "select status from treyl_bank where ref=$1", payoutRef).Scan(&status) != nil || status != "pending" {
		t.Fatal("claim changed payout status")
	}
	testConversionClaim(t, g, customer, token)
	testDepositRecovery(t, g, customer, token)
}

func TestBankDirectory(t *testing.T) {
	for _, input := range []string{`{"items":[{"name":"Bank","code":"001"}]}`, `{"banks":[{"BankName":"Bank","BankCode":"001"}]}`, `[{"code":"001","name":"Bank"}]`} {
		list, err := decodeBanks([]byte(input))
		if err != nil || len(list) != 1 || list[0].Code != "001" || list[0].Name != "Bank" {
			t.Fatal(input, err)
		}
	}
	for _, input := range []string{"null", "[]", "{}", `{"items":[null]}`, `{"banks":null}`} {
		if _, err := decodeBanks([]byte(input)); err == nil {
			t.Fatal(input)
		}
	}
}
func TestOrderFailureStatus(t *testing.T) {
	for code, want := range map[string]int{"idempotency_conflict": 409, "customer_not_verified": 422, "veil_rate_limited": 429, "onramp_unavailable": 503, "idempotency_in_progress": 503, "": 503} {
		if got := orderFailureStatus(bankFailure{Code: code}); got != want {
			t.Fatal(code, got)
		}
	}
}

func TestOrderAmountFormats(t *testing.T) {
	for _, input := range []string{`"5010"`, `"5010.00"`, `5010`, `5010.0`} {
		var result bankResult
		raw := fmt.Sprintf(`{"order":{"id":"fixture","amountNgn":%s,"expiresAt":"2031-01-01T00:00:00Z","payTo":{"bank":"Test","accountNumber":"1234567890","accountName":"Fixture"}}}`, input)
		if err := json.Unmarshal([]byte(raw), &result); err != nil {
			t.Fatal(err)
		}
		if _, d, err := result.instructions(false, 5000); err != nil || d.AmountNgn != 5010 {
			t.Fatal(input, err)
		}
	}
	for _, input := range []string{`"5010.01"`, `-1`, `null`, `0`, `"1e4"`, `"999999999999999999999"`} {
		var amount providerNaira
		if json.Unmarshal([]byte(input), &amount) == nil {
			t.Fatal(input)
		}
	}
}

func TestRecoverExistingOrder(t *testing.T) {
	count := 0
	g := fixtureGateway(t, &count)
	entry := `{"id":"old","status":"awaiting_payment","customerRef":"buyer","metadata":{"treyl":"existing"},"amountNgn":"1090","payTo":{"bank":"Fixture","accountName":"Test","accountNumber":"1234567890"},"expiresAt":"2099-01-01T00:00:00Z"}`
	body := entry
	g.client.Transport = fakeTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method != "GET" || r.URL.Query().Get("customerRef") != "buyer" {
			t.Fatal("unexpected request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"items":[` + body + `]}`))}, nil
	})
	result, err := g.recoverOrder(context.Background(), "buyer", "existing")
	if err != nil {
		t.Fatal(err)
	}
	id, d, err := result.instructions(false, 1000)
	if err != nil || id != "old" || d.AmountNgn != 1090 {
		t.Fatal("wrong recovered order")
	}
	for _, body = range []string{entry + "," + entry, strings.Replace(entry, "buyer", "other", 1), strings.Replace(entry, "existing", "other", 1), strings.Replace(entry, "2099", "2000", 1), strings.Replace(entry, "awaiting_payment", "delivered", 1)} {
		if _, err = g.recoverOrder(context.Background(), "buyer", "existing"); err == nil {
			t.Fatal("unsafe recovery")
		}
	}
}

func TestHostedBankOrigin(t *testing.T) {
	for _, s := range []string{"", "https://*.example.com", "http://app.example.com", "https://app.example.com/", "https://example.com@other.example.com", "https://app.example.com?q=1"} {
		if validBankOrigin(s) {
			t.Errorf("unexpected origin accepted: %s", s)
		}
	}
	g := gateway{origin: "https://app.example.com", key: "test", secret: "fixture", db: &pgxpool.Pool{}}
	if !g.bankEnabled() || g.enabled() {
		t.Fatal("hosted bank origin must only enable bank routes")
	}
	req := httptest.NewRequest("POST", "/api/v1/bank/init", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://other.example.com")
	w := httptest.NewRecorder()
	g.bank(w, req)
	if w.Code != 403 {
		t.Fatal(w.Code)
	}
}

func TestHostedBankInit(t *testing.T) {
	g := gateway{origin: "https://app.example.com", key: "test", secret: "fixture", db: &pgxpool.Pool{}, client: &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		if !strings.HasSuffix(r.URL.Path, "/rate") {
			t.Fatal("expected rate lookup")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"Rate":1500}`))}, nil
	})}}
	router := chi.NewRouter()
	router.Post("/api/v1/bank/{action}", g.bank)
	req := httptest.NewRequest("POST", "/api/v1/bank/init", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", g.origin)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	cookies := w.Result().Cookies()
	if w.Code != 200 || len(cookies) != 0 {
		t.Fatalf("bank init failed: %d", w.Code)
	}
}

func TestVerifyFailures(t *testing.T) {
	for _, c := range []struct {
		response       string
		upstream, want int
	}{
		{`{"code":"invalid_request"}`, 400, 400},
		{`{"code":"nin_in_use"}`, 409, 423},
		{`{"code":"nin_not_verified"}`, 422, 422},
		{`{"code":"cashout_refused"}`, 422, 422},
		{`{"code":"cashout_refused"}`, 503, 503},
		{`{"code":"veil_rate_limited"}`, 429, 429},
		{`{"code":"unauthorized"}`, 401, 503},
		{`not json`, 502, 503},
		{"", 0, 503},
	} {
		g := gateway{client: &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
			if c.upstream == 0 {
				return nil, context.DeadlineExceeded
			}
			return &http.Response{StatusCode: c.upstream, Body: io.NopCloser(strings.NewReader(c.response))}, nil
		})}}
		var out bankResult
		if got := verifyFailureStatus(g.naira(context.Background(), "customers", "", map[string]string{}, &out)); got != c.want {
			t.Errorf("%s %d: got %d, want %d", c.response, c.upstream, got, c.want)
		}
	}
	for phone, want := range map[string]bool{"08012345678": true, "+2348012345678": true, "0801 234 5678": false, "12345": false} {
		if phonePattern.MatchString(phone) != want {
			t.Error(phone)
		}
	}
}

func testDepositRecovery(t *testing.T, g gateway, customer, token string) {
	ref, hash, dest := bankID(), bankID(), "C"+strings.Repeat("A", 55)
	raw, _ := json.Marshal(instructions{AmountNgn: 1100, AccountNumber: "1234567890", ExpiresAt: "2031-01-01T00:00:00Z"})
	if _, err := g.db.Exec(context.Background(), "INSERT INTO treyl_bank(ref,customer,kind,fingerprint,provider_id,details) VALUES($1,$2,'orders','test','sample_order_01',$3)", ref, customer, raw); err != nil {
		t.Fatal(err)
	}
	owner, amount, target := "wrong", "0.6467500", dest
	calls := 0
	g.client = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		return sampleResponse(fmt.Sprintf(`{"order":{"id":"sample_order_01","amountNgn":"1100","customerRef":"%s","metadata":{"treyl":"%s"},"status":"delivered","payTo":{"accountNumber":"1234567890"},"expiresAt":"2031-01-01T00:00:00Z","amountUsdc":"0.65","feeUsdc":"0.00325","deliverUsdc":"0.64675","deliveredTx":"%s","settleTo":"%s","settle":{"chain":"stellar","asset":"USDC","address":"%s"}}}`, owner, ref, hash, dest, dest)), nil
	})}
	old := marketClient
	defer func() { marketClient = old }()
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		return sampleResponse(fmt.Sprintf(`{"_embedded":{"records":[{"type":"invoke_host_function","transaction_hash":"%s","transaction_successful":true,"source_account":"%s","asset_balance_changes":[{"from":"%s","to":"%s","type":"transfer","asset_code":"USDC","asset_issuer":"%s","amount":"%s"}]}]}}`, hash, fixtureTreasury, fixtureTreasury, target, stellarIssuer, amount)), nil
	})}
	api := chi.NewRouter()
	api.Post("/{action}", g.bank)
	check := func(want string) {
		t.Helper()
		r := httptest.NewRequest("POST", "/status", strings.NewReader(fmt.Sprintf(`{"ref":"%s"}`, ref)))
		r.Header.Set("Origin", g.origin)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Treyl-Bank", token)
		r.Header.Set("X-Treyl-Reconcile", "1")
		w := httptest.NewRecorder()
		api.ServeHTTP(w, r)
		var result struct{ Status string }
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Status != want {
			t.Fatalf("deposit status %d %s, want %s", w.Code, result.Status, want)
		}
	}
	check("pending")
	owner, amount = customer, "0.6467400"
	check("pending")
	amount, target = "0.6467500", fixtureTreasury
	check("pending")
	target = dest
	check("delivered")
	check("delivered")
	if calls != 4 {
		t.Fatal("unexpected reconciliation count", calls)
	}
}

func TestWalletDeposit(t *testing.T) {
	old := marketClient
	defer func() { marketClient = old }()
	owner, sender := "0x"+strings.Repeat("1", 64), "0x"+strings.Repeat("2", 64)
	o := collection{DeliveredTx: strings.Repeat("A", 44), AmountUsdc: "1", FeeUsdc: "0.005", DeliverUsdc: "0.995"}
	requested := true
	o.Settle.Chain, o.Settle.Asset, o.Settle.Address, o.Settle.AsRequested = "sui", "USDC", owner, &requested
	recipient, credit := owner, "995000"
	marketClient = &http.Client{Transport: fakeTransport(func(*http.Request) (*http.Response, error) {
		return sampleResponse(fmt.Sprintf(`{"data":{"chainIdentifier":"%s","transaction":{"digest":"%s","sender":{"address":"%s"},"effects":{"timestamp":"2026-12-27T00:00:00Z","status":"SUCCESS","balanceChanges":{"nodes":[{"owner":{"address":"%s"},"amount":"-995000","coinType":{"repr":"%s"}},{"owner":{"address":"%s"},"amount":"%s","coinType":{"repr":"%s"}}]}}}}}`, chain, o.DeliveredTx, sender, sender, usdc, recipient, credit, usdc)), nil
	})}
	check := func(want bool) {
		t.Helper()
		if o.verifiedWallet(context.Background(), owner) != want {
			t.Fatal("unexpected wallet credit")
		}
	}
	check(true)
	requested = false
	check(false)
	requested = true
	recipient = sender
	check(false)
	recipient = owner
	credit = "994999"
	check(false)
	credit = "995000"
	o.Settle.Address = sender
	check(false)
}

func testDirectOrder(t *testing.T, g gateway, o bankOrder, token string) {
	t.Helper()
	requested := true
	o.Settle.AsRequested = &requested
	o.Status = "delivered"
	delivered := collection{bankOrder: o, AmountUsdc: "3", FeeUsdc: "0.015", DeliverUsdc: "2.985", DeliveredTx: strings.Repeat("A", 44)}
	g.client = &http.Client{Transport: fakeTransport(func(*http.Request) (*http.Response, error) {
		raw, _ := json.Marshal(map[string]collection{"order": delivered})
		return sampleResponse(string(raw)), nil
	})}
	old := marketClient
	defer func() { marketClient = old }()
	sender := "0x" + strings.Repeat("3", 64)
	target := sender
	marketClient = &http.Client{Transport: fakeTransport(func(*http.Request) (*http.Response, error) {
		var transaction Tx
		transaction.Sender.Address = sender
		transaction.Digest = delivered.DeliveredTx
		transaction.Effects.Status = "SUCCESS"
		transaction.Effects.Timestamp = time.Now().UTC().Format(time.RFC3339)
		for _, c := range []Change{{Owner: Address{sender}, Amount: "-2985000"}, {Owner: Address{target}, Amount: "2985000"}} {
			c.CoinType.Repr = usdc
			transaction.Effects.BalanceChanges.Nodes = append(transaction.Effects.BalanceChanges.Nodes, c)
		}
		raw, _ := json.Marshal(map[string]any{"data": map[string]any{"chainIdentifier": chain, "transaction": transaction}})
		return sampleResponse(string(raw)), nil
	})}
	api := chi.NewRouter()
	api.Post("/{action}", g.bank)
	for _, want := range []string{"received", "wallet_delivered", "wallet_delivered"} {
		r := httptest.NewRequest("POST", "/status", strings.NewReader(fmt.Sprintf(`{"ref":"%s"}`, o.Metadata.Treyl)))
		r.Header.Set("Origin", g.origin)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-Treyl-Bank", token)
		r.Header.Set("X-Treyl-Reconcile", "1")
		w := httptest.NewRecorder()
		api.ServeHTTP(w, r)
		var out struct {
			Status  string
			Details instructions
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &out) != nil || out.Status != want || want == "wallet_delivered" && (out.Details.Amount != "2.985" || out.Details.Wallet != o.Settle.Address) {
			t.Fatalf("wallet order %d %s want %s", w.Code, out.Status, want)
		}
		target = o.Settle.Address
	}
	// A missed fallback notification must also be caught by status reconciliation.
	requested = false
	ctx := context.Background()
	var details []byte
	if err := g.db.QueryRow(ctx, "update pg_temp.treyl_bank set status='received' where ref=$1 returning details", o.Metadata.Treyl).Scan(&details); err != nil {
		t.Fatal(err)
	}
	if status, err := g.reconcileDeposit(ctx, o.CustomerRef, o.Metadata.Treyl, o.ID, "received", details); err != nil || status != "settlement_review" {
		t.Fatal("fallback reconciliation", status, err)
	}

}

func TestDirectoryOnlyWithoutBankSession(t *testing.T) {
	g := gateway{origin: "https://app.example.com", key: "test", secret: "fixture", db: &pgxpool.Pool{}, client: &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		if !strings.HasSuffix(r.URL.Path, "/banks") || r.Method != "GET" {
			t.Fatal("unexpected upstream request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`[{"name":"Example","code":"001","private":"hidden"}]`))}, nil
	})}}
	router := chi.NewRouter()
	router.Post("/api/v1/bank/{action}", g.bank)
	for action, status := range map[string]int{"banks": 200, "holder": 401, "payouts": 401, "convert": 401, "status": 401, "customer": 401} {
		req := httptest.NewRequest("POST", "/api/v1/bank/"+action, strings.NewReader("{}"))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", g.origin)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != status || strings.Contains(w.Body.String(), "hidden") || (action == "banks" && !strings.Contains(w.Body.String(), "Example")) {
			t.Fatal(action, w.Code)
		}
	}
}

func TestDepositRefusals(t *testing.T) {
	for _, code := range []string{"settle_required", "bad_address", "below_minimum", "settle_limit", "bridge_refused", "bridge_unavailable"} {
		w := httptest.NewRecorder()
		depositFailure(w, bankFailure{Code: code, Message: "1234567890"})
		var out bankFailure
		if w.Code != 422 || json.Unmarshal(w.Body.Bytes(), &out) != nil || out.Code != code || out.Message == "" || strings.Contains(w.Body.String(), "1234567890") {
			t.Fatal(code)
		}
	}
}

func TestSettlementDestination(t *testing.T) {
	owner := "0x" + strings.Repeat("a", 64)
	for _, tc := range []struct {
		field string
		valid bool
	}{{"", true}, {`,"to":"address"`, true}, {`,"to":"app"`, false}, {`,"to":null`, false}, {`,"to":""`, false}, {`,"to":"other"`, false}, {`,"to":1`, false}} {
		var o bankOrder
		if json.Unmarshal([]byte(fmt.Sprintf(`{"settle":{"address":"%s","asset":"USDC","chain":"sui"%s}}`, owner, tc.field)), &o) != nil || o.targets(owner) != tc.valid {
			t.Fatal(tc.field)
		}
	}
}
