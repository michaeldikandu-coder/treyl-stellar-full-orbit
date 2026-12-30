package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestMarketDecimals(t *testing.T) {
	for raw, want := range map[string]string{"0": "0", "1": "1000000", "0.0000009": "0", "0.58901": "589010", "123.4567899": "123456789"} {
		got, err := displayMicros(raw)
		if err != nil || got != want {
			t.Fatal(raw, got, err)
		}
	}
	for _, bad := range []string{"-1", "1e6", "NaN", ""} {
		if _, err := displayMicros(bad); err == nil {
			t.Fatal(bad)
		}
	}
}
func TestTrackedNetwork(t *testing.T) {
	old := marketClient
	defer func() { marketClient = old }()
	network := networks["Base"]
	owner := "0x" + strings.Repeat("1", 40)
	id := network.chainID
	marketClient = &http.Client{Transport: fakeTransport(func(r *http.Request) (*http.Response, error) {
		var q struct {
			Method string
			Params []json.RawMessage
		}
		if json.NewDecoder(r.Body).Decode(&q) != nil {
			t.Fatal("bad request")
		}
		result := id
		if q.Method == "eth_call" {
			if !strings.Contains(string(q.Params[0]), network.token) || !strings.Contains(string(q.Params[0]), "0x70a08231"+strings.Repeat("0", 24)+owner[2:]) {
				t.Fatal("wrong call")
			}
			result = "0x" + strings.Repeat("0", 59) + "f4240"
		} else if q.Method != "eth_chainId" {
			t.Fatal(q.Method)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"id":1,"result":"` + result + `"}`))}, nil
	})}
	if n, err := network.balance(context.Background(), owner); err != nil || n != "1000000" {
		t.Fatal(n, err)
	}
	id = "0x1"
	if _, err := network.balance(context.Background(), owner); err == nil {
		t.Fatal("wrong chain")
	}
}
