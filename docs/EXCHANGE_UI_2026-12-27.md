# Exchange UI and balance review, 27 December 2026

Phase 1 keeps the existing payment routes. Quick swap executes the existing SUI to USDC flow. Other pairs and NGN remain quote previews. Source and destination controls use asset logos, network labels and native selects with keyboard focus. Unsupported artwork falls back to initials. The Sui destination comes from the active wallet. Other networks still require the applicable destination and refund fields.

Add money shows an indicative conversion using the collection rate and fee. The provider determines the final amount. The recipient remains Treyl’s settlement account.

The Sui session survived reload but the public Stellar and Base address map lived only in React state. After one passkey check, the browser remembers the two public addresses under the Sui owner for balance display. The addresses persist across sign-out on this browser until Forget wallet or storage clearing. The app fetches balances again after refresh. Stored addresses cannot supply QR codes, payment destinations, transaction verification or signing credentials. If storage is unavailable the addresses remain in memory for this session.

make test passed with 29 TypeScript tests and the Go suite. Inspected reduced-motion Playwright captures in evidence/2026-12-27/exchange at 390 and 1440 pixels. Checked source and destination changes, quote invalidation, NGN preview and Add money with mocked services. Verified mobile and desktop reloads with two balance requests and zero passkey prompts. No live payments, physical phone tests or public deployment.
