package main

import (
	"strings"
	"time"
	"unicode/utf8"
)

// Testnet preflight only. A matching order is never evidence of settlement.
type testnetSwapIntent struct {
	From, To                                      swapCoin
	Refund, Recipient, Amount, Minimum, Reference string
}

func (c swapCoin) walletPrecision() int {
	if c.Chain == "sui" {
		return suiSwapDecimals[c.Asset]
	}
	switch c {
	case swapCoin{"stellar", "USDC"}, swapCoin{"base", "USDC"}:
		return 6
	case swapCoin{"stellar", "XLM"}:
		return 7
	case swapCoin{"base", "ETH"}:
		return 18
	}
	return 0
}

func (c swapCoin) validWallet(address string) bool {
	if c.Chain == "stellar" {
		return validStellarAccount(address)
	}
	return (conversion{Chain: c.Chain}).address(address)
}

func (c swapCoin) validTx(hash string) bool {
	switch c.Chain {
	case "sui":
		return swapDigest.MatchString(hash)
	case "stellar":
		return ticket.MatchString(hash)
	case "base":
		return uintWord.MatchString(hash)
	}
	return false
}

func (i testnetSwapIntent) matchesOrder(o providerSwap) bool {
	src, dst := i.From.walletPrecision(), i.To.walletPrecision()
	if src == 0 || dst == 0 || i.From == i.To || !swapID.MatchString(o.ID) || !ticket.MatchString(i.Reference) || o.CustomerRef != i.Reference ||
		i.From != (swapCoin{o.From.Chain, o.From.Asset}) || i.To != (swapCoin{o.To.Chain, o.To.Asset}) ||
		!i.From.validWallet(i.Refund) || !i.To.validWallet(i.Recipient) || o.RefundTo != i.Refund || o.To.Address != i.Recipient ||
		!i.From.validWallet(o.Deposit.Address) || strings.EqualFold(o.Deposit.Address, i.Refund) || o.ExpiresAt.IsZero() {
		return false
	}
	memo := o.Deposit.Memo
	if i.From.Chain == "stellar" {
		if strings.TrimSpace(memo) == "" || len(memo) > 28 || !utf8.ValidString(memo) || strings.ContainsAny(memo, "\x00\r\n") {
			return false
		}
	} else if memo != "" {
		return false
	}
	want, sent, deposit := swapValue(i.Amount, src), swapValue(o.From.Amount, src), swapValue(o.Deposit.Amount, src)
	floor, min, expected := swapValue(i.Minimum, dst), swapValue(o.To.MinAmount, dst), swapValue(o.To.ExpectedAmount, dst)
	if want == nil || sent == nil || deposit == nil || want.Sign() != 1 || want.Cmp(sent) != 0 || want.Cmp(deposit) != 0 ||
		floor == nil || min == nil || expected == nil || floor.Sign() != 1 || min.Cmp(floor) < 0 || expected.Cmp(min) < 0 {
		return false
	}
	return true
}

func (i testnetSwapIntent) ready(o providerSwap, now time.Time) bool {
	return i.matchesOrder(o) && o.Status == "awaiting_deposit" && o.DepositTx == "" && o.DeliveredTx == "" && o.ExpiresAt.After(now.Add(time.Minute))
}

// A provider report must still be checked against both networks' effects.
func (i testnetSwapIntent) matchesReport(prepared, reported providerSwap, payment string) bool {
	if !i.matchesOrder(prepared) || !i.matchesOrder(reported) || prepared.ID != reported.ID || prepared.Deposit != reported.Deposit ||
		prepared.To.MinAmount != reported.To.MinAmount || reported.Status != "completed" || reported.DepositTx != payment ||
		!i.From.validTx(payment) || !i.To.validTx(reported.DeliveredTx) {
		return false
	}
	got := swapValue(reported.To.Amount, i.To.walletPrecision())
	return got != nil && got.Cmp(swapValue(prepared.To.MinAmount, i.To.walletPrecision())) >= 0
}
