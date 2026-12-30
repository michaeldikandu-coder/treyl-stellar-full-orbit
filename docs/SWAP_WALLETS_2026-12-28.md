# Swap review · 28 December 2026

For Sui, Stellar and Base, the preview uses the signed-in wallet's public addresses and requests a nonbinding quote after input settles. Missing addresses can be loaded by passkey. Other networks still require external addresses. Cached addresses are display hints only.

Inspected mocked Playwright captures under evidence/2026-12-28/wallet-quote at 390 and 1440 pixels with reduced motion. Keyboard checks covered both Stellar and Sui USDC directions, clearing a prior quote, and Sui stablecoin and bank previews. The displayed 0.9837 USDC was a fixture.

Phase 1 tested Testnet order validation for 110 directed pairs across 11 wallet assets using synthetic orders. Tests reject missing Stellar memos, incorrect deposits, changed wallet addresses, lower minimums, expired orders and short delivery reports. make test passed 33 Node tests and the Go suite.

No live orders, payments or deployment. The validator is isolated from production. Provider reports alone cannot establish settlement. Cross-network order creation, source signing, memo type verification and independent checks of both networks' effects remain outside this phase. Existing execution still targets supported Sui pairs.
