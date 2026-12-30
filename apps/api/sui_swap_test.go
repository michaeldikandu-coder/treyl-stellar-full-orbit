package main

import (
	"bytes"
	"context"
	"encoding/json"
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

func swapFixture(owner, ref string) providerSwap {
	var o providerSwap
	o.CustomerRef = ref
	o.ID = "swp_example12345"
	o.Status = "awaiting_deposit"
	o.RefundTo = owner
	o.From.Chain = "sui"
	o.From.Asset = "SUI"
	o.From.Amount = "0.465888"
	o.Deposit.Amount = o.From.Amount
	o.Deposit.Address = "0x" + strings.Repeat("2", 64)
	o.To.Chain = "sui"
	o.To.Asset = "USDC"
	o.To.Address = owner
	o.To.ExpectedAmount = "0.243793"
	o.To.MinAmount = "0.241355"
	o.ExpiresAt = time.Now().Add(time.Hour)
	return o
}
func TestSuiSwapValidation(t *testing.T) {
	owner := "0x" + strings.Repeat("1", 64)
	ref := bankID()
	o := swapFixture(owner, ref)
	valid := func(x providerSwap) bool { return x.matches(owner, ref, "0.465888") }
	if !valid(o) {
		t.Fatal("valid swap rejected")
	}
	for _, change := range []func(*providerSwap){
		func(v *providerSwap) { v.CustomerRef = bankID() },
		func(v *providerSwap) { v.Deposit.Amount = "0.465889" },
		func(v *providerSwap) { v.Deposit.Memo = "required" },
		func(v *providerSwap) { v.To.Address = v.Deposit.Address },
		func(v *providerSwap) { v.RefundTo = v.Deposit.Address },
		func(v *providerSwap) { v.To.Asset = "USDT" },
		func(v *providerSwap) { v.From.Chain = "base" },
		func(v *providerSwap) { v.Status = "completed" },
	} {
		bad := o
		change(&bad)
		if valid(bad) {
			t.Fatal("unsafe swap accepted")
		}
	}
	o.Status = "completed"
	o.DepositTx = strings.Repeat("A", 44)
	o.DeliveredTx = strings.Repeat("B", 44)
	o.To.Amount = "0.241354"
	if valid(o) {
		t.Fatal("short delivery accepted")
	}
	o.To.Amount = o.To.MinAmount
	if !valid(o) {
		t.Fatal("complete order rejected")
	}
}
func TestSuiSwapLocal(t *testing.T) {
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
	if _, err = db.Exec(ctx, strings.ReplaceAll(identitySchema, "CREATE TABLE", "CREATE TEMP TABLE")); err != nil {
		t.Fatal(err)
	}
	key := newTestKey(t)
	f := suiSwapRequest{Public: compressed(key), Amount: "0.465888"}
	owner := walletAddress(f.Public)
	count := 0
	g := fixtureGateway(t, &count)
	g.db = db
	var order providerSwap
	g.client.Transport = fakeTransport(func(r *http.Request) (*http.Response, error) {
		switch r.Method + " " + r.URL.Path {
		case "POST /v1/connect/swaps":
			count++
			var body struct {
				swapRequest
				CustomerRef, IdempotencyKey string
			}
			if json.NewDecoder(r.Body).Decode(&body) != nil || body.From.Asset != "SUI" || body.To.Asset != "USDC" || body.To.Address != owner || body.RefundTo != owner || body.Amount != f.Amount || body.CustomerRef != body.IdempotencyKey || body.Slippage != 100 {
				t.Fatal("invalid order")
			}
			order = swapFixture(owner, body.CustomerRef)
		case "GET /v1/connect/swaps/swp_example12345":
		default:
			t.Fatal("unexpected provider operation")
		}
		data, _ := json.Marshal(map[string]any{"swap": order})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(data))}, nil
	})
	api := chi.NewRouter()
	api.Post("/{step}", g.suiSwap)
	call := func(step string, want int) []byte {
		t.Helper()
		b, _ := json.Marshal(f)
		r := httptest.NewRequest("POST", "/"+step, bytes.NewReader(b))
		r.Header.Set("Origin", g.origin)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		api.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("%s got %d expected %d", step, w.Code, want)
		}
		return w.Body.Bytes()
	}
	if json.Unmarshal(call("challenge", 200), &f.Nonce) != nil {
		t.Fatal("nonce")
	}
	f.Proof = fixtureProof(t, key, f.Nonce, g.origin)
	f.From, f.To = "USDC", "SUI"
	call("prepare", 401)
	f.From, f.To = "SUI", "USDC"
	f.Amount = "2"
	call("prepare", 401)
	f.Amount = "0.465888"
	call("prepare", 200)
	call("prepare", 401)
	if count != 1 {
		t.Fatal("order duplicated")
	}
	f.ID = order.ID
	call("status", 200)
	order.RefundTo = order.Deposit.Address
	call("status", 502)
}

func TestStableSwapDirection(t *testing.T) {
	owner := "0x" + strings.Repeat("1", 64)
	ref := bankID()
	o := swapFixture(owner, ref)
	o.From.Asset = "USDC"
	o.To.Asset = "SUI"
	o.To.MinAmount = "0.123456789"
	if !o.matchesPair(owner, ref, "0.465888", "USDC", "SUI") || o.matchesPair(owner, ref, "0.465888", "SUI", "USDC") {
		t.Fatal("direction")
	}
	o.To.Asset = "AUSD"
	if o.matchesPair(owner, ref, "0.465888", "USDC", "AUSD") {
		t.Fatal("fractional micro")
	}
	o.To.MinAmount = "0.123456"
	if !o.matchesPair(owner, ref, "0.465888", "USDC", "AUSD") {
		t.Fatal("stable pair")
	}
}
