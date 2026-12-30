# Cash out · 2026-12-28 · Phase 1

Historical notes. See [current coin-funded payouts](KLYRO_PAYOUTS_2026-12-28.md) for new cash-outs.

Cash out and Portfolio share an integer micro-USDC total. Unavailable reads withhold the total. Selecting USDC reveals the networks. Each withdrawal still draws from one network.

Inspected local Playwright captures under evidence/2026-12-28/cash-total (summary and total at 390 and 1440 px). Enter expanded and collapsed the row with reduced motion. Mocked Sui 1, Stellar 10 and Base 10 displayed 21 USDC. No horizontal overflow. make test passed 32 Node tests and the Go suite.

The isolated Testnet fee-bump builder verifies both signatures and keeps the payment amount, recipient, issuer and memo intact. Mock signatures only. No live orders, broadcasts or deployment. A funded independent signer, server-side sponsorship policy, provider acceptance and outer transaction verification remain untested and unwired. The current live route still needs Stellar setup and fees.
