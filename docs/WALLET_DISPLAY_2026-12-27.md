# Wallet display checks · 27 December 2026

The overview retries failed reads once, publishes balance reads together and retains the latest complete total in memory for up to five minutes. The last update time replaces the market line during an incomplete refresh. This fallback never sets the amount available for sending. With no usable snapshot the card shows a dash. Changing the owner or tracked wallet set clears the fallback.

Removed address and digest disclosures from payment receipts and swap review. Cash Out shows its Stellar USDC route before bank entry. A copy action replaces the expandable reference for expired or problematic orders. Direct SUI, Sui USDC and Base bank payouts remain unsupported.

make test passed with 23 Node tests and Go checks. Reviewed Playwright captures under evidence/2026-12-27/wallet-reliability at 390 and 1440 pixels. Mocked Sui failure preserved $2.5715 instead of dropping to $2.00. Hiding and restoring the balance and keyboard refresh worked. The price line returned on recovery. Cash-out review had no summary control. Virtual passkey approval submitted one intercepted Stellar envelope. Reduced motion enabled. No real payout, device test, production provider check or deployment.
