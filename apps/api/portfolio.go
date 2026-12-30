package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"regexp"
	"strings"
	"time"
)

const stellarIssuer = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN"

type evmSource struct{ endpoint, chainID, token string }

var networks = map[string]evmSource{
	"Base":     {"https://mainnet.base.org", "0x2105", "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"},
	"Ethereum": {"https://ethereum-rpc.publicnode.com", "0x1", "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48"},
}
var evmOwner = regexp.MustCompile("^0x[0-9a-fA-F]{40}$")
var weiHex = regexp.MustCompile("^0x[0-9a-fA-F]{1,64}$")
var uintWord = regexp.MustCompile("^0x[0-9a-fA-F]{64}$")
var decimalValue = regexp.MustCompile(`^[0-9]{1,20}(\.[0-9]{1,12})?$`)
var marketClient = &http.Client{Timeout: 7 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
var errRead = errors.New("balance or quote unavailable")

func marketJSON(ctx context.Context, url string, body any, dest any) error {
	method := "GET"
	var data bytes.Buffer
	if body != nil {
		method = "POST"
		if err := json.NewEncoder(&data).Encode(body); err != nil {
			return errRead
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, url, &data)
	if err != nil {
		return errRead
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := marketClient.Do(req)
	if err != nil {
		return errRead
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return errRead
	}
	return json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(dest)
}

// Round down at the display boundary. Stellar exposes seven decimal places.
func displayMicros(raw string) (string, error) {
	if !decimalValue.MatchString(raw) {
		return "", errRead
	}
	whole, fraction, _ := strings.Cut(raw, ".")
	digits := strings.TrimLeft(whole+(fraction + "000000")[:6], "0")
	if digits == "" {
		return "0", nil
	}
	return digits, nil
}

func (network evmSource) rpc(ctx context.Context, method string, params []any) (string, error) {
	var response struct {
		ID     int
		Result string
		Error  json.RawMessage
	}
	err := marketJSON(ctx, network.endpoint, map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params}, &response)
	if err != nil || response.ID != 1 || len(response.Error) > 0 || response.Result == "" {
		return "", errRead
	}
	return response.Result, nil
}
func (network evmSource) balance(ctx context.Context, owner string) (string, error) {
	id, err := network.rpc(ctx, "eth_chainId", []any{})
	if err != nil || id != network.chainID {
		return "", errRead
	}
	call := map[string]string{"to": network.token, "data": "0x70a08231" + strings.Repeat("0", 24) + strings.ToLower(owner[2:])}
	result, err := network.rpc(ctx, "eth_call", []any{call, "latest"})
	if err != nil || !uintWord.MatchString(result) {
		return "", errRead
	}
	amount, ok := new(big.Int).SetString(result[2:], 16)
	if !ok {
		return "", errRead
	}
	return amount.String(), nil
}

type assetLine struct {
	Code    string `json:"asset_code"`
	Issuer  string `json:"asset_issuer"`
	Balance string `json:"balance"`
}

func stellarBalance(ctx context.Context, owner string) (string, error) {
	var account struct {
		ID       string
		Balances []assetLine
	}
	if marketJSON(ctx, "https://horizon.stellar.org/accounts/"+owner, nil, &account) != nil || account.ID != owner || account.Balances == nil {
		return "", errRead
	}
	for _, line := range account.Balances {
		if line.Code == "USDC" && line.Issuer == stellarIssuer {
			return displayMicros(line.Balance)
		}
	}
	return "0", nil
}

func trackedUSDC(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var in struct{ Network, Address string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 512)).Decode(&in) != nil {
		w.WriteHeader(400)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	var amount string
	var err error
	if in.Network == "Stellar" && stellar.MatchString(in.Address) {
		amount, err = stellarBalance(ctx, in.Address)
	} else if network, ok := networks[in.Network]; ok && evmOwner.MatchString(in.Address) && in.Address != "0x"+strings.Repeat("0", 40) {
		amount, _, err = network.read(ctx, in.Address, false)
	} else {
		w.WriteHeader(400)
		return
	}
	if err != nil {
		w.WriteHeader(503)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"micros": amount, "network": in.Network, "address": in.Address})
}
