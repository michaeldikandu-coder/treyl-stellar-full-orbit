# Treyl implementation plan
1. Build the mobile wallet, landing walkthrough, Wallet Standard onboarding, USDC transfer and receipt checks. Scaffold Go and Postgres. Review browser captures and actual chain evidence with the owner before expanding scope.
2. Specify and test Move pools on localnet. The recipient and target are fixed. Accept positive contributions up to the remainder before expiry. Exact funding atomically pays once. Only the original sender can reclaim their unpaid share after expiry.
3. With credentials, add zkLogin and bounded sponsorship. Index verified events, authenticate sessions and expose public receipts.
4. Rehearse the two-minute demo and document limitations.
