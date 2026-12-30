# Cash out review · 28 December 2026

Historical notes. See [current coin-funded payouts](KLYRO_PAYOUTS_2026-12-28.md) for new cash-outs.

The same-origin bank directory now returns bank names and codes before sign-in. Account verification, private payout status and order creation still require a wallet session. Pending XLM conversions can be checked using previously saved public addresses. Transaction signing still checks the derived wallet.

The XLM input requests a Stellar strict-send path. Treyl rounds the expected USDC down to micros and applies the indicative NGN collection rate to display whole naira before payout fees. The bank form carries the selected bank and an editable estimate based on verified delivery. The provider supplies the actual payout cost when opening the payout. The quote can exceed the budget and require a lower amount. A conversion alone never confirms a bank payment.

Local checks used mocked network responses, a virtual passkey and reduced motion. Captures in evidence/2026-12-28/cash-naira cover estimate, review and bank details at 390 and 1440 px. Keyboard selection kept the bank through the conversion. The 0.1 XLM fixture was below the minimum and disabled Withdraw. The 1 XLM fixture yielded 1.1 USDC and an indicative ₦1,650. No bank challenge was made through the bank form. These are synthetic examples.

No live orders, network submissions or deployment. The original pending transaction was not verified. Provider rates, final payout fees and real device prompts remain unverified.

Final make test passed all 33 Node tests and the Go suite, including authorization checks for the directory and private operations.
