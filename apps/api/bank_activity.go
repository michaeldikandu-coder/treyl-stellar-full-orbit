package main

import (
	"context"
	"encoding/json"
	"net/url"
	"strconv"
	"time"
)

type bankActivity struct {
	ID, Kind, Timestamp, State, Asset, Value, Hash string
	Output                                         string `json:"output,omitempty"`
}
type activityOrder struct {
	Settle                                        struct{ AsRequested *bool }
	ID, CustomerRef, Status, DepositTx, CreatedAt string
	Metadata                                      struct{ Treyl string }
	PaidNgn                                       json.Number
	Refund                                        json.RawMessage
}
type savedActivity struct {
	Ref, Kind, Status string
	Data              struct {
		instructions
		Delivery string
	}
}

// Only return display fields. Never forward the provider's bank or identity fields.
func (s savedActivity) display(p activityOrder, customer string) (bankActivity, bool) {
	d := s.Data
	a := bankActivity{ID: s.Ref, Kind: s.Kind, Timestamp: p.CreatedAt, State: "Pending", Asset: d.Asset}
	if _, err := time.Parse(time.RFC3339, p.CreatedAt); err != nil || p.CustomerRef != customer || p.Metadata.Treyl != s.Ref {
		return a, false
	}
	if a.Asset == "" {
		a.Asset = "USDC"
	}
	if s.Kind == "orders" {
		switch s.Status {
		case "wallet_delivered":
			a.State = "Received"
			a.Hash = d.Delivery
		case "delivered", "settlement_review":
			a.State = "Needs review"
		case "received", "processing":
		default:
			if p.Status != "received" && p.Status != "processing" && p.Status != "delivered" {
				return a, false
			}
		}
		if a.State == "Pending" && p.Status == "delivered" && (d.Wallet == "" || (p.Settle.AsRequested != nil && !*p.Settle.AsRequested)) {
			a.State = "Needs review"
		}
		if a.State == "Received" && d.Amount != "" {
			a.Output = d.Amount + " USDC"
		}
		if d.AmountNgn <= 0 {
			return a, false
		}
		a.Value = strconv.Itoa(d.AmountNgn)
		return a, true
	}
	a.Hash = d.FundingHash
	if d.Amount != "" {
		a.Output = d.Amount + " " + a.Asset
	}
	if s.Status == "success" {
		a.Value = d.PaidNgn
	} else if p.Status == "success" && a.Hash != "" && p.DepositTx == a.Hash && string(p.Refund) == "null" && s.Status != "failed" && s.Status != "refunded" && !d.RefundReview {
		a.Value = p.PaidNgn.String()
	}
	if n := swapValue(a.Value, 2); n != nil && n.Sign() > 0 {
		a.State = "Paid"
		return a, true
	}
	a.Value = ""
	if a.Hash == "" && p.DepositTx == "" && s.Status != "success" {
		return a, false
	}
	if p.Status == "success" || s.Status == "success" || d.RefundReview || s.Status == "failed" || s.Status == "refunded" || p.Status == "failed" || p.Status == "refunded" || p.Status == "expired" || p.Status == "cancelled" {
		a.State = "Needs review"
	}
	return a, true
}

func (g gateway) bankHistory(ctx context.Context, customer string) ([]bankActivity, error) {
	rows, err := g.db.Query(ctx, "select ref,kind,status,provider_id,details from treyl_bank where customer=$1 and kind in ('orders','payouts') and provider_id is not null and details is not null", customer)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	saved := map[string]map[string]savedActivity{}
	for rows.Next() {
		var s savedActivity
		var id string
		var raw []byte
		if err := rows.Scan(&s.Ref, &s.Kind, &s.Status, &id, &raw); err != nil {
			return nil, err
		}
		if json.Unmarshal(raw, &s.Data) != nil {
			continue
		}
		if saved[s.Kind] == nil {
			saved[s.Kind] = map[string]savedActivity{}
		}
		saved[s.Kind][id] = s
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	result := []bankActivity{}
	for kind, records := range saved {
		list, err := g.activityList(ctx, customer, kind, records)
		if err != nil {
			return nil, err
		}
		result = append(result, list...)
	}
	return result, nil
}
func (g gateway) activityList(ctx context.Context, customer, kind string, records map[string]savedActivity) ([]bankActivity, error) {
	var result []bankActivity
	q := url.Values{"customerRef": {customer}}
	for page := 0; page < 10 && len(records) > 0; page++ {
		var history struct {
			Items  []activityOrder
			Before string
		}
		if err := g.naira(ctx, kind+"?"+q.Encode(), "", nil, &history); err != nil {
			return nil, err
		}
		for _, p := range history.Items {
			if s, ok := records[p.ID]; ok {
				if a, ok := s.display(p, customer); ok {
					result = append(result, a)
					delete(records, p.ID)
				}
			}
		}
		if history.Before == "" || history.Before == q.Get("before") {
			break
		}
		q.Set("before", history.Before)
	}
	return result, nil
}
