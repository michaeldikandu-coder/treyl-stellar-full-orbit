package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestMainnetBalances(t *testing.T) {
	old := marketClient
	defer func() { marketClient = old }()
	stellarID := "G" + strings.Repeat("A", 55)
	baseID := "0x" + strings.Repeat("1", 40)
	chainID := "0x2105"
	passphrase := "Public Global Stellar Network ; September 2015"
	status := 200
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		var body string
		code := 200
		switch r.URL.String() {
		case mainHorizon:
			body = `{"network_passphrase":"` + passphrase + `"}`
		case mainHorizon + "/accounts/" + stellarID:
			code = status
			body = `{"id":"` + stellarID + `","balances":[{"asset_type":"native","balance":"12.5000001"},{"asset_code":"USDC","asset_issuer":"wrong","is_authorized":true,"balance":"99.00"},{"asset_code":"USDC","asset_issuer":"` + stellarIssuer + `","is_authorized":true,"balance":"1.2345679"}]}`
		case networks["Base"].endpoint:
			var req struct {
				Method string
				Params []json.RawMessage
			}
			if json.NewDecoder(r.Body).Decode(&req) != nil {
				t.Fatal("invalid RPC")
			}
			result := chainID
			switch req.Method {
			case "eth_chainId":
			case "eth_call":
				if !strings.Contains(string(req.Params[0]), networks["Base"].token) || !strings.Contains(string(req.Params[0]), baseID[2:]) {
					t.Fatal("wrong token or owner")
				}
				result = "0x" + strings.Repeat("0", 58) + "0f4240"
			case "eth_getBalance":
				if string(req.Params[0]) != `"`+baseID+`"` {
					t.Fatal("wrong account")
				}
				result = "0xde0b6b3a7640000"
			default:
				t.Fatal("unexpected RPC")
			}
			body = `{"id":1,"result":"` + result + `"}`
		default:
			t.Fatal("unexpected network")
		}
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body))}, nil
	})}
	check := func(network, address string, want int) nativeHolding {
		t.Helper()
		rec := httptest.NewRecorder()
		mainnetBalance(rec, httptest.NewRequest("POST", "/", strings.NewReader(`{"network":"`+network+`","address":"`+address+`"}`)))
		if rec.Code != want {
			t.Fatalf("%s: %d", network, rec.Code)
		}
		var h nativeHolding
		if want == 200 && json.NewDecoder(rec.Body).Decode(&h) != nil {
			t.Fatal("bad body")
		}
		return h
	}
	if h := check("Base Mainnet", baseID, 200); h.Native != "1000000000000000000" || h.Micros == nil || *h.Micros != "1000000" {
		t.Fatal(h)
	}
	if h := check("Stellar Mainnet", stellarID, 200); h.Native != "125000001" || h.Micros == nil || *h.Micros != "1234567" {
		t.Fatal(h)
	}
	status = 404
	if h := check("Stellar Mainnet", stellarID, 200); h.Active || h.Micros != nil {
		t.Fatal("inactive account")
	}
	passphrase = "Test SDF Network ; September 2015"
	chainID = "0x14a34"
	check("Stellar Mainnet", stellarID, 503)
	check("Base Mainnet", baseID, 503)
	check("Base Sepolia", baseID, 400)
	check("Stellar Testnet", stellarID, 400)
}
