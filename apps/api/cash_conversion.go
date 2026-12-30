package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"
)

// A conversion always returns USDC to the user's own Stellar account.
// Bank payout instructions (which require an exact ID memo) are never swap destinations.
type conversion struct {
	Chain, Asset, Amount, Source, Stellar, Nonce, ID, Hash, Deposit, Minimum string
}

func (c conversion) precision() int {
	switch c.Chain + ":" + c.Asset {
	case "base:ETH":
		return 18
	case "sui:SUI":
		return 9
	case "sui:USDC", "base:USDC":
		return 6
	}
	return -1
}
func (c conversion) address(s string) bool {
	if c.Chain == "sui" {
		return swapDestination.MatchString(s) && s != "0x"+strings.Repeat("0", 64)
	}
	return c.Chain == "base" && evmOwner.MatchString(s) && s != "0x"+strings.Repeat("0", 40)
}
func (c conversion) matches(o providerSwap, ref string) bool {
	precision := c.precision()
	sent, deposit, want := swapValue(o.From.Amount, precision), swapValue(o.Deposit.Amount, precision), swapValue(c.Amount, precision)
	min, expected := swapValue(o.To.MinAmount, 7), swapValue(o.To.ExpectedAmount, 7)
	if precision < 0 || !swapID.MatchString(o.ID) || (c.ID != "" && o.ID != c.ID) || o.CustomerRef != ref ||
		!strings.EqualFold(o.RefundTo, c.Source) || o.From.Chain != c.Chain || o.From.Asset != c.Asset ||
		o.To.Chain != "stellar" || o.To.Asset != "USDC" || o.To.Address != c.Stellar || !validStellarAccount(c.Stellar) ||
		!c.address(o.Deposit.Address) || strings.EqualFold(o.Deposit.Address, c.Source) || o.Deposit.Memo != "" ||
		sent == nil || deposit == nil || want == nil || want.Sign() != 1 || sent.Cmp(want) != 0 || deposit.Cmp(want) != 0 ||
		min == nil || expected == nil || min.Sign() != 1 || expected.Cmp(min) < 0 || o.ExpiresAt.IsZero() {
		return false
	}
	switch o.Status {
	case "awaiting_deposit":
		return o.DepositTx == ""
	case "processing", "expired", "failed", "cancelled", "refunded", "incomplete":
		return true
	case "completed":
		got := swapValue(o.To.Amount, 7)
		return got != nil && got.Cmp(min) >= 0 && ticket.MatchString(o.DeliveredTx) && o.DepositTx != ""
	}
	return false
}

func (g gateway) conversionOrder(w http.ResponseWriter, r *http.Request, customer, session string, c conversion) {
	ctx := r.Context()
	value := swapValue(c.Amount, c.precision())
	if !ticket.MatchString(c.Nonce) || !validStellarAccount(c.Stellar) || !c.address(c.Source) || value == nil || value.Sign() != 1 || c.precision() < 0 || (c.ID != "" && !swapID.MatchString(c.ID)) {
		w.WriteHeader(400)
		return
	}
	if c.Chain == "sui" {
		digest := sha256.Sum256([]byte(session))
		var owner string
		if g.db.QueryRow(ctx, "SELECT wallet FROM bank_sessions WHERE digest=$1 AND customer=$2 AND expires>now()", digest[:], customer).Scan(&owner) != nil || owner != c.Source {
			w.WriteHeader(403)
			return
		}
	}
	intent := c
	intent.ID = ""
	intent.Hash = ""
	intent.Deposit = ""
	intent.Minimum = ""
	raw, _ := json.Marshal(intent)
	ref := fmt.Sprintf("%x", sha256.Sum256([]byte("cash-convert:"+customer+":"+string(raw))))
	var result struct{ Swap providerSwap }
	if c.ID == "" {
		if c.Hash != "" {
			w.WriteHeader(400)
			return
		}
		body := map[string]any{"from": swapCoin{c.Chain, c.Asset}, "to": map[string]string{"chain": "stellar", "asset": "USDC", "address": c.Stellar}, "amount": c.Amount, "refundTo": c.Source, "customerRef": ref, "idempotencyKey": ref, "slippageBps": 100}
		if g.connect(ctx, "swaps", ref, body, &result) != nil {
			w.WriteHeader(502)
			return
		}
	} else if g.connect(ctx, "swaps/"+c.ID, "", nil, &result) != nil {
		w.WriteHeader(502)
		return
	}
	o := result.Swap
	if !c.matches(o, ref) {
		w.WriteHeader(502)
		return
	}
	if (c.ID == "" || c.Hash != "") && (o.Status != "awaiting_deposit" || time.Until(o.ExpiresAt) < 30*time.Second) {
		w.WriteHeader(409)
		return
	}
	if c.Hash != "" {
		if o.Deposit.Address != c.Deposit || o.To.MinAmount != c.Minimum ||
			(c.Chain == "base" && !uintWord.MatchString(c.Hash)) || (c.Chain == "sui" && !swapDigest.MatchString(c.Hash)) {
			w.WriteHeader(409)
			return
		}
		// This is a single-use submission marker, never proof of settlement.
		tag, err := g.db.Exec(ctx, `INSERT INTO treyl_bank(ref,customer,kind,fingerprint,provider_id) VALUES($1,$2,'conversion',$3,$4) ON CONFLICT DO NOTHING`, ref, customer, c.Hash, o.ID)
		if err != nil {
			w.WriteHeader(503)
			return
		}
		if tag.RowsAffected() != 1 {
			w.WriteHeader(409)
			return
		}
	}
	json.NewEncoder(w).Encode(map[string]any{"id": o.ID, "status": o.Status, "deposit": o.Deposit.Address, "expires": o.ExpiresAt, "expected": o.To.ExpectedAmount, "minimum": o.To.MinAmount, "received": o.To.Amount, "delivery": o.DeliveredTx, "payment": o.DepositTx})
}
