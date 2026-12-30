package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
)

var swapID = regexp.MustCompile("^swp_[A-Za-z0-9_-]{8,64}$")
var swapDestination = regexp.MustCompile("^0x[0-9a-f]{64}$")
var swapDigest = regexp.MustCompile("^[1-9A-HJ-NP-Za-km-z]{43,44}$")

type suiSwapRequest struct {
	Public            []byte
	From, To          string
	Nonce, Amount, ID string
	Proof             bankProof
}

type providerSwap struct {
	ID, CustomerRef, Status, RefundTo, DepositTx, DeliveredTx string
	From                                                      struct{ Chain, Asset, Amount string }
	To                                                        struct{ Chain, Asset, Address, ExpectedAmount, MinAmount, Amount string }
	Deposit                                                   struct{ Address, Memo, Amount string }
	ExpiresAt                                                 time.Time
}

func swapReference(owner, nonce, amount string) string {
	digest := sha256.Sum256([]byte("treyl:sui-usdc:" + owner + ":" + nonce + ":" + amount))
	return hex.EncodeToString(digest[:])
}

var suiSwapDecimals = map[string]int{"SUI": 9, "USDC": 6, "USDSUI": 6, "USDY": 6, "FDUSD": 6, "AUSD": 6, "USDB": 6}

func (o providerSwap) matches(owner, ref, amount string) bool {
	return o.matchesPair(owner, ref, amount, "SUI", "USDC")
}
func (o providerSwap) matchesPair(owner, ref, amount, from, to string) bool {
	src, dst := suiSwapDecimals[from], suiSwapDecimals[to]
	if src == 0 || dst == 0 || from == to {
		return false
	}
	sent, deposit, want := swapValue(o.From.Amount, src), swapValue(o.Deposit.Amount, src), swapValue(amount, src)
	expected, minimum := swapValue(o.To.ExpectedAmount, dst), swapValue(o.To.MinAmount, dst)
	if !swapID.MatchString(o.ID) || o.CustomerRef != ref || o.From.Chain != "sui" || o.From.Asset != from ||
		o.To.Chain != "sui" || o.To.Asset != to || o.To.Address != owner || o.RefundTo != owner ||
		!swapDestination.MatchString(o.Deposit.Address) || o.Deposit.Address == owner || o.Deposit.Address == "0x"+strings.Repeat("0", 64) || o.Deposit.Memo != "" ||
		o.ExpiresAt.IsZero() || sent == nil || deposit == nil || want == nil || want.Sign() != 1 || sent.Cmp(want) != 0 || deposit.Cmp(want) != 0 ||
		expected == nil || minimum == nil || minimum.Sign() != 1 || minimum.Cmp(expected) > 0 {
		return false
	}
	switch o.Status {
	case "awaiting_deposit":
		return o.DepositTx == ""
	case "processing", "incomplete", "refunded", "failed", "expired", "cancelled":
		return true
	case "completed":
		delivered := swapValue(o.To.Amount, dst)
		return delivered != nil && delivered.Cmp(minimum) >= 0 && swapDigest.MatchString(o.DepositTx) && swapDigest.MatchString(o.DeliveredTx)
	}
	return false
}

func (g gateway) suiSwap(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	if !g.bankEnabled() {
		w.WriteHeader(503)
		return
	}
	if r.Header.Get("Origin") != g.origin || r.Header.Get("Content-Type") != "application/json" {
		w.WriteHeader(403)
		return
	}
	var f suiSwapRequest
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&f) != nil || len(f.Public) != 33 {
		w.WriteHeader(400)
		return
	}
	if f.From == "" && f.To == "" {
		f.From, f.To = "SUI", "USDC"
	}
	if suiSwapDecimals[f.From] == 0 || suiSwapDecimals[f.To] == 0 || f.From == f.To {
		w.WriteHeader(400)
		return
	}
	n := swapValue(f.Amount, suiSwapDecimals[f.From])
	if n == nil || n.Sign() != 1 || len(f.Amount) > 21 {
		w.WriteHeader(400)
		return
	}
	owner := walletAddress(f.Public)
	ctx := r.Context()
	action := chi.URLParam(r, "step")
	// Old orders remain readable after an asset leaves the picker.
	if action != "status" && (!(swapCoin{"sui", f.From}).offered() || !(swapCoin{"sui", f.To}).offered()) {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	intent := "swap:" + f.From + ":" + f.To + ":" + f.Amount
	if action == "challenge" {
		nonce := bankID()
		_, err := g.db.Exec(ctx, `WITH old AS (DELETE FROM bank_challenges WHERE expires<=now())
 INSERT INTO bank_challenges VALUES($1,$2,$3,now()+interval '3 minutes')`, nonce, owner, intent)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		json.NewEncoder(w).Encode(nonce)
		return
	}
	if !ticket.MatchString(f.Nonce) {
		w.WriteHeader(400)
		return
	}
	ref := swapReference(owner, f.Nonce, f.Amount)
	if f.From != "SUI" || f.To != "USDC" {
		ref = swapReference(owner, f.Nonce, intent)
	}
	var result struct{ Swap providerSwap }
	switch action {
	case "prepare":
		if !validAssertion(g.origin, f.Nonce, f.Public, f.Proof) {
			w.WriteHeader(401)
			return
		}
		tag, err := g.db.Exec(ctx, "DELETE FROM bank_challenges WHERE nonce=$1 AND wallet=$2 AND source=$3 AND expires>now()", f.Nonce, owner, intent)
		if err != nil || tag.RowsAffected() != 1 {
			w.WriteHeader(401)
			return
		}
		body := map[string]any{"from": swapCoin{"sui", f.From}, "to": map[string]string{"chain": "sui", "asset": f.To, "address": owner}, "refundTo": owner, "amount": f.Amount, "slippageBps": 100, "customerRef": ref, "idempotencyKey": ref}
		if g.connect(ctx, "swaps", ref, body, &result) != nil {
			w.WriteHeader(502)
			return
		}
	case "status":
		if !swapID.MatchString(f.ID) {
			w.WriteHeader(400)
			return
		}
		if g.connect(ctx, "swaps/"+f.ID, "", nil, &result) != nil || result.Swap.ID != f.ID {
			w.WriteHeader(502)
			return
		}
	default:
		w.WriteHeader(404)
		return
	}
	o := result.Swap
	if !o.matchesPair(owner, ref, f.Amount, f.From, f.To) {
		w.WriteHeader(502)
		return
	}
	if action == "prepare" && (o.Status != "awaiting_deposit" || time.Until(o.ExpiresAt) < time.Minute) {
		w.WriteHeader(409)
		return
	}
	json.NewEncoder(w).Encode(map[string]any{"id": o.ID, "status": o.Status, "deposit": o.Deposit.Address, "expires": o.ExpiresAt, "expected": o.To.ExpectedAmount, "minimum": o.To.MinAmount, "received": o.To.Amount, "delivery": o.DeliveredTx, "payment": o.DepositTx})
}
