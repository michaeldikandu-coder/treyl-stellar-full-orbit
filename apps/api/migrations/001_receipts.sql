-- Optional worker cache. No balances or authority over settlement.
CREATE TABLE IF NOT EXISTS verified_transfers (
 digest text PRIMARY KEY, sender text NOT NULL, recipient text NOT NULL,
 micro_usdc numeric(20,0) NOT NULL CHECK (micro_usdc > 0), checkpoint_time timestamptz NOT NULL
);
