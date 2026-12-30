# USDC cash out · 28 December 2026

Historical notes. See [current coin-funded payouts](KLYRO_PAYOUTS_2026-12-28.md) for new cash-outs.

Phase 1 shows the entered USDC amount in naira using the indicative collection rate before fees. Entering the amount does not open an order. Sui and Base still route through Stellar. The approval shows the bridge output and minimum. The bank payout has a separate approval and the actual cost remains subject to the provider quote and verified USDC budget.

Local make test passed 33 Node tests and the Go suite. Playwright used isolated mock responses, keyboard input, reduced motion and a virtual passkey. Fixture values were ₦1,500 per USDC and a ₦1,000 minimum. Checked the disabled action at 0.2 USDC and the immediate estimate at 1 USDC for Sui, Base and Stellar. The Stellar form carried the bank and amount forward. Captures are under evidence/2026-12-28/usdc-flow.

No live provider quote, transfer or deployment. Cross-network signing and settlement were outside this UI check.

## Single bank form follow-up

USDC networks open first. Known positive balances sort first and known zero balances are disabled. Enter the stablecoin budget, select a bank and enter ten digits on one screen. Stellar USDC now requests the actual payout cost after recipient verification. The app prepares the network fee from public addresses when available. Signing remains explicit. The provider may require a lower amount if its quote exceeds the budget. Sui and Base still require a separately approved bridge before a bank payout.

Inspected mocked Playwright captures under evidence/2026-12-28/one-form for 390 px dark and 1440 px light with reduced motion. Keyboard checks covered all three USDC forms, missing bank details, and one authenticated Stellar payout request per viewport. The mock returned ₦1,500 for 0.99 USDC and the flow stopped at Confirm withdrawal. No real bank request or transfer. No production deployment or verification of the older screenshot.
