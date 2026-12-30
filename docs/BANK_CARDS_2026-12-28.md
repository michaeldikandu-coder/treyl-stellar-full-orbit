# Bank forms · 2026-12-28

Phase 1 restores amount-first entry for Add money and Cash out. Both use theme surfaces and selected controls use chartreuse. The estimate stays blank while the rate loads. Existing order recovery still takes priority.

Make test passed TypeScript, 34 tests and Go. Playwright passed at 1440×950, 424×860 and 390×844 with reduced motion and keyboard input. Inspected the amount panels and mobile bank picker. Holding the mocked bank rate allowed editing while submission stayed disabled. Entering $2 produced ₦3,000 when the mock returned. No live settlement, deployment or physical device testing.

Swap uses the same amount sizes with full-width rows and scales down longer values. Playwright checked that 123.456789 fits, used Enter on Reverse swap and Escape to dismiss, and captured delayed and resolved rates. External requests were blocked, so asset retries in captures do not indicate live availability.

Local capture and source checksums follow.

```
901a29be81470591c8afccacb34d3862b6d6acdc911ef27ca085fb19ec50ce12  apps/web/app/BankTransfer.tsx
9e0501bcde52c3de3efc25488b95de8afe35f01f460719bc1ab36281b0bf90fc  packages/ui/MoneyPanel.tsx
4acf7e58c85e0c7d9c2120eabdd2e399774327accc7ff2ebbadd398532be34d2  packages/ui/CashSource.tsx
fdada330182051ece5635f0755d1692fdc049b94e35fd8b2a2d77a7eb3e5df72  packages/ui/Exchange.tsx
a65dd54e941ff3b6e7fc262bee5dc289a0f28d26d179d0432645a0f13d8ef367  packages/ui/QuickSwap.tsx
77560bfd3a12bc31c651483622e7c3c4cc62f1f7498042669965fc39c2764910  packages/ui/Swap.tsx
644be18de5fb7d0573036a38707867adfdaff647356fdd2c479687b986ed4b8a  packages/ui/tokens.css
0aae4049e5d21b29a8b5404fe43916b4c774aaef3addfd24723cc107a11fd161  evidence/2026-12-28/swap-size/swap-1440.png
bdb4c9888a0b1613624a8c444a5b40783407700e6d1fee0fa910c6a017a942e4  evidence/2026-12-28/swap-size/swap-390.png
f0445652df142fd47fa5e1b967b12c2b42e5a14ca020d4a03e86dcb60d0cc25c  evidence/2026-12-28/swap-size/loading-1440.png
cfbc65cf0b07ebc65da43958f2a085cdc7ea91af06ceda0dc4a98946b4414a4e  evidence/2026-12-28/swap-size/loading-390.png
dbdc1fbe62dcd2f777c2bd529ca70e0712de9a64296a69ca42b4b44a3245c6f2  evidence/2026-12-28/swap-size/long-1440.png
9a0f14d51462d71b5ee7dd5eabe580a64a266958f1ec35302b4ca5a8b144304a  evidence/2026-12-28/swap-size/long-390.png
```

## Direct deposit instructions · 2026-12-28

Add money now opens the bank instructions immediately after verification. The reference is saved before requesting instructions and reused on recovery. Make test passed TypeScript, 34 Node tests and Go. Inspected mocked Playwright captures in evidence/2026-12-28/direct-deposit at 390 and 1440 pixels with keyboard and reduced motion. The ₦1,500 estimate became ₦1,533 from the fixture. Reopening the sheet used one order total. No live orders, payment, deployment or full browser suite.

### Bank session reuse · 2026-12-28

Add money and Cash out share the wallet's authenticated bank session in page memory for up to 14 minutes across sheet openings. Reload, account changes and server rejection invalidate reuse. Transaction signing remains separate.

make test passed. Mocked Chromium at 390 and 1440 pixels with reduced motion and keyboard dismissal verified no bank authentication before Continue, one authentication across repeat cash-out requests and one deposit order and authentication across reopening. Inspected captures in evidence/2026-12-28/{coin-payout,direct-deposit}. No live transfers, physical passkeys, session timeout or production reconciliation tested.

### Deposit destination audit · 2026-12-28

Remote main 13d5bbf contains 500536c. The production Go payout-networks route returned the network directory introduced in 13d5bbf. This is behavioral evidence, not a runtime SHA. API health returned 503. A read-only readiness check found verified_transfers, base_transfer_hints and activation_owner_inflight missing in the configured database. No migrations or production writes.

Creation and recovery validate the provider settlement triple and signed-in customer before saving. Replays require the verified wallet stamp and a payable status. Old bank instructions are withheld on status reads. Received is processing. Explicit fallback goes to settlement_review through signed notification or order reconciliation. Wallet credit still requires independent transfer verification. The read-only historical review found one potential obligation, repayment unknown. Buyer identifiers are omitted here.

Ran gofmt, go vet, 46 Go tests with TREYL_TEST_DB on isolated local PostgreSQL, and make test including web tsc and 34 transfer tests. Inspected reduced-motion Chromium deposit captures under evidence/2026-12-28/direct-deposit at 390 and 1440 pixels, including legacy, received and review states. Focused browser mocks only. No live order creation, real webhook, wallet transfer, deployment or verification of repayment.

### Klyro settlement rule · 2026-12-28

Klyro rejects missing settle with HTTP 400 settle_required. Treyl maps that refusal to a plain message without bank details. When present, order.settle.to must equal "address". Missing to retains the Sui, USDC and authenticated wallet checks. Explicit app, null, malformed and unknown values fail closed. Unpaid saved instructions require another provider read before disclosure, including on status polling. A failed check hides the bank account.

47 Go tests passed with isolated PostgreSQL, including mocked 400, creation, recovery and saved-order checks. gofmt, go vet and make test passed including web type checking. This API-only follow-up used the earlier inspected browser captures. No production writes or live orders.
