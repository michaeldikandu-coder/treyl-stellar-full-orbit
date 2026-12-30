package main

import (
	"strings"
	"testing"
)

func TestReceipt(t *testing.T) {
	var x Tx
	x.Sender.Address = "0x" + strings.Repeat("a", 64)
	x.Digest = "test"
	x.Effects.Status = "SUCCESS"
	x.Effects.Timestamp = "2026-12-25T00:00:00Z"
	a := Change{Owner: x.Sender, Amount: "-20000000"}
	a.CoinType.Repr = usdc
	b := a
	b.Amount = "20000000"
	b.Owner.Address = "0x" + strings.Repeat("b", 64)
	for i, list := range [][]Change{{a, b}, {a}, {a, b, b}, {a, a}, {b}} {
		x.Effects.BalanceChanges.Nodes = list
		if _, ok := verify(x, "test"); ok != (i == 0) {
			t.Fatal(i)
		}
	}
}

func TestNativeActivity(t *testing.T) {
	var x Tx
	x.Digest = strings.Repeat("2", 44)
	x.Sender.Address = "0x" + strings.Repeat("a", 64)
	x.GasInput.GasSponsor = x.Sender
	x.Effects.Status = "SUCCESS"
	x.Effects.Timestamp = "2026-12-26T16:39:56Z"
	compute, storage, rebate := uint64(1000000), uint64(200000), uint64(100000)
	x.Effects.GasEffects.GasSummary = gasSummary{&compute, &storage, &rebate}
	a := Change{Owner: x.Sender, Amount: "-467350000"}
	a.CoinType.Repr = "0x2::sui::SUI"
	b := a
	b.Owner.Address = "0x" + strings.Repeat("b", 64)
	b.Amount = "466250000"
	x.Effects.BalanceChanges.Nodes = []Change{b, a}
	r, ok := verify(x, x.Digest)
	if !ok || r.Asset != "SUI" || r.Amount != b.Amount || r.Recipient != b.Owner.Address || r.Sender != x.Sender.Address {
		t.Fatal(r)
	}
	for _, mutate := range []func(*Tx){
		func(v *Tx) { v.Effects.Status = "FAILURE" },
		func(v *Tx) { v.Effects.BalanceChanges.PageInfo.HasNextPage = true },
		func(v *Tx) { v.GasInput.GasSponsor = b.Owner },
		func(v *Tx) { v.Effects.GasEffects.GasSummary.StorageCost = nil },
		func(v *Tx) { v.Effects.BalanceChanges.Nodes[0].Amount = "466250001" },
		func(v *Tx) { v.Effects.BalanceChanges.Nodes[1].CoinType.Repr = "0x3::sui::SUI" },
		func(v *Tx) { v.Effects.BalanceChanges.Nodes[0].Owner = x.Sender },
	} {
		v := x
		v.Effects.BalanceChanges.Nodes = []Change{b, a}
		mutate(&v)
		if _, ok := verify(v, x.Digest); ok {
			t.Fatal("accepted mismatched effects")
		}
	}
}
