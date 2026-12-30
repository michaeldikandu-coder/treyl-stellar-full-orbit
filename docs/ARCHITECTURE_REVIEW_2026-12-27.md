# Treyl infrastructure review · 27 December 2026

Reviewed main at eedcf7e. The service boundaries are workable. Recovery after interruptions is the biggest concern before increasing payment volume.

## System map

- Vercel routes the Next.js app and Go API separately. Browser code uses passkeys and also talks directly to chain providers. An API health check misses those browser dependencies.
- Go coordinates PostgreSQL order state, Klyro bank operations, receipts, market data and activation checks. The local Compose volume and initialization scripts do not establish what is running in production.
- Stellar activation connects two independent transactions. Treyl verifies the Sui payment before manual payout. The separate automated worker is outside the two services in vercel.json. Its deployment is unverified.

## Fix in this order

1. **High · Interrupted activations can block new requests indefinitely.** packages/chain/activation.ts lines 137–159 reserves before broadcasting. Closing the browser between these steps can leave a digest that never appears on chain. apps/api/activation.go lines 30, 294–341 and 360–392 keep checking orders unique per owner and count them against available funds. Add durable reconciliation and an operator queue for ambiguous results. Require proof a payment can no longer execute before releasing its reservation. Never assume a timeout means failure. Test crashes before and after broadcast, delayed indexing and duplicate retries. Verify one payout per confirmed payment.
2. **High · Base reads and sends share a best-effort dependency.** apps/api/portfolio.go line 21 and packages/chain/withdraw.ts line 107 use mainnet.base.org. [Base documents its public RPC limits](https://docs.base.org/get-started/connect-to-base). Add independent production endpoints, bounded read retries and chain ID checks. On uncertain submission, reconcile by hash before retrying. Review Sui and Stellar provider redundancy too.
3. **High · A storage error can stop unrelated API routes.** apps/api/main.go lines 137–153 exits on mount failure before registering prices. apps/api/klyro.go line 78 and activation.go line 102 run schema SQL at startup. With no database URL, health still returns 200. Move migrations to a controlled release step. Separate liveness from readiness for required features and test a disconnected database. Keep payment operations closed when verification is unavailable.
4. **Medium · Manual alerts depend on an unverified scheduler.** apps/api/activation.go lines 105–110 disables local polling on Vercel. vercel.json declares no cron. Interactive checks can send alerts, but background delivery depends on external configuration. activation_alerts.go lines 71–99 processes at most one checking and one paid order per scan. Verify scheduling, email delivery and backlog age with the browser closed. Keep payout approval manual.
5. **Medium · Activity varies by device.** packages/ui/Withdraw.tsx lines 16–28 and 115–136 reads withdrawal references from local storage. A new browser can show an incomplete history. Rebuild from verified chain receipts with deduplication by network and transaction identifier. Track failed cache writes in apps/api/activity.go line 92.
6. **Medium · Quote refresh can stall concurrent readers.** apps/api/market.go lines 64–96 holds a per-asset lock across sequential network calls. Existing fallback and age checks help. Serve timestamped cached display data within its allowed age during a single background refresh. Measure provider errors and quote age before attributing intermittent outages to any provider.

## Evidence and release gates

- Production build passed. make test passed, including TypeScript, 19 Node tests and Go tests. Isolated PostgreSQL 14 run with TREYL_TEST_DB passed, raising Go statement coverage from 35.1% to 64.0%. CI lacks this database and skips integration cases. Add PostgreSQL 17 matching infra/compose.yaml, Move tests and mocked browser flows to .github/workflows/checks.yml.
- One public GET per route returned HTTP 200 on treyl-delta.vercel.app. Health took 2.06 s, SUI 1.68 s, ETH 1.15 s and XLM 0.94 s. These timings include the client network. This checks reachability only.
- Inspected existing Playwright Base receive captures at 390 and 1440 pixels in evidence/2026-12-27/base-receive. Both show the QR and copy action. No fresh browser, keyboard, reduced-motion or contract suite run in this review.
- Before scaling, verify deployed revision, database connection budget across instances, backup restoration, queue age, provider failure rates, alert delivery and sustained latency under staging load. Production telemetry and recovery settings were unavailable. No live transfers, deployment or configuration changes.
