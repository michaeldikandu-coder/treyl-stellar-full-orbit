# Pay Together invariants
A shared pool has a fixed recipient, micro-USDC target, suggested share, creator and deadline. Only Mainnet USDC is accepted. The title stays in the link and is unverified.
- Open before the deadline with no receipt. Positive deposits up to the remainder append a share. The balance equals all unrefunded shares. A stale transaction that would overfund aborts. The maximum of 256 payments bounds reads. The last slot must fill the pool.
- Settled when the final deposit atomically pays the full balance to the recipient and freezes one receipt. No deposits or refunds thereafter.
- Expired if incomplete at the deadline. Each refund marks one share and pays its precise amount only to its contributor. No admin, edit or sweep operation.
