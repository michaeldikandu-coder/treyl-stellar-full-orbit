# Treyl Card

Cards, Home, direct transfers and individual Pay Together links target Sui Mainnet and native USDC. Pooled escrow requires a separate publication. A shared address does not move funds between networks. Publication was verified on Mainnet on 2026-12-25. No real card payment has been tested. It has not been independently audited.

## Mainnet release

The [publication](https://suiscan.xyz/mainnet/tx/CWKyqxqm3gG6fWxgqp4QTXP2Sf9F99dtvk7bTLJfh81M) matches the compiled module and dependencies. Use the existing deployment. Do not publish again.

- NEXT_PUBLIC_CARD_PUBLISH_DIGEST=CWKyqxqm3gG6fWxgqp4QTXP2Sf9F99dtvk7bTLJfh81M
- TREYL_CARD_PACKAGE=0x071c2e7cbca1c067d3df0629dd0af62d82d38da079eab2e5b4b90a427a59e656
- Upgrade capability 0xee1a5ea8fdef12e0e9231e60538fe251cd2439983b102ea9977650539d674d27

## Original publication procedure (completed)

1. Run `node tests/verify-card-release.ts` with Sui CLI on PATH to compare the Mainnet build against the browser package.
2. Open [the publisher](http://localhost:3200/?wallet=Cards&deploy=card) on the origin where you enrolled your Treyl passkey. Check the address. It needs Mainnet SUI for gas. No USDC is needed to publish.
3. Choose **Estimate publishing fee**. Review the maximum fee and publisher before approving with your device. The publication sends the upgrade capability to that address. Protect access to this credential. A localhost passkey cannot be used on a separate production domain.
4. Save the public transaction digest. If interrupted, check the pending transaction before retrying to avoid duplicate publications. Never share private keys or recovery material.
5. Verify the digest with the deployment function in packages/chain/cards.ts against the exact compiled module and dependencies. Set NEXT_PUBLIC_CARD_PUBLISH_DIGEST in apps/web/.env.local to the verified transaction digest and TREYL_CARD_PACKAGE in the API environment to its package ID. Rebuild the web app and restart the API. NEXT_PUBLIC_MAINNET_GRPC optionally selects a Mainnet endpoint.

## Checkout

Use a stable HTTPS origin for customers. Localhost links only reach the device opening them. Enroll customer passkeys on the intended domain. Users need Mainnet SUI for transactions.

Create a card, allocate USDC, set per-payment, UTC daily and Monday-based weekly limits and optionally restrict merchants. Single-use cards cannot be reset. Freezing blocks payment while preserving the owner's ability to withdraw.

The merchant signs an invoice for a fixed amount and expiration. Share its QR or link at `/?wallet=Cards&publication=<publish-digest>&checkout=<invoice-id>`. Check the merchant and amount before signing. A successful payment consumes the invoice and transfers USDC directly to the merchant. A merchant can cancel an unpaid invoice.

Before fulfilling an order, call `GET /api/v1/cards/receipts/{receipt-id}` through your trusted server. Use verifyCardPayment in packages/sdk/index.ts with the stored package, invoice, merchant and integer micro-USDC amount (15 USDC equals 15000000). Record fulfillment atomically with a unique invoice constraint. Reject mismatches and retry unavailable verification later. A QR, browser success screen or submitted digest alone cannot prove settlement.
