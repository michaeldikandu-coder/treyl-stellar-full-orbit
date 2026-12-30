package main

import (
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
)

type bankAsset struct {
	Chain     string `json:"chain"`
	ChainName string `json:"chainName"`
	Asset     string `json:"asset"`
	Max       int    `json:"maxNgn"`
}

var networkCode = regexp.MustCompile(`^[a-z0-9_-]{1,32}$`)
var assetCode = regexp.MustCompile(`^[A-Z0-9.]{1,16}$`)
var publicDestination = regexp.MustCompile(`^[A-Za-z0-9_-]{20,128}$`)
var quoteAmount = regexp.MustCompile(`^[0-9]{1,20}(\.[0-9]{1,30})?$`)

// These calls only inspect delivery options. They cannot create or fund orders.
func (g gateway) bankPreview(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if g.key == "" {
		w.WriteHeader(503)
		return
	}
	if r.Header.Get("Origin") != g.origin || r.Header.Get("Content-Type") != "application/json" {
		w.WriteHeader(403)
		return
	}
	var input struct {
		Chain, Asset, Address string
		Amount                int
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&input) != nil {
		w.WriteHeader(400)
		return
	}
	var list struct{ Items []bankAsset }
	if g.naira(r.Context(), "networks", "", nil, &list) != nil {
		w.WriteHeader(503)
		return
	}
	var routes []bankAsset
	allowed := false
	for _, item := range list.Items {
		// Stellar is the shared settlement account, never a personal destination.
		if item.Chain == "stellar" || !networkCode.MatchString(item.Chain) || !assetCode.MatchString(item.Asset) || item.Max < 1 {
			continue
		}
		routes = append(routes, item)
		if item.Chain == input.Chain && item.Asset == input.Asset && input.Amount >= 1000 && input.Amount <= item.Max {
			allowed = true
		}
	}
	w.Header().Set("Content-Type", "application/json")
	if len(routes) == 0 {
		w.WriteHeader(503)
		return
	}
	if input.Chain == "" {
		json.NewEncoder(w).Encode(routes)
		return
	}
	if !allowed || !publicDestination.MatchString(input.Address) {
		w.WriteHeader(400)
		return
	}
	params := url.Values{"chain": {input.Chain}, "asset": {input.Asset}, "address": {input.Address}, "amountNgn": {strconv.Itoa(input.Amount)}}
	var q struct {
		AmountNgn               int
		FeeUsdc, NetworkFeeUsdc json.Number
		Settle                  struct {
			Chain, Asset, Address     string
			ExpectedAmount, MinAmount json.Number
		}
	}
	if g.naira(r.Context(), "quote?"+params.Encode(), "", nil, &q) != nil {
		w.WriteHeader(502)
		return
	}
	s := q.Settle
	if q.AmountNgn != input.Amount || s.Chain != input.Chain || s.Asset != input.Asset || s.Address != input.Address {
		w.WriteHeader(502)
		return
	}
	result := map[string]string{"expected": s.ExpectedAmount.String(), "minimum": s.MinAmount.String(), "fee": q.FeeUsdc.String(), "networkFee": q.NetworkFeeUsdc.String()}
	for _, n := range result {
		if !quoteAmount.MatchString(n) {
			w.WriteHeader(502)
			return
		}
	}
	json.NewEncoder(w).Encode(result)
}
