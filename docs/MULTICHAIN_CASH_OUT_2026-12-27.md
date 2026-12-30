# Multi-network bank cash out · 27 December 2026

Historical notes. See [current coin-funded payouts](KLYRO_PAYOUTS_2026-12-28.md) for new cash-outs.

The new cash-out screen lists Stellar USDC, SUI, Sui USDC, XLM, Base ETH and Base USDC separately. Tracked addresses are view-only. A balance on a different chain cannot fund a payment directly.

## Settlement

[Klyro Connect](https://klyro.usestakesync.xyz/llms.txt) requires the exact Stellar USDC amount plus an ID memo for each naira payout. Treyl keeps the swap and the bank payout separate so that the final quote is created after delivery. The conversion review is for incoming USDC only. A conversion does not guarantee the exchange rate, the bank payout or a refund of conversion fees.

- Stellar USDC continues directly to the bank form.
- XLM uses a [strict-send path](https://developers.stellar.org/docs/data/apis/horizon/api-reference/list-strict-send-payment-paths) back to the same Stellar account with a minimum USDC output. Treyl checks the actual operation, successful transaction, source, destination, amount and issuer before continuing.
- Sui and Base use the authenticated bank conversion action and the provider's swap endpoint. The refund address is the source account. The destination must be the user's active Stellar USDC account. The app checks the minimum, deposit and expiry again before broadcasting. The Go API limits submission to one hash per order. The browser verifies the outgoing transaction and the Stellar credit before enabling the bank step. No transaction is automatically rebroadcast.
- Exact naira pricing is shown after verifying the bank recipient and opening a payout. Bank success still requires a verified provider notification. Users approve the bank payment separately. Excess USDC stays in their account.

## Conditions and recovery

The source must cover its network fees. Stellar requires activation, authorized USDC trustline capacity and XLM for reserve and fees. The bank minimum is at least ₦1,000. Provider liquidity, asset availability and minimums can restrict particular conversions. No live provider capability or pricing was assumed from mock responses.

An unfinished conversion is tracked in the original browser under the signed-in wallet. Reopen Cash Out to check delivery. If the bank session expires, authenticate again. Inspect the source transaction before archiving a stalled conversion. Archiving removes local tracking only and never sends, cancels or refunds funds. Clearing browser storage can lose the local reference. A stored hash does not establish payment success.

## Validation

Mocked PostgreSQL and provider tests covered all four cross-network pairs, rejected unexpected deposits, refunds, destination changes and duplicate claims. The TypeScript suite covers all six precisions, mismatched payment hashes or wallets, wrong Stellar assets and amounts, insufficient XLM and trustline capacity. Playwright used virtual passkeys and intercepted requests at 390 and 1440 px with reduced motion and keyboard input. Inspected captures under evidence/2026-12-27/multicash. The XLM path paid the same wallet once before a separate mock USDC bank payment with an ID memo. Chromium warned that a default WebAuthn algorithm is absent. Physical devices, end-to-end Sui and Base provider settlement and bank delivery remain unverified. No live transactions or public deployments.
