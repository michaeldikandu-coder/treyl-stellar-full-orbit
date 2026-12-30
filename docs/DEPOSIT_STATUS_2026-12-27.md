# Deposit status review, 27 December 2026

Phase 1 covers orders with saved bank instructions. Previously a status lookup could keep returning the saved pending state after provider delivery. The original webhook failure remains unexplained.

While Add money is open, the browser requests a provider check on load, roughly once a minute and on demand. Local checks run every ten seconds between requests. Reporting payment hides the instructions on this browser. It cannot mark a transfer complete.

The fallback matches the stored order, customer, reference, account, expiry and naira amount. Delivery requires matching gross less fee and a successful Stellar USDC transfer to the provider's settlement destination. Unsupported batches or missing evidence require further review. This flow settles to Treyl. It does not credit a personal wallet.

One approved live status correction was independently read back after provider and ledger verification. No funds moved. Code changes remain local.

## Verification

- make test passed with 27 TypeScript tests and the Go suite.
- Isolated PostgreSQL suite passed with mocked provider and ledger responses, including wrong customer, amount and destination, successful recovery and repeat lookup.
- Inspected Playwright captures in evidence/2026-12-27/deposit-reconcile at 390 and 1440 pixels with reduced motion and keyboard activation. The waiting and delivered states hide account details and references. Background wallet calls were blocked.
- No live payment, deployment or production webhook replay was tested.
