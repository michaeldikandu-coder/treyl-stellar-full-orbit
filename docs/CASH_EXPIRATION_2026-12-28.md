# Gasless USDC cash-out · 28 December 2026

An unsigned Sui simulation for 1 USDC from an address balance failed because the transaction lacked an owned input or a ValidDuring expiration. The nonbinding Sui to Stellar quote succeeded. The failing transaction builder is shared by Cash out, Send and Sui stablecoin swaps.

The builder now sets the Sui genesis identifier, the current epoch through the next epoch and a random nonce before SDK resolution. The zero gas checks and exact effect checks remain in place. A second unsigned simulation with a stand-in recipient passed. There was no live order, signature, payment, bridge delivery or bank payout. The original production request was not traced on the server.

make test passed with 30 TypeScript tests and the Go suite. The regression test checks the validity bounds, chain, recipient, amount and empty gas payment. Playwright captures in evidence/2026-12-28/cash-expiry exercise a mocked outage while retrieving the current epoch, with reduced motion and keyboard submission.
