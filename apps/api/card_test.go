package main

import (
	"strings"
	"testing"
)

func TestCardReceipt(t *testing.T) {
	addr := func(v string) string { return "0x" + strings.Repeat(v, 64) }
	var o cardObject
	c := &o.AsMoveObject.Contents
	c.Type.Repr = addr("a") + "::card::Receipt"
	c.JSON = cardProof{addr("b"), addr("c"), addr("d"), addr("e"), addr("f"), "15000000", "1000"}
	tx := &o.PreviousTransaction
	tx.Digest = strings.Repeat("a", 44)
	tx.Sender.Address = c.JSON.Payer
	tx.Effects.Status = "SUCCESS"
	credit := Change{Owner: Address{c.JSON.Merchant}, Amount: c.JSON.Amount}
	credit.CoinType.Repr = nativeUSDC
	tx.Effects.BalanceChanges.Nodes = []Change{credit}
	if !o.valid(addr("a"), addr("b")) || o.valid(addr("1"), addr("b")) || o.valid(addr("a"), addr("2")) {
		t.Fatal("package or receipt mismatch")
	}
	c.JSON.Amount = "15000001"
	if o.valid(addr("a"), addr("b")) {
		t.Fatal("wrong amount")
	}
	c.JSON.Amount = credit.Amount
	tx.Effects.BalanceChanges.Nodes[0].CoinType.Repr = "0xa1ec7fc00a6f40db9693ad1415d0c193ad3906494428cf252621037bd7117e29::usdc::USDC"
	if o.valid(addr("a"), addr("b")) {
		t.Fatal("wrong network coin")
	}
}
