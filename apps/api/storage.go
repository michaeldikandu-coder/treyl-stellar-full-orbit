package main

import (
	"context"
	_ "embed"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"time"
)

//go:embed migrations/001_receipts.sql
var receiptSchema string

//go:embed migrations/002_base_history.sql
var historySchema string

func migrate(ctx context.Context, db *pgxpool.Pool) error {
	if db == nil {
		return errRead
	}
	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, "SELECT pg_advisory_xact_lock(81293025)"); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, receiptSchema+historySchema+schema+bankSchema+identitySchema+activationSchema+
		`CREATE UNIQUE INDEX IF NOT EXISTS activation_owner_inflight ON stellar_activations(owner) WHERE state IN ('held','checking','paid');
 CREATE INDEX IF NOT EXISTS activation_scan ON stellar_activations(state,checked_at,created);`); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func readiness(db *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		var ok bool
		if db == nil || db.QueryRow(ctx, `SELECT bool_and(to_regclass(name) IS NOT NULL) FROM unnest(ARRAY['verified_transfers','base_transfer_hints','klyro_shares','klyro_deliveries','treyl_moves','treyl_bank','bank_wallets','bank_sessions','bank_challenges','activation_access','stellar_activations','activation_alerts','activation_worker','activation_automation','activation_owner_inflight']) AS t(name)`).Scan(&ok) != nil || !ok {
			http.Error(w, "Storage unavailable", 503)
			return
		}
		w.WriteHeader(200)
	}
}
