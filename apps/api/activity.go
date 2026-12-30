package main

import (
	"context"
	"encoding/json"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"log"
	"net/http"
	"regexp"
	"time"
)

var activityCursor = regexp.MustCompile(`^[A-Za-z0-9_+/=-]+$`)

const recentQuery = `query Recent($address:SuiAddress!,$before:String){
 chainIdentifier transactions(last:30,before:$before,filter:{affectedAddress:$address}){
 pageInfo{hasPreviousPage startCursor}
 nodes{digest sender{address} gasInput{gasSponsor{address}} effects{status timestamp gasEffects{gasSummary{computationCost storageCost storageRebate}} balanceChanges(first:10){pageInfo{hasNextPage} nodes{owner{address} amount coinType{repr}}}}}}}`

func activity(db *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		address := chi.URLParam(r, "address")
		if !wallet.MatchString(address) {
			http.Error(w, "Invalid address", 400)
			return
		}
		variables := map[string]string{"address": address}
		before := r.URL.Query().Get("before")
		if before != "" {
			if len(before) > 2048 || !activityCursor.MatchString(before) {
				http.Error(w, "Invalid cursor", 400)
				return
			}
			variables["before"] = before
		}
		payload := map[string]any{"query": recentQuery, "variables": variables}
		var data struct {
			Errors []json.RawMessage
			Data   struct {
				ChainIdentifier string
				Transactions    struct {
					Nodes    []Tx
					PageInfo struct {
						HasPreviousPage bool
						StartCursor     string
					}
				}
			}
		}
		if graphRead(r.Context(), payload, &data) != nil {
			http.Error(w, "Unable to check Sui", 502)
			return
		}
		page := data.Data.Transactions
		if page.PageInfo.HasPreviousPage {
			next := page.PageInfo.StartCursor
			if len(next) > 2048 || !activityCursor.MatchString(next) || next == before || len(page.Nodes) == 0 {
				http.Error(w, "Invalid history page", 502)
				return
			}
			w.Header().Set("X-Activity-Before", next)
			// Include even transactions that do not yield a direct transfer.
			var oldest time.Time
			for _, tx := range page.Nodes {
				stamp, err := time.Parse(time.RFC3339Nano, tx.Effects.Timestamp)
				if err == nil && (oldest.IsZero() || stamp.Before(oldest)) {
					oldest = stamp
				}
			}
			if !oldest.IsZero() {
				w.Header().Set("X-Activity-Oldest", oldest.Format(time.RFC3339Nano))
			}
		}
		w.Header().Set("Cache-Control", "no-store")
		includeSui := r.URL.Query().Get("includeSui") == "true"
		results := []Receipt{}
		cacheCtx, cancel := context.WithTimeout(r.Context(), 300*time.Millisecond)
		defer cancel()
		cacheOK := db != nil
		for _, tx := range data.Data.Transactions.Nodes {
			item, ok := verify(tx, tx.Digest)
			if !ok || (item.Asset == "SUI" && !includeSui) || !digest.MatchString(item.Digest) || (address != item.Sender && address != item.Recipient) {
				continue
			}
			results = append(results, item)
			if cacheOK && item.Asset == "USDC" {
				if _, err := db.Exec(cacheCtx, "INSERT INTO verified_transfers VALUES ($1,$2,$3,$4::text::numeric,$5::text::timestamptz) ON CONFLICT DO NOTHING", item.Digest, item.Sender, item.Recipient, item.Amount, item.Timestamp); err != nil {
					cacheOK = false
					log.Print("Receipt cache write unavailable")
				}
			}
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(results)
	}
}
