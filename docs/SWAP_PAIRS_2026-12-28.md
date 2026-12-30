# Swap pairs · 28 December 2026

Phase 1 removes the review screen. A single Swap action starts the existing order authentication and transaction signing steps. The passkey may prompt separately for each. The quote shows minimum output and a 0.01 SUI maximum network fee for native SUI. A larger fee, lower minimum, changed destination or expired order stops submission.

The source and destination controls share the provider asset directory. The center button reverses a crypto pair and clears the old quote and amount. NGN remains a preview in the source picker. Cross-network pairs and unknown token types remain quotes.

The executable Sui stablecoin list uses the [Sui gasless transfer token types](https://www.docs.sui.io/develop/transaction-payment/gasless-stablecoin-transfers) with six decimals. USDC is the default. Additional tokens require matching provider symbols and precision. Review verifies simulated effects and completion checks the selected asset, recipient and amount. The order challenge and reference bind both tokens. Existing SUI to USDC references remain readable.

Playwright captures under evidence/2026-12-28/swap-pairs cover 390 and 1440 pixels, reduced motion, keyboard reversal, mock USDC to AUSD selection, quote invalidation, NGN preview and Add money. Inspected the mobile and desktop captures. The temporary PostgreSQL suite passed with mocked provider calls, including a challenge used with the wrong direction. No live orders, public deployment or real funds. Live asset availability, deposit address support and physical device authorization remain untested.
