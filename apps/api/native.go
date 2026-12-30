package main

import (
	"context"
	"encoding/json"
	"math/big"
	"net/http"
	"strings"
	"time"
)

const mainHorizon = "https://horizon.stellar.org"

type nativeHolding struct {
	Network string  `json:"network"`
	Address string  `json:"address"`
	Native  string  `json:"native"`
	Micros  *string `json:"micros"`
	Active  bool    `json:"active"`
}

func (h *nativeHolding) readStellar(ctx context.Context) error {
	for _, endpoint := range readEndpoints("TREYL_HORIZON", mainHorizon) {
		attempt := nativeHolding{Address: h.Address, Network: h.Network}
		limit, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := attempt.readStellarAt(limit, strings.TrimRight(endpoint, "/"))
		cancel()
		if err == nil {
			*h = attempt
			return nil
		}
	}
	return errRead
}
func (h *nativeHolding) readStellarAt(ctx context.Context, endpoint string) error {
	var info struct {
		Passphrase string `json:"network_passphrase"`
	}
	if marketJSON(ctx, endpoint, nil, &info) != nil || info.Passphrase != "Public Global Stellar Network ; September 2015" {
		return errRead
	}
	req, err := http.NewRequestWithContext(ctx, "GET", endpoint+"/accounts/"+h.Address, nil)
	if err != nil {
		return errRead
	}
	res, err := marketClient.Do(req)
	if err != nil {
		return errRead
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		h.Native = "0"
		return nil
	}
	var account struct {
		ID       string
		Balances []struct {
			assetLine
			Type       string `json:"asset_type"`
			Authorized bool   `json:"is_authorized"`
		}
	}
	if res.StatusCode != 200 || json.NewDecoder(http.MaxBytesReader(nil, res.Body, 1<<20)).Decode(&account) != nil || account.ID != h.Address {
		return errRead
	}
	for _, line := range account.Balances {
		if line.Type == "native" {
			whole, frac, _ := strings.Cut(line.Balance, ".")
			if !decimalValue.MatchString(line.Balance) || len(frac) > 7 || h.Native != "" {
				return errRead
			}
			h.Native = strings.TrimLeft(whole+(frac + "0000000")[:7], "0")
			if h.Native == "" {
				h.Native = "0"
			}
		} else if line.Code == "USDC" && line.Issuer == stellarIssuer && line.Authorized {
			amount, err := displayMicros(line.Balance)
			if err != nil {
				return err
			}
			h.Micros = &amount
		}
	}
	if h.Native == "" {
		return errRead
	}
	h.Active = true
	return nil
}

func (h *nativeHolding) readBase(ctx context.Context) error {
	micros, wei, err := networks["Base"].read(ctx, h.Address, true)
	if err != nil {
		return err
	}
	n, ok := new(big.Int).SetString(wei[2:], 16)
	if !ok || n.Sign() < 0 {
		return errRead
	}
	h.Native = n.String()
	h.Micros = &micros
	h.Active = true
	return nil
}

func mainnetBalance(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var input struct{ Network, Address string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 512)).Decode(&input) != nil {
		w.WriteHeader(400)
		return
	}
	h := nativeHolding{Network: input.Network, Address: input.Address}
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	var err error
	switch {
	case h.Network == "Stellar Mainnet" && stellar.MatchString(h.Address):
		err = h.readStellar(ctx)
	case h.Network == "Base Mainnet" && evmOwner.MatchString(h.Address) && h.Address != "0x"+strings.Repeat("0", 40):
		err = h.readBase(ctx)
	default:
		w.WriteHeader(400)
		return
	}
	if err != nil {
		w.WriteHeader(503)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(h)
}
