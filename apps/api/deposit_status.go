package main

import (
	"context"
	"encoding/json"
	"regexp"
	"strconv"
	"time"
)

var orderIdentifier = regexp.MustCompile("^[a-zA-Z0-9_-]{1,100}$")
var settlementContract = regexp.MustCompile("^C[A-Z2-7]{55}$")

type collection struct {
	bankOrder
	DeliveredTx, SettleTo, AmountUsdc, FeeUsdc, DeliverUsdc string
}
type collectionChange struct {
	Type, From, To, Amount string
	Code                   string `json:"asset_code"`
	Issuer                 string `json:"asset_issuer"`
}
type collectionOperation struct {
	Hash                   string `json:"transaction_hash"`
	Success                bool   `json:"transaction_successful"`
	Source                 string `json:"source_account"`
	Type, From, To, Amount string
	Code                   string             `json:"asset_code"`
	Issuer                 string             `json:"asset_issuer"`
	Changes                []collectionChange `json:"asset_balance_changes"`
}

func (o bankOrder) targets(owner string) bool {
	s := o.Settle
	// Older replies omit to. Explicit null, empty and unknown values fail closed.
	var to string
	if s.To != nil && (json.Unmarshal(s.To, &to) != nil || to != "address") {
		return false
	}
	return wallet.MatchString(owner) && s.Chain == "sui" && s.Asset == "USDC" && s.Address == owner && (s.AsRequested == nil || *s.AsRequested)
}

func (o collection) verifiedWallet(ctx context.Context, owner string) bool {
	if !o.targets(owner) || o.Settle.AsRequested == nil || !digest.MatchString(o.DeliveredTx) {
		return false
	}
	gross, e1 := stellarUnits(o.AmountUsdc)
	fee, e2 := stellarUnits(o.FeeUsdc)
	net, e3 := stellarUnits(o.DeliverUsdc)
	if e1 != nil || e2 != nil || e3 != nil || gross <= fee || gross-fee != net || net%10 != 0 || fee%10 != 0 {
		return false
	}
	var result struct{ Data struct{ Transaction Tx } }
	payload := map[string]any{"query": query, "variables": map[string]string{"id": o.DeliveredTx}}
	if graphRead(ctx, payload, &result) != nil {
		return false
	}
	r, ok := verify(result.Data.Transaction, o.DeliveredTx)
	return ok && r.Asset == "USDC" && r.Recipient == owner && r.Amount == strconv.FormatInt(net/10, 10)
}

func (o collection) verifiedCredit(ctx context.Context) bool {
	if !ticket.MatchString(o.DeliveredTx) || o.Settle.Chain != "stellar" || o.Settle.Asset != "USDC" || o.Settle.Address != o.SettleTo || (!settlementContract.MatchString(o.SettleTo) && !validStellarAccount(o.SettleTo)) {
		return false
	}
	gross, e1 := stellarUnits(o.AmountUsdc)
	fee, e2 := stellarUnits(o.FeeUsdc)
	net, e3 := stellarUnits(o.DeliverUsdc)
	if e1 != nil || e2 != nil || e3 != nil || gross <= fee || gross-fee != net || net%10 != 0 || fee%10 != 0 {
		return false
	}
	var result struct {
		Embedded struct{ Records []collectionOperation } `json:"_embedded"`
	}
	if marketJSON(ctx, mainHorizon+"/transactions/"+o.DeliveredTx+"/operations?limit=2", nil, &result) != nil || len(result.Embedded.Records) != 1 {
		return false
	}
	op := result.Embedded.Records[0]
	if !op.Success || op.Hash != o.DeliveredTx || !validStellarAccount(op.Source) {
		return false
	}
	var change collectionChange
	switch op.Type {
	case "invoke_host_function":
		if len(op.Changes) != 1 || op.Changes[0].Type != "transfer" {
			return false
		}
		change = op.Changes[0]
	case "payment":
		change = collectionChange{From: op.From, To: op.To, Amount: op.Amount, Code: op.Code, Issuer: op.Issuer}
	default:
		return false
	}
	amount, err := stellarUnits(change.Amount)
	return err == nil && amount == net && change.From == op.Source && change.From != change.To && change.To == o.SettleTo && change.Code == "USDC" && change.Issuer == stellarIssuer
}

// Recover a missed webhook using only the provider ID and instructions saved
// for this authenticated order. A browser request can never assert a credit.
func (g gateway) reconcileDeposit(ctx context.Context, customer, ref, id, status string, details []byte) (string, error) {
	var saved instructions
	if !orderIdentifier.MatchString(id) || json.Unmarshal(details, &saved) != nil || !acctNo.MatchString(saved.AccountNumber) {
		return status, errRead
	}
	var result struct{ Order collection }
	if err := g.naira(ctx, "orders/"+id, "", nil, &result); err != nil {
		return status, err
	}
	order := result.Order
	expiry, err := time.Parse(time.RFC3339, order.ExpiresAt)
	original, e := time.Parse(time.RFC3339, saved.ExpiresAt)
	if err != nil || e != nil || !expiry.Equal(original) || order.ID != id || order.Metadata.Treyl != ref || order.CustomerRef != customer || int(order.AmountNgn) != saved.AmountNgn || order.PayTo.AccountNumber != saved.AccountNumber {
		return status, errRead
	}
	switch order.Status {
	case "delivered":
		if order.Settle.AsRequested != nil && !*order.Settle.AsRequested {
			order.Status = "settlement_review"
		} else if saved.Wallet != "" {
			if !order.verifiedWallet(ctx, saved.Wallet) {
				return status, errRead
			}
			order.Status = "wallet_delivered"
		} else if !order.verifiedCredit(ctx) {
			return status, errRead
		}
	case "received":
	case "processing":
		if status == "received" {
			return status, nil
		}
	case "awaiting_payment":
		if saved.Wallet != "" && !order.targets(saved.Wallet) {
			return status, errRead
		}
		return status, nil
	case "expired", "failed", "refunded", "refunding":
		if saved.Wallet != "" && (status == "pending" || status == "awaiting_payment") {
			return status, errRead
		}
		return status, nil
	default:
		return status, errRead
	}
	if status == order.Status {
		return status, nil
	}
	var current string
	err = g.db.QueryRow(ctx, `UPDATE treyl_bank SET status=CASE WHEN status=$4 THEN $5 ELSE status END,
 details=CASE WHEN status=$4 AND $5='wallet_delivered' THEN details || jsonb_build_object('Amount',$7::text,'Delivery',$8::text) ELSE details END
 WHERE ref=$1 AND customer=$2 AND provider_id=$3 AND kind='orders' AND details=$6::jsonb RETURNING status`, ref, customer, id, status, order.Status, details, order.DeliverUsdc, order.DeliveredTx).Scan(&current)
	if err != nil {
		return status, err
	}
	return current, nil
}
