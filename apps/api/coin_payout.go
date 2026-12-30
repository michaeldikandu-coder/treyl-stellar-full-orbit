package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type payoutNetwork struct {
	Chain     string `json:"chain"`
	ChainName string `json:"chainName"`
	Asset     string `json:"asset"`
	Decimals  int    `json:"decimals"`
}
type payoutFrom struct {
	Chain    string `json:"chain"`
	Asset    string `json:"asset"`
	Amount   string `json:"amount"`
	RefundTo string `json:"refundTo,omitempty"`
}
type payoutQuote struct {
	Expected json.Number `json:"expectedNgn"`
	Minimum  json.Number `json:"minNgn"`
}

func (q payoutQuote) valid() bool {
	a, b := swapValue(q.Expected.String(), 2), swapValue(q.Minimum.String(), 2)
	return a != nil && b != nil && b.Sign() > 0 && a.Cmp(b) >= 0
}

var payoutID = regexp.MustCompile("^[a-zA-Z0-9_-]{1,160}$")
var coinAddress = regexp.MustCompile("^[A-Za-z0-9:_-]{8,180}$")
var coinSymbol = regexp.MustCompile("^[a-zA-Z0-9._+-]{1,32}$")

func (g gateway) payoutNetworks(ctx context.Context) ([]payoutNetwork, error) {
	var data struct{ Items []payoutNetwork }
	if err := g.naira(ctx, "payouts/networks", "", nil, &data); err != nil {
		return nil, err
	}
	out := make([]payoutNetwork, 0, len(data.Items))
	for _, v := range data.Items {
		if strings.EqualFold(v.Chain, "injective") || strings.EqualFold(v.Asset, "INJ") {
			continue
		}
		if !coinSymbol.MatchString(v.Chain) || !coinSymbol.MatchString(v.Asset) || v.ChainName == "" || v.Decimals < 0 || v.Decimals > 30 {
			return nil, errors.New("invalid payout network")
		}
		out = append(out, v)
	}
	return out, nil
}

func payoutAddress(chain, address string) bool {
	switch chain {
	case "base", "sui":
		return (conversion{Chain: chain}).address(address)
	case "stellar":
		return validStellarAccount(address)
	default:
		return coinAddress.MatchString(address)
	}
}

func (f payoutFrom) direct() bool { return f.Chain == "stellar" && f.Asset == "USDC" }

func (f payoutFrom) validate(nets []payoutNetwork) error {
	for _, n := range nets {
		if n.Chain == f.Chain && n.Asset == f.Asset {
			v := swapValue(f.Amount, n.Decimals)
			if v == nil || v.Sign() <= 0 || (!f.direct() && !payoutAddress(f.Chain, f.RefundTo)) || (f.direct() && f.RefundTo != "") {
				return errors.New("invalid coin or refund address")
			}
			return nil
		}
	}
	return errors.New("unsupported coin")
}

func payoutFailure(w http.ResponseWriter, err error) {
	var e bankFailure
	if errors.As(err, &e) && (e.Code == "unsupported_asset" || e.Code == "below_minimum" || e.Code == "payout_limit") && e.Message != "" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(400)
		json.NewEncoder(w).Encode(map[string]string{"code": e.Code, "error": e.Message})
		return
	}
	w.WriteHeader(orderFailureStatus(err))
}

func (g gateway) coinQuote(ctx context.Context, from payoutFrom) (payoutQuote, error) {
	var response struct{ Quote payoutQuote }
	err := g.naira(ctx, "payouts/quote", "", map[string]any{"from": from}, &response)
	if err == nil && !response.Quote.valid() {
		err = errors.New("invalid payout quote")
	}
	return response.Quote, err
}

func (b bankResult) coinInstructions(f payoutFrom, customer, ref string) (string, instructions, error) {
	d, p := b.Deposit, b.Payout
	if d.Chain == "" && f.direct() {
		d.Chain = "stellar"
	}
	got, want := swapValue(d.Amount, 30), swapValue(f.Amount, 30)
	match := got != nil && want != nil && got.Sign() > 0 && got.Cmp(want) == 0
	fee := ""
	if f.direct() {
		// Stellar payout totals may be rounded down. Require the provider's net
		// and fee to add up exactly, and never exceed the user's USDC budget.
		total, e1 := stellarUnits(d.Amount)
		budget, e2 := stellarUnits(f.Amount)
		if e1 != nil || e2 != nil || total <= 0 || total > budget || total%10 != 0 || budget%10 != 0 {
			return "", instructions{}, errors.New("invalid payout budget")
		}
		fee = d.KlyroFeeUsdc
		if fee == "" {
			fee = p.KlyroFeeUsdc.String()
		}
		if fee != "" {
			charge, e := stellarUnits(fee)
			if e != nil || charge < 0 || charge >= total || charge%10 != 0 {
				return "", instructions{}, errors.New("invalid payout fee")
			}
			if p.KlyroFeeUsdc != "" {
				stated, e := stellarUnits(p.KlyroFeeUsdc.String())
				if e != nil || stated != charge {
					return "", instructions{}, errors.New("fee mismatch")
				}
			}
			if p.AmountUsdc != "" {
				net, e := stellarUnits(p.AmountUsdc.String())
				if e != nil || net != total-charge {
					return "", instructions{}, errors.New("payout total mismatch")
				}
				match = budget-total < 100000
			}
		}
	}
	expiry, err := time.Parse(time.RFC3339, d.ExpiresAt)
	if f.direct() {
		id, e := strconv.ParseUint(d.Memo, 10, 64)
		if e != nil || strconv.FormatUint(id, 10) != d.Memo {
			return "", instructions{}, errors.New("invalid Stellar ID memo")
		}
	}
	if !payoutID.MatchString(p.ID) || (p.Status != "" && p.Status != "awaiting_deposit") ||
		(p.CustomerRef != "" && p.CustomerRef != customer) || (p.Metadata.Treyl != "" && p.Metadata.Treyl != ref) ||
		d.Chain != f.Chain || d.Asset != f.Asset || !match ||
		!payoutAddress(d.Chain, d.Address) || strings.EqualFold(f.RefundTo, d.Address) ||
		err != nil || !expiry.After(time.Now()) || len(d.Memo) > 256 {
		return "", instructions{}, errors.New("unverified coin deposit")
	}
	walletFunding := (d.Chain == "sui" && (d.Asset == "SUI" || d.Asset == "USDC") || d.Chain == "base" && (d.Asset == "ETH" || d.Asset == "USDC") || d.Chain == "stellar" && d.Asset == "XLM") && d.Memo == "" || f.direct()
	return p.ID, instructions{WalletFunding: walletFunding, ExpectedNgn: p.AmountNgn.String(), Fee: fee, Chain: d.Chain, Asset: d.Asset, Amount: d.Amount, Address: d.Address, Memo: d.Memo, ExpiresAt: d.ExpiresAt, RefundTo: f.RefundTo}, nil
}

// Serialize cancellation against signed events. A rejected or ambiguous request never clears the order.
func (g gateway) cancelCoin(w http.ResponseWriter, r *http.Request, customer, ref string) {
	ctx := r.Context()
	tx, err := g.db.Begin(ctx)
	if err != nil {
		w.WriteHeader(503)
		return
	}
	defer tx.Rollback(ctx)
	var id string
	if !ticket.MatchString(ref) || tx.QueryRow(ctx, `SELECT provider_id FROM treyl_bank WHERE ref=$1 AND customer=$2 AND kind='payouts' AND details ? 'Chain' AND NOT (details ? 'FundingHash') AND status IN ('pending','awaiting_deposit') FOR UPDATE`, ref, customer).Scan(&id) != nil || !payoutID.MatchString(id) {
		w.WriteHeader(409)
		return
	}
	var response json.RawMessage
	if err = g.naira(ctx, "payouts/"+id+"/cancel", "", struct{}{}, &response); err != nil {
		payoutFailure(w, err)
		return
	}
	if _, err = tx.Exec(ctx, "UPDATE treyl_bank SET status='cancelled' WHERE ref=$1", ref); err != nil || tx.Commit(ctx) != nil {
		w.WriteHeader(503)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(true)
}

func sameNaira(n json.Number, want int) bool {
	var v providerNaira
	return v.UnmarshalJSON([]byte(n)) == nil && int(v) == want
}

// An interrupted create may have no local provider ID. Never infer expiry from
// a timeout or a missing history entry. Only release an explicitly unpaid match.
func (g gateway) expiredUnfunded(ctx context.Context, customer, ref string) bool {
	var history struct {
		Items []struct {
			ID, CustomerRef, Status, Deadline string
			Metadata                          struct{ Treyl string }
			DepositTx, PaidNgn, Refund        json.RawMessage
		}
	}
	if !ticket.MatchString(customer) || !ticket.MatchString(ref) || g.naira(ctx, "payouts?customerRef="+customer, "", nil, &history) != nil {
		return false
	}
	found := false
	for _, p := range history.Items {
		if p.Metadata.Treyl != ref {
			continue
		}
		deadline, err := time.Parse(time.RFC3339, p.Deadline)
		if found || p.CustomerRef != customer || !payoutID.MatchString(p.ID) || p.Status != "expired" || err != nil || !deadline.Before(time.Now()) || string(p.DepositTx) != "null" || string(p.PaidNgn) != "null" || string(p.Refund) != "null" {
			return false
		}
		found = true
	}
	return found
}

var baseFundingHash = regexp.MustCompile("^0x[0-9a-f]{64}$")

func validFundingClaim(d instructions, from, hash string) bool {
	if d.Chain == "" {
		return ticket.MatchString(hash) && validStellarAccount(from) && validPayout(d)
	}
	if !d.WalletFunding || !payoutAddress(d.Chain, from) || !payoutAddress(d.Chain, d.Address) || strings.EqualFold(from, d.Address) {
		return false
	}
	if d.Chain == "stellar" && d.Asset == "USDC" {
		return ticket.MatchString(hash) && memoID.MatchString(d.Memo)
	}
	if d.Memo != "" || !strings.EqualFold(d.RefundTo, from) {
		return false
	}
	switch d.Chain {
	case "base":
		return (d.Asset == "USDC" || d.Asset == "ETH") && baseFundingHash.MatchString(hash)
	case "sui":
		return (d.Asset == "USDC" || d.Asset == "SUI") && digest.MatchString(hash)
	case "stellar":
		return d.Asset == "XLM" && ticket.MatchString(hash)
	}
	return false
}

// Read-only bank receipt fallback. Ledger updates remain exclusive to signed events.
func (g gateway) confirmedBankPayment(ctx context.Context, id, customer, ref, hash string) string {
	if !payoutID.MatchString(id) || hash == "" {
		return ""
	}
	var response struct {
		Payout struct {
			ID, CustomerRef, Status, DepositTx string
			Metadata                           struct{ Treyl string }
			PaidNgn                            json.Number
			Refund                             json.RawMessage
		}
	}
	limit, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	if g.naira(limit, "payouts/"+id, "", nil, &response) != nil {
		return ""
	}
	p := response.Payout
	if p.ID != id || p.CustomerRef != customer || p.Metadata.Treyl != ref || p.Status != "success" || p.DepositTx != hash || string(p.Refund) != "null" {
		return ""
	}
	paid := swapValue(p.PaidNgn.String(), 2)
	if paid == nil || paid.Sign() <= 0 {
		return ""
	}
	return p.PaidNgn.String()
}
