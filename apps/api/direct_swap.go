package main

import (
	"encoding/json"
	"math/big"
	"net/http"
	"strings"
)

type swapCoin struct {
	Chain string `json:"chain"`
	Asset string `json:"asset"`
}

func (c swapCoin) offered() bool {
	switch c {
	case swapCoin{"btc", "BTC"}, swapCoin{"sui", "SUI"}, swapCoin{"stellar", "XLM"}, swapCoin{"eth", "ETH"}, swapCoin{"base", "ETH"}, swapCoin{"inj", "INJ"}, swapCoin{"injective", "INJ"}, swapCoin{"sui", "USDC"}, swapCoin{"stellar", "USDC"}:
		return true
	}
	return false
}

type swapAsset struct {
	swapCoin
	ChainName string `json:"chainName"`
	Decimals  int    `json:"decimals"`
}
type swapRequest struct {
	From swapCoin `json:"from"`
	To   struct {
		swapCoin
		Address string `json:"address"`
	} `json:"to"`
	Amount   string `json:"amount"`
	RefundTo string `json:"refundTo"`
	Slippage int    `json:"slippageBps"`
}
type swapPrice struct {
	From struct {
		swapCoin
		Amount string
	}
	To struct {
		swapCoin
		Address, ExpectedAmount, MinAmount string
	}
	KlyroFeeUsdc string
}

// Decimal text stays exact through validation, including assets with 18 decimals.
func swapValue(s string, decimals int) *big.Rat {
	_, fraction, _ := strings.Cut(s, ".")
	if !quoteAmount.MatchString(s) || len(fraction) > decimals {
		return nil
	}
	v, ok := new(big.Rat).SetString(s)
	if !ok {
		return nil
	}
	return v
}

// Only the public asset directory and non-binding quotes are exposed.
// No order IDs, deposit instructions or transfer endpoints are accepted.
func (g gateway) swapPreview(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	if g.key == "" {
		w.WriteHeader(503)
		return
	}
	var in swapRequest
	if r.Method == http.MethodPost {
		if g.origin == "" || r.Header.Get("Origin") != g.origin || r.Header.Get("Content-Type") != "application/json" {
			w.WriteHeader(403)
			return
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&in) != nil || in.From == in.To.swapCoin || !publicDestination.MatchString(in.RefundTo) || !publicDestination.MatchString(in.To.Address) {
			w.WriteHeader(400)
			return
		}
	}
	var list struct{ Items []swapAsset }
	if g.connect(r.Context(), "swaps/assets", "", nil, &list) != nil {
		w.WriteHeader(503)
		return
	}
	precision := map[swapCoin]int{}
	var assets []swapAsset
	for _, a := range list.Items {
		if _, seen := precision[a.swapCoin]; seen || !a.swapCoin.offered() || !networkCode.MatchString(a.Chain) || !assetCode.MatchString(a.Asset) || a.ChainName == "" || a.Decimals < 0 || a.Decimals > 30 {
			continue
		}
		precision[a.swapCoin] = a.Decimals
		assets = append(assets, a)
	}
	if len(assets) == 0 {
		w.WriteHeader(503)
		return
	}
	if r.Method == http.MethodGet {
		json.NewEncoder(w).Encode(assets)
		return
	}
	from, src := precision[in.From]
	to, dst := precision[in.To.swapCoin]
	value := swapValue(in.Amount, from)
	if !src || !dst || value == nil || value.Sign() != 1 {
		w.WriteHeader(400)
		return
	}
	in.Slippage = 100
	var result struct{ Quote swapPrice }
	if err := g.connect(r.Context(), "swaps/quote", "", in, &result); err != nil {
		if failure, ok := err.(bankFailure); ok {
			switch failure.Code {
			case "below_minimum", "bad_address", "unsupported_asset", "no_trustline", "poor_price", "no_liquidity", "bridge_refused":
				w.WriteHeader(422)
				json.NewEncoder(w).Encode(map[string]string{"code": failure.Code})
				return
			}
		}
		w.WriteHeader(503)
		return
	}
	q := result.Quote
	sent, expected, minimum, fee := swapValue(q.From.Amount, from), swapValue(q.To.ExpectedAmount, to), swapValue(q.To.MinAmount, to), swapValue(q.KlyroFeeUsdc, 6)
	if q.From.swapCoin != in.From || q.To.swapCoin != in.To.swapCoin || q.To.Address != in.To.Address || sent == nil || sent.Cmp(value) != 0 || expected == nil || minimum == nil || minimum.Sign() != 1 || minimum.Cmp(expected) > 0 || fee == nil {
		w.WriteHeader(502)
		return
	}
	json.NewEncoder(w).Encode(map[string]string{"expected": q.To.ExpectedAmount, "minimum": q.To.MinAmount, "fee": q.KlyroFeeUsdc})
}
