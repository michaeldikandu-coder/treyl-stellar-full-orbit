# Coin-funded naira payouts · 28 December 2026

Phase 1 uses the [Klyro Connect reference](https://klyro.usestakesync.xyz/llms.txt) dated 28 December. Klyro has no sandbox. Use mocks for all payment tests. The existing Go gateway owns credentials and signs no wallet transactions.

## Cash out

The Treyl client sends JSON to the existing same-origin bank API. Paths in the second column are relative to Klyro’s `/v1/connect/naira`.

| Treyl action | Klyro request | Purpose |
| --- | --- | --- |
| payout-networks | GET /payouts/networks | List current coins, networks and precision. Injective is excluded. Convert INJ to USDC separately first. |
| payout-quote | POST /payouts/quote | Send the source coin and show expectedNgn and minNgn after fees. The rate can move until conversion finishes. |
| holder | POST /verify-bank | Verify the recipient under a wallet session. |
| payouts | POST /payouts | Bind the bank details and source to the customer and stable request key. Reuse that key after an uncertain outcome. |
| cancel-payout | POST /payouts/{id}/cancel | Cancel only an owned, unfunded coin request after explicit confirmation. |
| status | Local database | Read signed event progress. A browser report never proves receipt. |

For new requests the source is `from` with chain, asset, decimal amount and the payer’s same-network refundTo. Stellar USDC omits refundTo. Sui uses the authenticated wallet. Base and Stellar use passkey-derived accounts. A chain without a Treyl wallet requires a payer-supplied refund address and explicit ownership confirmation. Treyl cannot independently prove ownership of external addresses. The provider validates chain-specific formats beyond Treyl’s checks.

The deposit screen shows the exact asset, network, amount, destination, any required memo and deadline. The payer initiates the transfer separately. A reported send hides funding instructions. Closing an unpaid request offers cancellation or continued tracking. A lost response leaves the original reference in browser storage. Reopen Cash out with the same wallet before attempting recovery.

Fixed-naira callers still send only amountNgn and retain Stellar USDC ID memo validation. Previously started conversions retain their recovery flow. The collection rate is unused for new coin quotes. Human-readable errors pass through for unsupported_asset, below_minimum and payout_limit.

## Settlement and refunds

The signed webhook checks the raw body, timestamp, event name, provider ID and customer reference when present. Delivery deduplication and payout row locking protect against replay. Converting means the deposit arrived. Only naira.payout.success records the final positive paidNgn. Never treat an estimate, deposit, transfer hash or user action as payment success.

A failed swap can return the original coin directly to the payer. After conversion a failed bank payment can return USDC to Treyl. The failure and refund events mark the original customer’s record for reconciliation. Review the following queue before closing any case.

```sql
SELECT ref, customer, provider_id, status
FROM treyl_bank
WHERE kind = 'payouts' AND details->>'refundReview' = 'true';
```

Check the provider payout and the actual settlement transfer, including asset, amount, destination and transaction ID. Exclude direct refunds and prior reimbursements. For a confirmed settlement refund, return the verified USDC to the identified customer through an authorized reimbursement process, recording the payout ID and return receipt exactly once. Never send USDC blindly to the original coin refund address. Refund review is manual. No automated reimbursement or customer balance credit runs here.

## Evidence and gaps

- `make test` covers strict TypeScript, 34 Node checks and Go tests. The mocked payout tests include network filtering, precision, provider errors and invalid deposits.
- With TREYL_TEST_DB pointing to disposable PostgreSQL, TestCoinPayoutLocal and TestBankLocal exercise authenticated requests, replay, cancellation, signed converting and success events, refund review and the legacy amountNgn route.
- `node tests/coin-payout-browser.ts` uses a local app, virtual passkey, reduced motion and intercepted network requests. Mobile and desktop captures live in evidence/2026-12-28/coin-payout. The mobile fixture quotes ₦2,900 with ₦2,860 minimum and finishes with ₦2,888.50.
- No live provider orders, transfers, refund disbursements, bank settlement, production webhook delivery, physical devices or deployment were tested. The broader browser suite was not run.

## Single cash-out form · 2026-12-28

Cash out omits the Previous transfer shortcut and leaves saved conversion records untouched. The USDC shortcuts, Use all, after-fee quote, bank tiles and account number share one scrollable sheet. One Cash out action verifies the recipient and creates the payout using the same bank session. Funding still requires the exact deposit shown next.

Make test passed. Mocked Playwright with a stored conversion marker passed on 390 and 1440 widths with reduced motion and keyboard input. Inspected both quote captures under evidence/2026-12-28/coin-payout. The fixture used 2 USDC and six banks. No real transaction or production status lookup. The original transfer remains unverified.

2026-12-28 — Removed the previous transfer shortcut. make test passed. Mocked Playwright checks with a saved conversion passed at 390 and 1440 px. Inspected both quote captures in evidence/2026-12-28/coin-payout. No live payouts.

2026-12-28 — Combined recipient lookup and payout creation. make test passed. Mocked Chromium at 390 and 1440 px confirmed one request per action. Inspected mobile and desktop captures. Funding remains manual and no live payments were tested.

2026-12-28 — Cash out results and recovery. Confirmed payments show paidNgn and confirmed cancellations hide instructions. Unfinished coin requests reuse their reference and require matching inputs. make test passed. Inspected paid and cancelled captures under evidence/2026-12-28/coin-payout at 390 and 1440 px. Mocked recovery passed on both widths after retrying a desktop startup timeout. Manual funding remains. No live payout or cancellation.

2026-12-28 — Removed repeated recovery prompts and shortened Cash out copy. make test and mocked Playwright passed. Inspected resume-390 and resume-1440 in evidence/2026-12-28/coin-payout. No live payments tested.

2026-12-28 — Replaced inline Cash out failures with one in-sheet result. Status lookup failures remain unconfirmed. make test passed. Inspected mocked failure and failed captures at 390 and 1440 px under evidence/2026-12-28/coin-payout. Desktop passed separately after the combined run stopped. No live funds moved.

2026-12-28 — Verified mocked payout 503 recovery preserves the amount, quote and account number and reuses the original reference on retry. make test and Chromium at 390 and 1440 px passed. Inspected quote and failure captures. No real withdrawal submitted.

2026-12-28 — Incomplete payouts now check provider history for a unique expired, unfunded match. Only the browser reference is released. Missing or ambiguous evidence preserves the request. go vet, 48 local database-backed Go tests, make test and mocked Chromium passed. Inspected expired-reset captures at 390 and 1440 px. No production records changed or payouts submitted.

### Phase 1 · Wallet-funded cash out · 2026-12-28

New coin payouts can be funded in Treyl after explicit passkey approval. Supported routes include USDC and SUI on Sui, USDC and ETH on Base, and Stellar USDC with an ID memo or XLM without a memo. Existing instructions, unsupported networks and ambiguous memo types retain manual funding. Network fees are separate. Sui USDC uses the existing zero-gas route when eligible.

For Stellar USDC the server accepts a deposit below budget by less than one cent only when provider net plus fee exactly equals the deposit in whole micro-USDC. This is a Treyl tolerance, not a documented provider guarantee. Conflicting fee fields, excess amounts and fractional micros are rejected. The original expired order's deposit response was unavailable, so the precise cause remains unknown.

The server compares the complete saved instructions and atomically records one transaction hash before broadcast. The record blocks duplicate sends and cancellation. Interruption between that reservation and broadcast requires reconciliation. Only verified payout success establishes paidNgn.

Ran gofmt, go vet, 49 Go tests with isolated PostgreSQL, make test including 35 TS tests, and mocked Chromium with keyboard and reduced motion at 390 and 1440 px. Inspected evidence/2026-12-28/coin-payout/deposit-{390,1440}.png. Wallet adapters mocked across all six routes. Browser covered confirmation, cancellation and simulated status changes. No live orders, physical passkey signing, broadcasts, webhook deliveries, bank payments or deployment.

### 2026-12-28 · Provider receipts and single-submit cash out

A fresh supported wallet payout can invoke the passkey directly from Cash out after the server checks the recipient and the client checks the returned network, amount, refund destination and minimum. Recovery and changed terms require deliberate approval. No automatic signing on page load or polling.

For a locally pending wallet payment, the status API can show Klyro's confirmed paidNgn after matching the provider ID, reference, customer and funding hash, with no refund. The read fallback does not write the ledger. Investigate missing webhook delivery separately.

Go vet and 50 tests passed with isolated PostgreSQL, as did make test with 35 TS tests. Inspected reduced-motion Playwright waiting-390 and waiting-1440 captures in evidence/2026-12-28/coin-payout. Desktop passed separately after the combined runner stopped. Browser mocks cover recovery, waiting and success. Wallet signing adapters were mocked in unit tests. No new real payout, physical passkey or live webhook test.
