package main

import (
	"math/big"
	"strings"
)

type gasSummary struct {
	ComputationCost, StorageCost, StorageRebate *uint64
}

// Direct, self-funded sends only. The recipient gets the full transfer.
// Gas (including any net storage rebate) changes only the sender's balance.
func nativeTransfer(t Tx) (string, string, bool) {
	changes := t.Effects.BalanceChanges.Nodes
	g := t.Effects.GasEffects.GasSummary
	if len(changes) != 2 || t.GasInput.GasSponsor != t.Sender || g.ComputationCost == nil || g.StorageCost == nil || g.StorageRebate == nil {
		return "", "", false
	}
	from, to := changes[0], changes[1]
	if to.Owner == t.Sender {
		from, to = to, from
	}
	if from.Owner != t.Sender || to.Owner == t.Sender || !wallet.MatchString(to.Owner.Address) || to.Owner.Address == "0x"+strings.Repeat("0", 64) {
		return "", "", false
	}
	for _, c := range changes {
		if c.CoinType.Repr != "0x2::sui::SUI" && c.CoinType.Repr != "0x"+strings.Repeat("0", 63)+"2::sui::SUI" {
			return "", "", false
		}
	}
	amount, ok := new(big.Int).SetString(to.Amount, 10)
	if !ok || !amount.IsUint64() || amount.Sign() == 0 || amount.String() != to.Amount {
		return "", "", false
	}
	expected := new(big.Int).Neg(amount)
	expected.Sub(expected, new(big.Int).SetUint64(*g.ComputationCost))
	expected.Sub(expected, new(big.Int).SetUint64(*g.StorageCost))
	expected.Add(expected, new(big.Int).SetUint64(*g.StorageRebate))
	return to.Amount, to.Owner.Address, expected.String() == from.Amount
}
