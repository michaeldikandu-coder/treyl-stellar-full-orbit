"use client";
import { useEffect, useRef, useState } from "react";
import {
  access,
  activationConfig,
  orders,
  price,
  reviewActivation,
  reviewStellarSetup,
  type ActivationConfig,
  type Order,
  type SetupReview,
} from "@treyl/chain/activation";
import type { unlockNativeAccounts } from "@treyl/chain/native";

export type SetupProps = {
  wallet: Parameters<typeof unlockNativeAccounts>[0];
  proof: (nonce: string) => Promise<object>;
  block: (locked: boolean) => void;
  refresh: () => void;
};
export default function StellarSetup({
  wallet,
  proof,
  block,
  refresh,
  address,
  active,
  trust,
}: { address: string; active: boolean; trust: boolean } & SetupProps) {
  const owner = wallet.toSuiAddress();
  const [config, setConfig] = useState<ActivationConfig | null>();
  const [notice, tell] = useState("");
  const [review, show] = useState<
    SetupReview & { kind: "trust" | "pay" | "fund" }
  >();
  const [unresolved, list] = useState<Order[]>([]);
  const [order, track] = useState<Order>();
  const [busy, wait] = useState(false);
  const lock = useRef(false);
  const session = useRef("");
  const admin =
    !config?.automatic && config?.sui === owner && config.stellar === address;
  const enable = active && !trust;
  const automaticOwner = config?.automatic && config.sui === owner;
  useEffect(() => {
    let mounted = true;
    activationConfig().then(
      (result) => {
        if (mounted) setConfig(result);
      },
      () => {
        if (mounted) setConfig(null);
      },
    );
    return () => {
      mounted = false;
    };
  }, []);
  useEffect(() => {
    if (admin || !order || !session.current || order.State === "failed") return;
    let mounted = true;
    let running = false;
    const timer = setInterval(async () => {
      if (!mounted || running || lock.current || document.hidden) return;
      running = true;
      try {
        const row = (await orders(session.current, false)).find(
          (r) => r.ID === order.ID,
        );
        if (!mounted || lock.current) return;
        if (!row || row.State === "complete") {
          clearInterval(timer);
          refresh();
          return;
        }
        if (row.State !== order.State) track(row);
      } catch {
        if (mounted) {
          clearInterval(timer);
          tell("Reopen Wallets to check your payment.");
        }
      } finally {
        running = false;
      }
    }, 10000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [order, admin, refresh]);
  async function run(action?: "trust") {
    if (lock.current) return;
    lock.current = true;
    block(true);
    wait(true);
    tell("");
    try {
      if (review) {
        show(undefined);
        await review.send();
        if (review.kind === "pay") {
          const rows = await orders(session.current, false).catch(() => null);
          if (rows?.[0] && rows[0].Destination === address) track(rows[0]);
          return;
        }
        track(undefined);
        refresh();
        return;
      }
      if (action === "trust" && enable) {
        track(undefined);
        show({ ...(await reviewStellarSetup(wallet, address)), kind: "trust" });
        return;
      }
      if (!config) return;
      session.current = await access(wallet, proof);
      const rows = await orders(session.current, admin);
      const row = rows[0];
      if (admin) {
        if (!row) {
          const stale = await orders(session.current, true, true);
          list(stale);
          tell(
            stale.length
              ? "Unresolved payment · Verify before taking action."
              : "No verified payments waiting.",
          );
          return;
        }
        list([]);
        track(row);
        show({
          ...(await reviewStellarSetup(wallet, address, row)),
          kind: "fund",
        });
      } else if (row) {
        if (row.Owner !== owner || row.Destination !== address)
          throw Error("Account mismatch.");
        if (row.State === "complete") {
          refresh();
          return;
        }
        track(row);
      } else {
        track(undefined);
        show({
          kind: "pay",
          ...(await reviewActivation(
            wallet,
            address,
            config,
            session.current,
            track,
          )),
        });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      tell(
        /^(Not enough available XLM|Insufficient USDC|Session expired|Activation unavailable or already requested)/.test(
          message,
        )
          ? message
          : review
            ? "Couldn’t confirm. Check status before retrying."
            : "Couldn’t verify setup. Check your balance and try again.",
      );
    } finally {
      wait(false);
      block(false);
      lock.current = false;
    }
  }
  if (automaticOwner && !enable)
    return <small>Automatic payouts · Up to 3 per 24 hours</small>;
  if (active && trust && !admin) return null;
  if (!active && !config)
    return (
      <small role="status">
        {config === null
          ? "Treyl activation is currently unavailable."
          : "Checking activation…"}
      </small>
    );
  if (!active && admin)
    return <small>The treasury needs initial XLM funding.</small>;
  return (
    <div className="stellarSetup">
      {review ? (
        <div className="stellarPanel">
          <b>
            {review.kind === "fund"
              ? "Fund Stellar account"
              : review.kind === "trust"
                ? "Enable Stellar USDC"
                : "Activate Stellar"}
          </b>
          {review.kind === "fund" && order ? (
            <>
              <code>{order.Destination}</code>
              <span>Received {price(order.Micros)} on Sui</span>
              <span>Send 1.51 XLM</span>
            </>
          ) : review.kind === "trust" ? (
            <p>
              Reserve 0.5 XLM for the USDC trustline. It stays in your account.
            </p>
          ) : (
            config && (
              <>
                <span>Pay {price(config.micros)} on Sui</span>
                <span>Receive 1.51 XLM on Stellar</span>
                <small>
                  {config.automatic
                    ? "Activation starts after payment verification."
                    : "Treyl approves funding after payment."}
                </small>
              </>
            )
          )}
          <small>Maximum network fee · {review.fee}</small>
          <button
            type="button"
            className="pill lime"
            disabled={busy}
            onClick={() => run()}
          >
            {review.kind === "fund"
              ? "Approve 1.51 XLM"
              : review.kind === "trust"
                ? "Approve trustline"
                : "Pay with Sui USDC"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              show(undefined);
              track(undefined);
            }}
          >
            Cancel
          </button>
        </div>
      ) : !active && !admin && order ? (
        <>
          <strong role="status">
            {order.State === "failed"
              ? "Payment failed"
              : order.State === "paid"
                ? config?.automatic
                  ? "Payment verified · Activating Stellar…"
                  : "Payment verified · Awaiting Treyl approval"
                : "Checking Sui payment…"}
          </strong>
          <a
            href={"https://suiscan.xyz/mainnet/tx/" + order.Digest}
            target="_blank"
            rel="noreferrer"
          >
            View payment ↗
          </a>
          <button className="pill" disabled={busy} onClick={() => run()}>
            Check payment
          </button>
        </>
      ) : (
        <>
          {admin &&
            unresolved.map((item) => (
              <a
                key={item.ID}
                href={"https://suiscan.xyz/mainnet/tx/" + item.Digest}
                target="_blank"
                rel="noreferrer"
              >
                Inspect payment {item.Digest.slice(0, 8)}… ↗
              </a>
            ))}
          {!active && config && (
            <small>{price(config.micros)} on Sui · 1.51 XLM on Stellar</small>
          )}
          {enable && (
            <button
              type="button"
              className="pill lime"
              disabled={busy}
              onClick={() => run("trust")}
            >
              Enable USDC
            </button>
          )}
          {(admin || !active) && (
            <button
              type="button"
              className={enable ? "pill" : "pill lime"}
              disabled={busy}
              onClick={() => run()}
            >
              {busy
                ? "Checking…"
                : admin
                  ? "Review paid activations"
                  : "Activate Stellar"}
            </button>
          )}
        </>
      )}
      {notice && <small role="status">{notice}</small>}
    </div>
  );
}
