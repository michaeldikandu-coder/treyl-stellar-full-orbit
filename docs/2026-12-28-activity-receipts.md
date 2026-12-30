# Activity and transaction receipts · 28 December 2026

Phase 1 review. No deployment or live payments.

Recent activity and the calendar combine Sui receipts, swaps, bank orders, cash outs and matching payment requests. Linked Sui hashes collapse into the service entry. Transfer totals still measure indexed Sui transfers. An outgoing swap is listed under Sent.

Bank history requires an existing bank session. The API joins provider lists to the customer's stored references and provider IDs, up to ten pages per kind. A matched paid receipt is display-only. The activity route never updates a ledger. The wallet delivery check still gates deposit success. Payments to app settlement require review. No account numbers, session credentials or bank names are stored in the display cache.

Bank sync runs after closing a sheet, on focus and on navigation with an active session. Pending rows refresh every 30 seconds while authorized. The browser stores display rows per wallet. This cache cannot authorize payments. Swap tracking begins locally on submission or when a pending swap is reopened. Old swaps without saved metadata are not backfilled. Request history uses locally saved bills with a matching Stellar recipient and signed webhook status. Request dates reflect checkout creation. A different device or cleared storage can lack those records. Unlinked, external transactions are outside this view.

## Evidence

- gofmt, go vet, make test and uncached Go tests with TREYL_TEST_DB on isolated PostgreSQL. 35 web tests and 51 Go tests. Mocked checks include provider pagination, customer isolation, mismatched funding, uncredited deposits, bill status and a matched ₦2,470.12 receipt.
- Playwright with mocked networks at 390 and 1440 pixels, reduced motion, keyboard focus and Escape. Inspected local captures under evidence/2026-12-28/coin-payout for activity, swap-pending and credit at both sizes. The credit screen uses the shared USDC result component with an Add money fixture. No live swap, real wallet approval, production bank history, physical iPhone or deployment was tested. The final secondary amount and compact withdrawal address edits were type checked only in the browser layer.

## Receipt layout revision · 28 December 2026

Removed View transaction links and simplified the status display. Ran make test (35 web checks and cached Go suite). Mocked Playwright checks passed at 390 and 1440 with reduced motion and keyboard dismissal. Inspected swap-pending, paid and cancelled captures at both widths in evidence/2026-12-28/coin-payout. The success and cancellation captures cover cash out. Swap completion and cancellation, normal-speed animation and physical devices were not exercised in this revision. No live transfer or deployment.
