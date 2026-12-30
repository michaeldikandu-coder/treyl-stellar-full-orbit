package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestBankPreview(t *testing.T) {
	addr := "0x" + strings.Repeat("1", 64)
	requests := 0
	g := gateway{origin: "https://app.example.com", key: "fixture", client: &http.Client{Transport: fakeTransport(func(req *http.Request) (*http.Response, error) {
		if req.Method != "GET" {
			t.Fatal("preview must only read")
		}
		body := `{"items":[{"chain":"stellar","asset":"USDC","maxNgn":500000},{"chain":"sui","chainName":"Sui","asset":"USDC","maxNgn":100000}]}`
		switch req.URL.Path {
		case "/v1/connect/naira/networks":
		case "/v1/connect/naira/quote":
			requests++
			if req.URL.Query().Get("address") != addr {
				t.Fatal("wrong address")
			}
			to := addr
			if requests > 1 {
				to = "different"
			}
			body = fmt.Sprintf(`{"amountNgn":50000,"feeUsdc":"0.165","networkFeeUsdc":0,"settle":{"address":%q,"chain":"sui","asset":"USDC","expectedAmount":"32.835","minAmount":"32.835"}}`, to)
		default:
			t.Fatal("unexpected endpoint")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}}
	call := func(body string, status int) string {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/v1/swap/bank-preview", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", g.origin)
		w := httptest.NewRecorder()
		g.bankPreview(w, r)
		if w.Code != status {
			t.Fatalf("expected %d, got %d", status, w.Code)
		}
		return w.Body.String()
	}
	if strings.Contains(call("{}", 200), "stellar") {
		t.Fatal("shared account offered")
	}
	input := fmt.Sprintf(`{"amount":50000,"asset":"USDC","chain":"sui","address":%q}`, addr)
	call(strings.Replace(input, "50000", "100001", 1), 400)
	call(strings.Replace(input, "USDC", "SUI", 1), 400)
	if !strings.Contains(call(input, 200), "32.835") {
		t.Fatal("expected amount missing")
	}
	call(input, 502)
}

func TestDirectQuote(t *testing.T) {
	addr := "0x" + strings.Repeat("1", 64)
	quote := fmt.Sprintf(`{"quote":{"from":{"chain":"sui","asset":"SUI","amount":"10"},"to":{"chain":"sui","asset":"USDC","address":%q,"expectedAmount":"5.123456","minAmount":"5.099999"},"klyroFeeUsdc":"0"}}`, addr)
	response := quote
	calls := 0
	g := gateway{origin: "https://app.example.com", key: "fixture", client: &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		var body string
		switch r.Method + " " + r.URL.Path {
		case "GET /v1/connect/swaps/assets":
			body = `{"items":[{"chain":"sui","chainName":"Sui","asset":"SUI","decimals":9},{"chain":"sui","chainName":"Sui","asset":"USDC","decimals":6}]}`
		case "POST /v1/connect/swaps/quote":
			calls++
			payload, _ := io.ReadAll(r.Body)
			if !strings.Contains(string(payload), `"slippageBps":100`) {
				t.Fatal("slippage changed")
			}
			body = response
		default:
			t.Fatal("unexpected swap operation")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}}
	request := fmt.Sprintf(`{"from":{"chain":"sui","asset":"SUI"},"to":{"chain":"sui","asset":"USDC","address":%q},"refundTo":%q,"amount":"10.0"}`, addr, addr)
	run := func(payload string, status int) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/v1/swap/quote", strings.NewReader(payload))
		r.Header.Set("Origin", g.origin)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		g.swapPreview(w, r)
		if w.Code != status {
			t.Fatalf("got %d want %d", w.Code, status)
		}
	}
	run(strings.Replace(request, "10.0", "0.0000000001", 1), 400)
	run(strings.Replace(request, "USDC", "SUI", 1), 400)
	run(strings.Replace(request, "USDC", "FAKE", 1), 400)
	if calls != 0 {
		t.Fatal("invalid pair quoted")
	}
	run(request, 200)
	for _, replacement := range [][2]string{{addr, "other"}, {"10", "11"}, {"USDC", "USDT"}, {"5.099999", "6"}, {"5.123456", "5.1234567"}} {
		response = strings.Replace(quote, replacement[0], replacement[1], 1)
		run(request, 502)
	}
}

func TestOfferedSwapPairs(t *testing.T) {
	for _, c := range []swapCoin{{"btc", "BTC"}, {"sui", "SUI"}, {"stellar", "XLM"}, {"eth", "ETH"}, {"base", "ETH"}, {"inj", "INJ"}, {"injective", "INJ"}, {"sui", "USDC"}, {"stellar", "USDC"}} {
		if !c.offered() {
			t.Fatal("missing", c)
		}
	}
	for _, c := range []swapCoin{{"sui", "AUSD"}, {"base", "USDC"}, {"arb", "ETH"}, {"eth", "USDC"}, {"btc", "INJ"}} {
		if c.offered() {
			t.Fatal("unexpected", c)
		}
	}
}
