package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCashConversionRoutes(t *testing.T) {
	for _, pair := range []swapCoin{{"sui", "SUI"}, {"sui", "USDC"}, {"base", "USDC"}, {"base", "ETH"}} {
		size := 64
		if pair.Chain == "base" {
			size = 40
		}
		c := conversion{Source: "0x" + strings.Repeat("1", size), Stellar: fixtureDestination, Amount: "0.465888", Chain: pair.Chain, Asset: pair.Asset, Nonce: bankID()}
		o := swapFixture(c.Source, c.Nonce)
		o.From.Chain = c.Chain
		o.From.Asset = c.Asset
		o.To.Chain = "stellar"
		o.To.Address = c.Stellar
		o.Deposit.Address = "0x" + strings.Repeat("2", size)
		if !c.matches(o, c.Nonce) {
			t.Fatal("valid route refused", pair)
		}
		for _, change := range []func(*providerSwap){
			func(v *providerSwap) { v.To.Address = fixtureTreasury },
			func(v *providerSwap) { v.To.Chain = "sui" },
			func(v *providerSwap) { v.To.Asset = "XLM" },
			func(v *providerSwap) { v.Deposit.Amount = "0.465889" },
			func(v *providerSwap) { v.Deposit.Memo = "unexpected" },
			func(v *providerSwap) { v.RefundTo = v.Deposit.Address },
			func(v *providerSwap) { v.CustomerRef = bankID() },
			func(v *providerSwap) { v.Status = "completed" },
		} {
			bad := o
			change(&bad)
			if c.matches(bad, c.Nonce) {
				t.Fatal("mismatch accepted", pair)
			}
		}
	}
}

func testConversionClaim(t *testing.T, g gateway, customer, token string) {
	t.Helper()
	c := conversion{Chain: "base", Asset: "ETH", Source: "0x" + strings.Repeat("7", 40), Amount: "0.465888", Stellar: fixtureDestination, Nonce: bankID()}
	var o providerSwap
	g.client.Transport = fakeTransport(func(r *http.Request) (*http.Response, error) {
		if r.Method == "POST" {
			var body struct {
				swapRequest
				CustomerRef, IdempotencyKey string
			}
			if json.NewDecoder(r.Body).Decode(&body) != nil || body.From.Asset != "ETH" || body.From.Chain != "base" || body.To.Address != c.Stellar || body.To.Asset != "USDC" || body.To.Chain != "stellar" || body.RefundTo != c.Source || body.CustomerRef != body.IdempotencyKey || body.CustomerRef == "" {
				t.Fatal("invalid convert request")
			}
			o = swapFixture(c.Source, body.CustomerRef)
			o.From.Asset = "ETH"
			o.From.Chain = "base"
			o.To.Chain = "stellar"
			o.To.Address = c.Stellar
			o.Deposit.Address = "0x" + strings.Repeat("9", 40)
		}
		raw, _ := json.Marshal(map[string]any{"swap": o})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(raw)))}, nil
	})
	call := func(want int) {
		t.Helper()
		w := httptest.NewRecorder()
		g.conversionOrder(w, httptest.NewRequest("POST", "/", nil), customer, token, c)
		if w.Code != want {
			t.Fatalf("conversion %d want %d", w.Code, want)
		}
	}
	call(200)
	c.ID = o.ID
	c.Deposit = o.Deposit.Address
	c.Minimum = "0.01"
	c.Hash = "0x" + strings.Repeat("a", 64)
	call(409)
	c.Minimum = o.To.MinAmount
	call(200)
	call(409)
	c.Hash = ""
	call(200)
}
