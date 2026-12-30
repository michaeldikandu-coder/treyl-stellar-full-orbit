"use client";
import { useEffect, useState, useRef } from "react";
import { Bell, LockKeyhole, Check } from "lucide-react";
import {
  access,
  activationConfig,
  orders,
  pendingActivations,
  watchActivations,
  price,
  reviewStellarSetup,
  type ActivationConfig,
  type Order,
  type SetupReview,
} from "@treyl/chain/activation";
import type { SetupProps } from "./StellarSetup";

const storageKey = "treyl.activationAlerts.v1";
function store(owner: string, key: string) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ owner, key }));
  } catch {}
}
function restore(owner: string) {
  try {
    const pair = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (pair?.owner === owner && /^[a-f0-9]{64}$/.test(pair.key))
      return String(pair.key);
  } catch {}
  return "";
}

export function useTreasuryAlerts(owner: string, cycle: number) {
  const [config, setConfig] = useState<ActivationConfig>();
  const [watch, setWatch] = useState("");
  const [count, setCount] = useState<number>();
  const [check, update] = useState(0);
  useEffect(() => {
    let live = true;
    setConfig(undefined);
    setCount(undefined);
    setWatch("");
    if (!owner) return;
    activationConfig()
      .then((cfg) => {
        if (live && cfg?.sui === owner && !cfg.automatic) {
          setConfig(cfg);
          setWatch(restore(owner));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [owner]);
  useEffect(() => {
    if (!watch || !config || config.sui !== owner) return;
    let live = true,
      running = false;
    async function poll() {
      if (document.hidden || running) return;
      running = true;
      try {
        const n = await pendingActivations(watch);
        if (live) setCount(n);
      } catch (e) {
        if (live) {
          setCount(undefined);
          if (e instanceof Error && e.message.startsWith("Session expired")) {
            store(owner, "");
            setWatch("");
          }
        }
      } finally {
        running = false;
      }
    }
    void poll();
    const timer = setInterval(poll, 30000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [watch, config, owner, cycle, check]);
  if (!config || config.sui !== owner) return null;
  return {
    config,
    count,
    watching: !!watch,
    authorized: (key: string) => {
      store(owner, key);
      setWatch(key);
      update((x) => x + 1);
    },
  };
}
type Alerts = NonNullable<ReturnType<typeof useTreasuryAlerts>>;
export function TreasuryBell({
  alerts,
  open,
}: {
  alerts: Alerts;
  open: () => void;
}) {
  const { count, watching } = alerts;
  return (
    <button
      type="button"
      className="treasuryBell"
      onClick={open}
      aria-label={`Stellar activations, ${count === undefined ? (watching ? "checking" : "unlock alerts") : count + " pending"}`}
    >
      <Bell size={22} />
      {count !== undefined && count > 0 ? (
        <span className="treasuryBadge">{count > 99 ? "99+" : count}</span>
      ) : !watching ? (
        <LockKeyhole className="bellLock" size={15} />
      ) : null}
    </button>
  );
}

export function TreasuryInbox({
  wallet,
  proof,
  block,
  refresh,
  alerts,
}: SetupProps & { alerts: Alerts }) {
  const [next, setNext] = useState<{
    order: Order;
    review: SetupReview;
    session: string;
  }>();
  const [message, tell] = useState("");
  const [approved, confirm] = useState(false);
  const [busy, wait] = useState(false);
  const lock = useRef(false);
  async function run() {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    block(true);
    tell("");
    confirm(false);
    try {
      const cfg = alerts.config;
      if (cfg.sui !== wallet.toSuiAddress() || cfg.automatic) throw Error();
      if (next) {
        setNext(undefined);
        await next.review.send();
        confirm(true);
        await orders(next.session, true).catch(() => {});
        refresh();
        return;
      }
      const session = await access(wallet, proof);
      alerts.authorized(await watchActivations(session));
      const [order] = await orders(session, true);
      if (!order) {
        tell("No verified payments waiting.");
        return;
      }
      if (
        order.Recipient !== cfg.sui ||
        order.Funder !== cfg.stellar ||
        order.State !== "paid"
      )
        throw Error();
      const review = await reviewStellarSetup(wallet, cfg.stellar, order);
      setNext({ order, review, session });
    } catch {
      tell(
        next
          ? "Check the payout status before retrying."
          : "Couldn’t check activations. Try again.",
      );
    } finally {
      lock.current = false;
      wait(false);
      block(false);
    }
  }
  return (
    <>
      {next ? (
        <div className="stellarPanel">
          <strong>Received {price(next.order.Micros)} on Sui</strong>
          <small>Stellar recipient</small>
          <code>{next.order.Destination}</code>
          <small>Maximum fee · {next.review.fee}</small>
          <a
            href={"https://suiscan.xyz/mainnet/tx/" + next.order.Digest}
            target="_blank"
            rel="noreferrer"
          >
            View payment ↗
          </a>
        </div>
      ) : approved ? (
        <strong role="status" className="success">
          <Check size={18} /> Sent 1.51 XLM
        </strong>
      ) : message ? (
        <p role="status">{message}</p>
      ) : !busy ? (
        <p>
          {alerts.count === undefined
            ? "Unlock alerts with your passkey."
            : alerts.count === 0
              ? "No verified payments waiting."
              : alerts.count + " awaiting approval"}
        </p>
      ) : null}
      <button
        type="button"
        disabled={busy}
        className={"pill" + (next ? " lime" : "")}
        onClick={run}
      >
        {busy
          ? "Checking…"
          : next
            ? "Approve 1.51 XLM"
            : approved
              ? "Check next request"
              : alerts.watching
                ? "Review paid activations"
                : "Unlock alerts"}
      </button>
    </>
  );
}
