package main

import (
	"context"
	"encoding/json"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"log"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"time"
)

const usdc = nativeUSDC
const chain = mainnetGenesis
const query = `query Receipt($id:String!){chainIdentifier transaction(digest:$id){digest sender{address} gasInput{gasSponsor{address}} effects{status timestamp gasEffects{gasSummary{computationCost storageCost storageRebate}} balanceChanges(first:50){pageInfo{hasNextPage} nodes{owner{address} amount coinType{repr}}}}}}`

type Address struct{ Address string }
type Change struct {
	Owner    Address
	Amount   string
	CoinType struct{ Repr string }
}
type Tx struct {
	Digest   string
	Sender   Address
	GasInput struct{ GasSponsor Address }
	Effects  struct {
		Status, Timestamp string
		GasEffects        struct{ GasSummary gasSummary }
		BalanceChanges    struct {
			Nodes    []Change
			PageInfo struct{ HasNextPage bool }
		}
	}
}
type Receipt struct {
	Digest, Sender, Recipient, Amount, Timestamp string
	Asset                                        string
}

var wallet = regexp.MustCompile("^0x[0-9a-f]{64}$")
var digest = regexp.MustCompile("^[1-9A-HJ-NP-Za-km-z]{43,44}$")

func verify(t Tx, id string) (Receipt, bool) {
	r := Receipt{Asset: "USDC", Digest: id, Sender: t.Sender.Address, Timestamp: t.Effects.Timestamp}
	if t.Digest != id || t.Effects.Status != "SUCCESS" || !wallet.MatchString(r.Sender) || t.Effects.BalanceChanges.PageInfo.HasNextPage || r.Timestamp == "" {
		return r, false
	}
	if amount, recipient, ok := nativeTransfer(t); ok {
		r.Asset = "SUI"
		r.Amount = amount
		r.Recipient = recipient
		return r, true
	}
	var debit, credit uint64
	for _, c := range t.Effects.BalanceChanges.Nodes {
		if c.CoinType.Repr != usdc {
			continue
		}
		a := c.Amount
		if c.Owner.Address == r.Sender {
			if debit > 0 || len(a) < 2 || a[0] != '-' {
				return r, false
			}
			n, err := strconv.ParseUint(a[1:], 10, 64)
			if err != nil || n == 0 {
				return r, false
			}
			debit = n
		} else {
			if credit > 0 || !wallet.MatchString(c.Owner.Address) {
				return r, false
			}
			n, err := strconv.ParseUint(a, 10, 64)
			if err != nil || n == 0 {
				return r, false
			}
			credit = n
			r.Recipient = c.Owner.Address
			r.Amount = a
		}
	}
	return r, debit > 0 && credit == debit
}
func receipt(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "digest")
	if !digest.MatchString(id) {
		http.Error(w, "Invalid digest", 400)
		return
	}
	payload := map[string]any{"query": query, "variables": map[string]string{"id": id}}
	var result struct {
		Errors []json.RawMessage
		Data   struct {
			ChainIdentifier string
			Transaction     Tx
		}
	}
	if graphRead(r.Context(), payload, &result) != nil {
		http.Error(w, "Verification unavailable", 502)
		return
	}
	data, ok := verify(result.Data.Transaction, id)
	if !ok || (data.Asset == "SUI" && r.URL.Query().Get("includeSui") != "true") {
		http.Error(w, "No verified direct payment", 404)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(data)
}
func main() {
	if len(os.Args) == 2 && os.Args[1] == "activation-worker" {
		runActivationWorker()
		return
	}
	var db *pgxpool.Pool
	if url := os.Getenv("DATABASE_URL"); url != "" {
		var err error
		db, err = pgxpool.New(context.Background(), url)
		if err != nil {
			log.Print("Database disabled due to configuration error")
		} else {
			defer db.Close()
		}
	}
	if len(os.Args) == 2 && os.Args[1] == "migrate" {
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()
		if migrate(ctx, db) != nil {
			log.Fatal("Storage migration failed")
		}
		return
	}
	api := chi.NewRouter()
	if mountKlyro(api, db) != nil {
		log.Print("Bank routes unavailable")
	}
	api.Get("/api/v1/live", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) })
	api.Get("/api/v1/ready", readiness(db))
	api.Get("/api/v1/health", readiness(db))
	api.Get("/api/v1/market/sui", suiQuotes.serve)
	api.Get("/api/v1/market/eth", ethQuotes.serve)
	api.Get("/api/v1/market/xlm", xlmQuotes.serve)
	api.Post("/api/v1/portfolio/usdc", trackedUSDC)
	api.Post("/api/v1/mainnet/balance", mainnetBalance)
	history := historyStore{db}
	api.Post("/api/v1/history/base", history.remember)
	api.Get("/api/v1/history/base/{address}", history.list)
	api.Get("/api/v1/activity/{address}", activity(db))
	api.Get("/api/v1/cards/receipts/{id}", cardStatus)
	api.Get("/api/v1/receipts/{digest}", receipt)
	addr := "127.0.0.1:8280"
	if port := os.Getenv("PORT"); port != "" {
		addr = ":" + port
	}
	log.Fatal((&http.Server{Addr: addr, Handler: api, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 20 * time.Second}).ListenAndServe())
}
