# Treyl Stellar activation

**Mainnet.** Complete configuration enables live payments on API startup. Verify the treasury and available XLM before configuring the price.
For automatic payouts see [Automatic activation](AUTOMATIC_ACTIVATION.md). The default manual mode uses a dedicated Treyl wallet and manual treasury approval. It does not route payments through a swap provider. A user pays a fixed USDC price on Sui. The operator then funds a new account with 1.51 XLM from inventory. These are separate transactions. No automatic exchange, refund, or replenishment runs.

## Bootstrap once

1. Create a separate Treyl passkey on the intended site's origin. Keep a recovery method for that credential. Use Wallets to copy its public Sui and Stellar addresses. Keep the credential off the server.
2. The first treasury needs an existing funded Stellar account to create it using a CreateAccount operation. A normal payment to an uncreated G address will fail. Arrange this once with a funding service or existing funded account that explicitly supports creating Stellar accounts. A user cannot bootstrap the first treasury from inside an empty treasury.
3. Check Wallets for an active Stellar account. For a standard bare account, retain at least 1 XLM for the treasury, plus reserves for any entries or sponsorships. Allow 1.52 XLM per outstanding activation, including a 0.01 XLM fee ceiling. For example, ten activations require at least 16.2 XLM with no other commitments. Maintain a buffer and replenish inventory separately. Do not use these funds for other payments.
4. Configure the Go API with DATABASE_URL and the existing trusted Treyl origin. Set TREYL_ACTIVATION_SUI (full lowercase treasury Sui address), TREYL_ACTIVATION_STELLAR (same passkey's public Stellar G address) and TREYL_ACTIVATION_MICROS (positive integer USDC price, e.g. 250000 means 0.25 USDC). This is an operator price, not a market quote. Review it before enabling payments. These variables are optional. Missing settings disable new activation checkout. Never store a private key or passkey in configuration.
5. Restart the API after configuration. Check that the treasury sees **Review paid activations** in Wallets → Stellar. Verify both addresses belong to that passkey before opening access to users. Do not change wallet addresses or disable the service while paid orders are pending.

## Daily operations

The customer opens Wallets → Stellar → Activate Stellar. A passkey check looks for any prior order. The customer reviews the USDC price, SUI gas budget and manual approval requirement. Their passkey signs the payment. The server checks inventory and records its digest before the browser broadcasts it. Reopening Activate Stellar checks for outstanding payments before building another one.

Open Wallets → Stellar → Review paid activations regularly on the treasury account. Approve each verified payment with the treasury passkey. The Go service checks Mainnet Sui effects, asset, payer, recipient and exact micros before offering an order. A successful CreateAccount must match the source, destination, 1.51 XLM amount and order memo. Repeat the queue check after funding to reconcile. The user can leave Wallets open for status checks or reopen it. Once active, **Enable USDC** sets the Circle USDC trustline with a separate user passkey approval. A standard new account needs 1 XLM plus 0.5 XLM reserved for that trustline. The remainder covers fees.

## Exceptions and review limits

- Sui confirmation and Stellar creation are not atomic. If the browser closes between reservation and broadcast, or the provider loses a response, reconcile the stored digest and sender activity before any retry. An unresolved order blocks another payment for that wallet. Unresolved reservations keep inventory on hold indefinitely. Monitor for abandoned reservations that could exhaust capacity. No automatic refunds or cancellation of disputed orders.
- If a destination becomes active outside this flow after payment, do not send a second payout. Reconcile manually and arrange a refund when appropriate. The treasury screen signs only account creation, never an ordinary transfer to an existing account.
- Polling runs while Wallets is open, with a short-lived session. No background worker or notification system is included. Monitor failed provider checks, stuck orders and inventory. Review abuse controls and reconciliation procedures before accepting public payments.
- Verify supported reserve levels in the [Stellar documentation](https://developers.stellar.org/docs/learn/fundamentals/lumens) and [operation definitions](https://developers.stellar.org/docs/learn/fundamentals/transactions/list-of-operations). The integration fails closed if the ledger base reserve changes.

## Manual approval alerts

Sign in to the configured Sui treasury account. Select the header bell and **Unlock alerts**. After a passkey check, the visible tab polls for a count every 30 seconds. The read-only count permission lasts 12 hours and is cleared from the tab at sign-out. Unlock again when the lock appears. Request details need a separate authenticated session. Review the verified amount, destination, transaction link and maximum network fee, then select **Approve 1.51 XLM**. The treasury passkey must match the Stellar source. The original Wallets → Stellar approval flow remains available.

Email is optional. Set TREYL_ACTIVATION_NOTIFY_TO, TREYL_ACTIVATION_NOTIFY_FROM and RESEND_API_KEY privately on the Go API and restart. Use an authorized Resend sender. Never expose settings to the client. The server checks for a verified manual order before contacting Resend. It stores acceptance separately from payment state. Failed attempts retry after two minutes within a 23-hour window with the same [Resend idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys). Provider acceptance does not establish inbox delivery.

A standalone API with email configured scans every minute. On Vercel, payment status and dashboard checks trigger verification. For reliable follow-up when browsers close, configure a scheduler to GET /api/v1/activation/notifications with a Bearer token matching the server-only CRON_SECRET of at least 32 random characters. No scheduler is provisioned by the application. The scheduled endpoint checks payments and sends alerts only. Payouts still require the operator.
