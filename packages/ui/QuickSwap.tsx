"use client";
import { rememberSwap } from "./ServiceHistory";
import { TransferResult } from "./TransferResult";
import { useEffect, useState } from "react";
import type { Signer } from "@mysten/sui/cryptography";
import { Exchange, WalletCredit, type ContinueUSDC } from "./Exchange";
import { units, verify } from "@treyl/chain";
import {
  mist,
  formatSui,
  swapBalance,
  fundSwap,
  swapToken,
  verifySui,
  verifyDelivery,
  type SwapToken,
} from "@treyl/chain/sui";

export type SwapProps = {
  proceed: ContinueUSDC;
  wallet: Signer;
  proof: (nonce: string) => Promise<object>;
  task: (message: string, run: () => Promise<void>) => Promise<void>;
  busy: boolean;
  clear: () => void;
  refresh: () => void;
};
type Price = { expected: string; minimum: string; fee: string };
type Order = {
  id: string;
  deposit: string;
  expires: string;
  expected: string;
  minimum: string;
  status: string;
  payment: string;
  delivery: string;
  received: string;
};
type Reference = {
  from?: SwapToken;
  to?: SwapToken;
  id: string;
  nonce: string;
  amount: string;
};
type Pending = Reference & {
  digest: string;
  fee: string;
  deposit: string;
  minimum: string;
};
function read(asset: SwapToken, value: string) {
  return asset === "SUI" ? mist(value) : units(value);
}
function format(asset: SwapToken, value: bigint) {
  return formatSui(asset === "SUI" ? value : value * 1000n);
}
async function post<T>(
  path: string,
  body: object,
  signal?: AbortSignal,
): Promise<T> {
  const r = await fetch("/api/v1/swap/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal,
  });
  if (!r.ok) {
    const reason = await r.json().catch(() => null);
    if (reason?.code === "below_minimum")
      throw Error("Try a larger SUI amount.");
    if (reason?.code === "poor_price")
      throw Error("The rate is too low. Try another amount.");
    throw Error("Swap unavailable. Try again shortly.");
  }
  return r.json();
}
function ensureOpen(order: Order) {
  if (
    order.status !== "awaiting_deposit" ||
    !(Date.parse(order.expires) > Date.now() + 30000)
  )
    throw Error("This price expired. Review the swap again.");
}
export function QuickSwap({
  wallet,
  proof,
  task,
  busy,
  clear,
  refresh,
  from,
  to,
  send,
  receive,
  reverse,
  proceed,
}: SwapProps & {
  from: SwapToken;
  to: SwapToken;
  send: React.ReactNode;
  receive: React.ReactNode;
  reverse: () => void;
}) {
  const owner = wallet.toSuiAddress();
  const pub = wallet.getPublicKey().toBase64();
  const storage = "treyl:mainnet:swap:" + owner;
  const [text, edit] = useState("");
  const [balance, setBalance] = useState<bigint | null>();
  const [terminal, stop] = useState(false);
  const [price, setPrice] = useState<Price>();
  const [error, fail] = useState("");

  const [pending, track] = useState<Pending>();
  const [status, report] = useState("");
  const [received, confirm] = useState("");
  const [retry, reload] = useState(0);
  let value = 0n;
  try {
    value = read(from, text);
  } catch {}
  const amount = format(from, value);
  useEffect(() => {
    let active = true;
    try {
      const saved = localStorage.getItem(storage);
      if (saved) track(JSON.parse(saved));
    } catch {
      fail("Check site storage before starting a swap.");
    }
    swapBalance(owner, from).then(
      (v) => {
        if (active) setBalance(v);
      },
      () => {
        if (active) setBalance(null);
      },
    );
    return () => {
      active = false;
    };
  }, [owner, storage, retry, from]);
  useEffect(() => {
    if (!value || pending || received) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const q = await post<Price>(
          "quote",
          {
            amount,
            from: { chain: "sui", asset: from },
            to: { chain: "sui", asset: to, address: owner },
            refundTo: owner,
          },
          controller.signal,
        );
        if (
          read(to, q.expected) < read(to, q.minimum) ||
          !/^0(\.0+)?$/.test(q.fee)
        )
          throw Error("Price unavailable.");
        if (!controller.signal.aborted) setPrice(q);
      } catch (e) {
        if (!controller.signal.aborted)
          fail(e instanceof Error ? e.message : "Price unavailable.");
      }
    }, 500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [text, amount, value, owner, retry, pending, from, to, received]);
  function lookup(ref: Reference) {
    return post<Order>("sui/status", {
      public: pub,
      id: ref.id,
      nonce: ref.nonce,
      amount: ref.amount,
      from: ref.from,
      to: ref.to,
    });
  }
  useEffect(() => {
    if (!pending || received) return;
    let active = true;
    function record(
      p: Pending,
      State: string,
      delivery?: string,
      output?: string,
    ) {
      rememberSwap(owner, {
        ID: "swap:" + p.digest,
        Timestamp: new Date().toISOString(),
        Kind: "swap",
        State,
        Hash: p.digest,
        Asset: p.from ?? "SUI",
        Value: p.amount,
        delivery,
        output,
      });
    }
    let timer: ReturnType<typeof setTimeout>;
    async function poll(p: Pending) {
      let message = "Checking delivery…";
      try {
        const input = p.from ?? "SUI",
          output = p.to ?? "USDC";
        if (!swapToken(input) || !swapToken(output) || input === output)
          throw Error();
        const o = await lookup(p);
        if (o.deposit !== p.deposit || o.minimum !== p.minimum) throw Error();
        if (
          o.status === "completed" &&
          o.payment === p.digest &&
          read(output, o.received) >= read(output, p.minimum)
        ) {
          if (input === "SUI")
            await verifySui({
              sender: owner,
              recipient: p.deposit,
              amount: mist(p.amount),
              digest: p.digest,
              fee: BigInt(p.fee),
            });
          else
            await verify(
              p.digest,
              { sender: owner, recipient: p.deposit, amount: units(p.amount) },
              input,
            );
          await verifyDelivery(
            owner,
            o.delivery,
            read(output, o.received),
            output,
          );
          if (active) {
            if (
              JSON.parse(localStorage.getItem(storage) || "null")?.digest ===
              p.digest
            )
              localStorage.removeItem(storage);
            record(p, "Completed", o.delivery, o.received + " " + output);
            confirm(o.received);
            refresh();
          }
          return;
        }
        if (
          active &&
          ["expired", "cancelled", "refunded", "failed"].includes(o.status)
        )
          record(p, "Needs review");
        if (active)
          stop(
            ["expired", "cancelled", "refunded", "failed"].includes(o.status),
          );
        message =
          (
            {
              awaiting_deposit: "Waiting for network confirmation…",
              processing: "Swapping…",
              refunded: "Provider reports a refund. Check your wallet.",
              incomplete: "Deposit incomplete. Contact support.",
              failed: "Swap failed. Contact support.",
              expired: "Order expired. Check your transfer.",
              cancelled: "Order cancelled. Check your transfer.",
            } as Record<string, string>
          )[o.status] ?? "Checking delivery…";
      } catch {
        message = "Unable to verify delivery yet.";
      }
      if (active) {
        report(message);
        timer = setTimeout(() => poll(p), 12000);
      }
    }
    record(pending, "Pending");
    void poll(pending);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pending, received, retry]);
  if (received && (pending?.to ?? "USDC") !== "USDC")
    return (
      <TransferResult
        state="confirmed"
        title="Swap complete"
        amount={received + " " + pending?.to}
        detail="Sui"
      />
    );
  if (received) return <WalletCredit value={received} proceed={proceed} />;
  if (pending)
    return (
      <div className="swapSheet">
        <TransferResult
          from={pending.from ?? "SUI"}
          to={pending.to ?? "USDC"}
          state={
            status.startsWith("Order cancelled")
              ? "cancelled"
              : terminal
                ? "review"
                : "waiting"
          }
          title={
            status.startsWith("Order cancelled")
              ? "Swap cancelled"
              : terminal
                ? "Check your swap"
                : status.startsWith("Swapping")
                  ? "Swapping"
                  : status.startsWith("Waiting")
                    ? "Confirming transfer"
                    : "Checking delivery"
          }
          amount={pending.amount + " " + (pending.from ?? "SUI")}
          detail={
            status.startsWith("Order cancelled")
              ? "Check your wallet before retrying."
              : terminal ||
                  status.startsWith("Unable") ||
                  status.includes("incomplete")
                ? status
                : undefined
          }
        />
        {terminal && (
          <details>
            <summary>Archive this order</summary>
            <p>
              Check your wallet first. Archiving stops tracking here. A late
              payment can still settle.
            </p>
            <button
              disabled={busy}
              onClick={() => {
                if (
                  JSON.parse(localStorage.getItem(storage) || "null")
                    ?.digest !== pending.digest
                )
                  return;
                localStorage.setItem(
                  storage + ":" + pending.id,
                  JSON.stringify(pending),
                );
                localStorage.removeItem(storage);
                track(undefined);
                stop(false);

                edit("");
                setPrice(undefined);
                report("");
                clear();
                reload((n) => n + 1);
              }}
            >
              Archive and close
            </button>
          </details>
        )}
      </div>
    );
  const insufficient =
    value > 0n &&
    balance != null &&
    (value > balance || (from === "SUI" && value === balance));
  const tooSmall = from !== "SUI" && value > 0n && value < 10000n;
  async function prepare() {
    if (!price || !value || !balance || insufficient || tooSmall)
      throw Error("Check your balance.");
    if (localStorage.getItem(storage))
      throw Error("Reopen Swap to check your transfer.");
    const request = { public: pub, amount, from, to };
    const nonce = await post<string>("sui/challenge", request);
    const order = await post<Order>("sui/prepare", {
      ...request,
      nonce,
      proof: await proof(nonce),
    });
    ensureOpen(order);
    if (read(to, order.minimum) < read(to, price.minimum)) {
      setPrice(undefined);
      reload((n) => n + 1);
      throw Error("The price changed. Review the updated quote.");
    }
    const ref = { nonce, amount, id: order.id, from, to };
    await fundSwap(
      from,
      { sender: owner, recipient: order.deposit, amount: value },
      wallet,
      async (digest, fee) => {
        const latest = await lookup(ref);
        ensureOpen(latest);
        if (
          latest.deposit !== order.deposit ||
          latest.minimum !== order.minimum ||
          latest.expected !== order.expected ||
          localStorage.getItem(storage)
        )
          throw Error("Order changed. Try again.");
        const p = {
          ...ref,
          digest,
          fee: String(fee),
          deposit: order.deposit,
          minimum: order.minimum,
        };
        localStorage.setItem(storage, JSON.stringify(p));
        track(p);
      },
    );
    refresh();
  }
  return (
    <div className="swapSheet">
      <Exchange
        inputText={text}
        outputText={price?.expected}
        send={send}
        receive={receive}
        reverse={reverse}
        disabled={busy}
        amount={
          <input
            aria-label={from + " amount"}
            inputMode="decimal"
            placeholder="0.00"
            value={text}
            disabled={busy}
            onChange={(e) => {
              clear();
              fail("");
              edit(e.target.value);
              setPrice(undefined);
            }}
          />
        }
        hint={
          balance === null
            ? "Balance unavailable"
            : balance === undefined
              ? "Checking balance…"
              : format(from, balance) + " " + from + " available"
        }
        output={
          price ? (
            <>
              ≈ {price.expected}
              <span className="sr-only"> {to}</span>
            </>
          ) : value && !error ? (
            "…"
          ) : (
            "0.00"
          )
        }
      />
      {price && (
        <small>
          Min. {price.minimum} {to} ·{" "}
          {from === "SUI" ? "Max fee 0.01 SUI" : "0 SUI fee"}
        </small>
      )}
      {(error || balance === null) && (
        <>
          {error && <p role="alert">{error}</p>}
          <button
            disabled={busy}
            onClick={() => {
              fail("");
              reload((n) => n + 1);
            }}
          >
            Try again
          </button>
        </>
      )}
      {text && !value ? (
        <small>Invalid amount</small>
      ) : tooSmall ? (
        <small>Minimum 0.01 {from}</small>
      ) : insufficient ? (
        <small>Insufficient {from} balance</small>
      ) : null}
      <button
        className="pill"
        disabled={
          busy || !price || !value || !balance || insufficient || tooSmall
        }
        onClick={() => task("Confirm with your passkey…", prepare)}
      >
        Swap
      </button>
    </div>
  );
}
