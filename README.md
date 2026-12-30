# Treyl — Stellar Full Orbit

Treyl is an everyday stablecoin wallet and payments application for individuals and small businesses. It uses device passkey authorization, network-specific receiving addresses, payment links, wallet transfer review and transaction verification. The Next.js frontend, Go API and chain libraries are organized in one monorepo.

**Public demo:** https://treyl-delta.vercel.app/ (landing walkthrough uses example balances; do not send real funds for judging).

## Stellar integration

- Native Stellar XLM and Circle USDC account/balance views, activation and trustline management.
- Passkey-authorized transfers: explicit review of recipient, amount and memo; confirm a signed transaction against Horizon before showing a verified result.
- A cross-chain account-activation workflow and separately authorized Nigerian bank payout/checkout integrations. The provider flows require separate configuration, business approval and live validation.
- Recent activity and receipt verification; bank payouts, swaps, and gift-card purchase previews are not proof of settlement. Gift cards are a demo only.

This is a cleaned source snapshot, derived from the Dec 28, 2026 project revision for Full Orbit. No private Git history, customer records, environment files, private keys or provider credentials are included. Merchant gift-card images have been excluded and replaced with the existing generic icon. No production system was changed. The project was actively developed during the hackathon window; only new work during that window should be scored.

**On-chain evidence — Stellar public network:** Michael Dikandu supplied the following transaction as a transfer initiated through Treyl. The public ledger explorer independently reports a successful payment of **1.6884 Circle USDC**, processed on December 28, 2026 at 18:24:59 UTC (ledger 66238162), during the Full Orbit submission period.

- [View verified transaction on StellarExpert](https://stellar.expert/explorer/public/tx/d7cbd04aeaa2885eca745c320fd96047a1d6839e0f18ab4a65c20ba6c5baab41)
- Transaction hash: `d7cbd04aeaa2885eca745c320fd96047a1d6839e0f18ab4a65c20ba6c5baab41`
- Network: Stellar mainnet; recorded fee: 0.00001 XLM.

This proves the on-chain USDC transfer, not a completed bank cash-out, gift-card delivery, or every advertised feature. Prior unit and browser tests included simulated provider/chain responses and virtual passkeys. A mock receipt is not on-chain evidence.

## How to run locally

Prerequisites: Node 22.23+, pnpm 10.34.10, Go 1.24.5+, and optionally PostgreSQL 14+ for local persistence.

```sh
make install
make api   # terminal 1, port 8280
make web   # terminal 2, port 3200
```

Open http://localhost:3200. Explore the landing walkthrough first. Use a fresh development passkey if trying the wallet. The app's native wallet targets mainnet; never fund a demo account just to judge this snapshot. Leave provider and treasury configuration blank; see .env.example for variable names and safe defaults. To test offline behavior and signing/receipt validation without using funds, run `make test`. Optional UI tests use controlled fixtures. This public source snapshot passed TypeScript checking, all 35 frontend/chain unit tests, and a production Next.js build on Dec 30 with the pinned pnpm version. These checks do not establish a live transfer; Go checks are configured in CI.

## License and attribution

Original Treyl source is released under MIT for this snapshot. Third-party dependencies retain their own licenses; bank logo assets retain the accompanying Nigerian Bank Logos license, and all third-party names and marks belong to their respective owners. Their appearance does not imply endorsement or commercial availability.

---

## Product and implementation notes from the source project


Treyl displays the wallet’s Sui Mainnet USDC balance separately from card funds. Transfers, requests, direct split links and receipt checks use Sui Mainnet. The landing walkthrough uses examples. Wallet balances come from Sui.

## Pay Together
Open Together and enter a recipient, total and group size. Direct links are reusable and each payment settles independently. Check each receipt once. No escrow or automatic refund applies to these links. With no package configured, Save draft stores one unencrypted draft per account or guest in this browser. Delete the saved copy on a shared device. Drafts never move funds. With a verified Mainnet pool package configured, review and sign creation, share the link or QR, and verify the recipient separately. The name in the URL is public and editable. The recipient, target and expiry are fixed onchain. Each contributor can pay up to the remaining balance. The last contribution settles the entire amount directly to the recipient. Each unpaid share is reclaimable by its contributor after expiry.

## Your Treyl passkey

Open http://localhost:3200/?wallet=Home and choose Unlock wallet, then Create wallet. For an existing Treyl passkey choose Use passkey. The OS manages the private credential. Treyl stores only a public key cache for faster sign-in. Reload or use Profile → Lock wallet to clear the in-memory signer. Locking does not erase locally stored history, names or drafts. Each payment requires a fresh approval.

Passkeys are scoped to the site. Use localhost consistently during development. Choose a stable HTTPS domain before production enrollment. A localhost passkey will not open on another domain. With a synced passkey you can reopen your address on the same site by approving twice after clearing the public cache. If the credential is lost everywhere, Treyl cannot restore it. Creating a wallet makes a different address from any extension account. No external wallet credentials are required to create a passkey. The SDK passkey integration is experimental. Separate Stellar hosted checkout has its own authorization.

## Configuration
Set Next variables from .env.example in apps/web/.env.local and restart Next. Leave NEXT_PUBLIC_MAINNET_POOL_PACKAGE empty until an approved deployment of contracts/sui. All Sui transactions require the sender to hold SUI for gas.

## One Vercel project

Use the repository root as the Vercel project Root Directory. The root `vercel.json` uses [Vercel Services](https://vercel.com/docs/services) to route requests under `/api/` to the Go service in `apps/api` and everything else to Next.js in `apps/web`. Keep workspace files outside the frontend directory available to the build. Remove any project overrides that force a single Next.js build or output directory. Leave `TREYL_API_ORIGIN` and `TREYL_LOCAL_ORIGIN` unset in Vercel.

For bank access set `TREYL_BANK_ORIGIN=https://treyl-delta.vercel.app` in Production, with no trailing slash. Use the actual canonical frontend origin if the domain changes. Set `DATABASE_URL` to a hosted PostgreSQL connection string and configure `KLYRO_API_KEY` and `KLYRO_WEBHOOK_SECRET` as private production variables. Never use the NEXT_PUBLIC prefix for secrets. Keep live credentials out of preview deployments. The bank webhook path is `/api/v1/webhooks/klyro`.

After an approved deployment, check `/api/v1/health` on the frontend domain. A database-disabled message means the server is reachable but bank access is unavailable. Verify the rate by opening Add money without creating an order. An unavailable or stale market quote may still return HTTP 503 independently of routing.

## Local development
Use Node 22.23+, pnpm 10.34.10, Go 1.24.5+ and PostgreSQL 14+ or Docker. Run `make install`, then `make api` and `make web` in separate terminals. Visit http://localhost:3200. The API listens on 127.0.0.1 port 8280. Database storage is optional for direct transfers. To initialize the receipt cache, set POSTGRES_PASSWORD, run `make db`, then export the matching DATABASE_URL from .env.example before starting Go. Never send a local link to someone on another device.

Run `make test` for static checks and unit tests. Install Chromium with `pnpm exec playwright install chromium`, then run `make review` and `node tests/browser-wallet.ts` against the running app. The optional CHROMIUM variable selects a local binary.

## Signed local exercise
Use Sui CLI 1.86.1. In an isolated disposable environment start `sui start --force-regenesis --committee-size 1 --epoch-duration-ms 3600000 --fullnode-rpc-port 19200 --with-faucet=127.0.0.1:19223`. Run `node tests/local.ts` in the project. This publishes a six-decimal fixture on that validator only, switches the asset and endpoint in a temporary copy of the chain module and signs a transfer with a new test key. It checks both balances, insufficient funds and a mismatched claimed amount. Run `cd contracts/sui && sui move test` for Move tests. From the repository root run `node tests/together.ts` against the disposable validator to exercise three 20-unit shares, a single 60-unit payout and a separate 10-unit refund. Regenerating the validator erases the local records.

## Read-only review
Use a fresh browser passkey, inspect the balance and generate a request. Confirm that the request opens with the intended amount and recipient. Stop before signing. Old unmarked or Testnet payment links are invalid. Never import a recovery phrase.

## Architecture and boundaries
- Next.js App Router renders the landing page, wallet and Radix sheets. React state keeps a single pending quote. Local storage holds theme, user-entered indicative currency rate and up to ten transaction IDs per sender. The browser never collects credentials.
- packages/chain pins [Circle Mainnet USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses). The SDK builds coin merge, exact split and transfer. The [Sui passkey signer](https://sdk.mystenlabs.com/sui/cryptography/signers/passkey) requests device approval. Submitted bytes must match the review. The UI requires successful execution, the reviewed digest, sender and equal opposite token deltas. It trusts the configured fullnode.
- The Go API checks a digest against Mainnet GraphQL and independently validates the network identifier, status, sender, token and amount changes. It verifies net movement only. Anyone may read these public records. It does not attest to a purchase. The device activity list depends on this service and can lag checkpointing.
- The Go activity endpoint checks recent affected transactions on demand and can cache verified transfers in PostgreSQL. Recent history can omit older payments. Group discovery uses locally remembered bill IDs. Background notifications, a complete event index and bank integration remain open. Rate limits and production transport configuration remain prerequisites to public hosting.
- Payment links are unsigned requests. Treat recipients and amounts as untrusted. Review them with the intended payee before signing. Local currency amounts are indicative only and do not change settlement amounts.

See [plan](docs/PLAN.md) and [dated verification](docs/BUILDLOG.md).

## Klyro Connect · Stellar mainnet

This is a separate real-money checkout. Profile QR codes request native USDC on Sui Mainnet. The former Live USDC shortcuts have been removed. Personal cards are under Profile → Cards and use a separate Sui Mainnet balance. Enter a recipient's Stellar G address and a total in USDC. Review the full address before creating any requests. Each payer gets a separate hosted checkout URL and QR. Payers approve on Klyro. Each share settles immediately to the recipient with feePaidBy set to payer. There is no group escrow or automatic reversal on this rail. A refund notification records a refund, it does not initiate one.

Keep the local preview disabled until the following are ready.

1. Rotate exposed credentials in the Klyro console. Supply new KLYRO_API_KEY and KLYRO_WEBHOOK_SECRET only in the Go process environment. Use a dedicated PostgreSQL DATABASE_URL. On startup with the secret set the API initializes its two tables.
2. Publish only POST /api/v1/webhooks/klyro behind a trusted HTTPS reverse proxy. Preserve the raw body and X-Klyro headers. Register that exact public URL in Klyro. The local development server is unreachable from Klyro. No public origin has been provisioned here.
3. After verifying webhook delivery, set TREYL_LOCAL_ORIGIN to http://localhost:3200 for local checkout creation and restart Go. No sandbox exists. Each Create action contacts mainnet. No payment is confirmed by browser redirects. Status updates depend on authenticated webhooks.
4. Keep the rest of the API private. The origin check limits browser access and does not authenticate a user. Before public rollout add authenticated ownership, quotas, reconciliation for missed events and secure retention. A random bill ID grants read access. IDs and recipient details persist in this browser, including across wallet switches. Avoid shared browsers.

The API preserves retries with a per-share idempotency key. POST /api/v1/klyro/bills creates links. GET /api/v1/klyro/bills/{id} reads verified local status. The callback verifies HMAC over the timestamp and raw body within five minutes and deduplicates deliveries in PostgreSQL. Paid status requires matching the request ID, USDC amount, recipient, payer fee mode and a transaction reference. Use TREYL_TEST_DB with an isolated local database to include the temporary-table webhook test in make test. All provider calls in tests use an in-process fake transport.

See the [Klyro integration guide](https://klyro.usestakesync.xyz/llms.txt).

## Bank transfers and additional payment networks

Treyl uses the same Go credentials and signed webhook for Stellar checkout, NGN collections and NGN payouts. There is no second bank provider key. Set the local origin to match the browser exactly. The Go process must receive its variables through its environment. A root .env file by itself is not loaded by make api. Use only newly rotated credentials and configure the public HTTPS callback before enabling real transfers.

The bank flow is for private local integration testing. The Go server verifies a wallet passkey and binds private bank operations to a short-lived session. Do not expose these routes publicly without tested recovery, rate limits, personal-data safeguards, reconciliation and an audited balance ledger. No NIN is saved by Treyl. The server retains order instructions and delivery records in Postgres.

- Add money requests a whole NGN amount after customer verification. Pay exactly the provider-returned total. Only signed delivery confirms settlement to the application's Stellar account. This does not credit a personal wallet. Keep collections disabled for customers until an allocation and withdrawal path exists.
- Cash out uses [coin-funded naira payouts](docs/KLYRO_PAYOUTS_2026-12-28.md). Choose a currently supported coin, check both after-fee NGN estimates, verify the bank account and follow the single-use deposit instructions. Only a signed success event with paidNgn confirms the bank payment. Existing amountNgn orders retain their Stellar USDC funding path.
- The payment ID link opens a hosted checkout to select available networks, including Sui or Monad where available. Conversion settles in Stellar USDC. This is outside Treyl's tracked payment requests. Native Sui uses Mainnet and there is no native Monad account.

See the [bank transfer guide](https://github.com/Kingvic300/KLYRO/blob/main/docs/CONNECT_NAIRA.md).

[Treyl Card publishing and merchant checkout](docs/TREYL_CARD.md)
