-- Public discovery hints only. A row never represents settlement.
CREATE TABLE IF NOT EXISTS base_transfer_hints (
 hash text PRIMARY KEY, owner text NOT NULL, target text NOT NULL,
 payload text NOT NULL, wei numeric(78,0) NOT NULL, height bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS base_hints_by_owner ON base_transfer_hints(owner,height DESC);
