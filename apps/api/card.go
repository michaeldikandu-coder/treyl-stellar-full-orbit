package main

import (
	"encoding/json"
	"github.com/go-chi/chi/v5"

	"net/http"
	"os"
	"strconv"
)

const mainnetGenesis = "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S"
const nativeUSDC = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC"
const mainnetGraph = "https://graphql.mainnet.sui.io/graphql"
const cardQuery = `query TreylReceipt($id:SuiAddress!){
 chainIdentifier
 object(address:$id){
  previousTransaction{digest sender{address} effects{status balanceChanges(first:50){pageInfo{hasNextPage} nodes{owner{address} amount coinType{repr}}}}}
  asMoveObject{contents{type{repr} json}}
 }
}`

type cardProof struct {
	ID, Invoice, Card, Merchant, Payer, Amount string
	PaidAt                                     string `json:"paid_at"`
}
type cardObject struct {
	PreviousTransaction Tx
	AsMoveObject        struct {
		Contents struct {
			Type struct{ Repr string }
			JSON cardProof
		}
	}
}

func (o cardObject) valid(pkg, id string) bool {
	p := o.AsMoveObject.Contents.JSON
	t := o.PreviousTransaction
	if !wallet.MatchString(pkg) || o.AsMoveObject.Contents.Type.Repr != pkg+"::card::Receipt" || !wallet.MatchString(id) || p.ID != id || !wallet.MatchString(p.Invoice) || !wallet.MatchString(p.Card) || !wallet.MatchString(p.Merchant) || !wallet.MatchString(p.Payer) || p.Payer == p.Merchant || p.Payer != t.Sender.Address || !digest.MatchString(t.Digest) || t.Effects.Status != "SUCCESS" || t.Effects.BalanceChanges.PageInfo.HasNextPage {
		return false
	}
	n, err := strconv.ParseUint(p.Amount, 10, 64)
	if err != nil || n == 0 {
		return false
	}
	at, err := strconv.ParseUint(p.PaidAt, 10, 64)
	if err != nil || at == 0 {
		return false
	}
	found := false
	for _, c := range t.Effects.BalanceChanges.Nodes {
		if c.Owner.Address == p.Merchant && c.CoinType.Repr == nativeUSDC {
			if found || c.Amount != p.Amount {
				return false
			}
			found = true
		}
	}
	return found
}
func cardStatus(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	pkg := os.Getenv("TREYL_CARD_PACKAGE")
	if !wallet.MatchString(pkg) {
		http.Error(w, "No verified Mainnet package configured", 503)
		return
	}
	id := chi.URLParam(r, "id")
	if !wallet.MatchString(id) {
		http.Error(w, "Invalid receipt ID", 400)
		return
	}
	payload := map[string]any{"query": cardQuery, "variables": map[string]string{"id": id}}
	var result struct {
		Errors []json.RawMessage
		Data   struct {
			ChainIdentifier string
			Object          cardObject
		}
	}
	if graphRead(r.Context(), payload, &result) != nil {
		w.WriteHeader(502)
		return
	}
	o := result.Data.Object
	if !o.valid(pkg, id) {
		http.Error(w, "No matching confirmed payment", 404)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"receipt": o.AsMoveObject.Contents.JSON, "digest": o.PreviousTransaction.Digest, "package": pkg, "chain": mainnetGenesis, "asset": nativeUSDC})
}
