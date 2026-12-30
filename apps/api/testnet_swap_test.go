package main

import (
	"strings"
	"testing"
	"time"
)

func TestTestnetWalletSwaps(t *testing.T) {
	coins := []swapCoin{{"stellar", "USDC"}, {"stellar", "XLM"}, {"base", "USDC"}, {"base", "ETH"}}
	for asset := range suiSwapDecimals {
		coins = append(coins, swapCoin{"sui", asset})
	}
	addr := func(c swapCoin, digit string) string {
		if c.Chain == "stellar" {
			if digit == "1" {
				return fixtureTreasury
			}
			return fixtureDestination
		}
		size := 64
		if c.Chain == "base" {
			size = 40
		}
		return "0x" + strings.Repeat(digit, size)
	}
	hash := func(c swapCoin) string {
		if c.Chain == "stellar" {
			return strings.Repeat("a", 64)
		}
		if c.Chain == "sui" {
			return strings.Repeat("A", 44)
		}
		return "0x" + strings.Repeat("b", 64)
	}
	for _, from := range coins {
		for _, to := range coins {
			if from == to {
				continue
			}
			i := testnetSwapIntent{From: from, To: to, Refund: addr(from, "1"), Recipient: addr(to, "1"), Amount: "0.465888", Minimum: "0.241355", Reference: bankID()}
			o := swapFixture(i.Refund, i.Reference)
			o.From.Chain, o.From.Asset = from.Chain, from.Asset
			o.To.Chain, o.To.Asset, o.To.Address = to.Chain, to.Asset, i.Recipient
			o.Deposit.Address = addr(from, "2")
			if from.Chain == "stellar" {
				o.Deposit.Memo = "000134"
			}
			now := time.Now()
			if !i.ready(o, now) || i.ready(o, o.ExpiresAt) {
				t.Fatal("invalid readiness", from, to)
			}
			for _, mutate := range []func(*providerSwap){
				func(x *providerSwap) { x.Deposit.Amount = "0.465889" },
				func(x *providerSwap) { x.To.MinAmount = "0.241354" },
				func(x *providerSwap) { x.RefundTo = x.Deposit.Address },
				func(x *providerSwap) { x.To.Address = addr(to, "2") },
				func(x *providerSwap) {
					if x.Deposit.Memo == "" {
						x.Deposit.Memo = "unexpected"
					} else {
						x.Deposit.Memo = ""
					}
				},
			} {
				bad := o
				mutate(&bad)
				if i.ready(bad, now) {
					t.Fatal("unsafe deposit", from, to)
				}
			}
			r := o
			r.Status = "completed"
			r.DepositTx = hash(from)
			r.DeliveredTx = hash(to)
			r.To.Amount = i.Minimum
			if !i.matchesReport(o, r, hash(from)) || i.matchesReport(o, r, "wrong") {
				t.Fatal("transaction mismatch", from, to)
			}
			r.To.Amount = "0.241354"
			if i.matchesReport(o, r, hash(from)) {
				t.Fatal("short delivery", from, to)
			}
		}
	}
}
