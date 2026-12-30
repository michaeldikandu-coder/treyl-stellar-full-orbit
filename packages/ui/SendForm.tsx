"use client";
import { TransferResult } from "./TransferResult";
import { useEffect, useState } from "react";
import type { Signer } from "@mysten/sui/cryptography";
import {
  formatSui,
  mist,
  reviewSui,
  sendSui,
  suiBalance,
  verifySui,
  type SuiQuote,
} from "@treyl/chain/sui";

import type { NativeNetwork } from "@treyl/chain/native";
import { AssetIcon } from "./AssetIcon";

const assets = [
  ["USDC", "USDC", "Sui Mainnet"],
  ["SUI", "SUI", "Sui Mainnet"],
  ["XLM", "Stellar", "Stellar Mainnet"],
  ["ETH", "Ethereum", "Base Mainnet"],
] as const;

export function SendPicker({
  network,
  stable,
  busy,
  choose,
}: {
  network: NativeNetwork;
  stable: boolean;
  busy: boolean;
  choose: (network: NativeNetwork, stable: boolean) => void;
}) {
  const [expanded, expand] = useState(false);
  return (
    <div className="sendPicker">
      <div role="group" aria-label="Send asset" className="logoPicker">
        {assets.map(([symbol, icon, chain]) => {
          const selected = stable
            ? symbol === "USDC"
            : symbol !== "USDC" && chain === network;
          return (
            <button
              key={symbol}
              type="button"
              disabled={busy}
              aria-pressed={selected}
              onClick={() => {
                if (!selected)
                  choose(
                    symbol === "USDC" ? network : chain,
                    symbol === "USDC",
                  );
              }}
            >
              <AssetIcon asset={icon} />
              {symbol}
            </button>
          );
        })}
      </div>
      {stable ? (
        <div className="sendChains" role="group" aria-label="USDC network">
          <button
            type="button"
            aria-expanded={expanded}
            disabled={busy}
            onClick={() => expand(!expanded)}
          >
            {network.split(" ")[0]} · Change network
          </button>
          {expanded &&
            (["Sui Mainnet", "Stellar Mainnet", "Base Mainnet"] as const).map(
              (n) => (
                <button
                  key={n}
                  type="button"
                  disabled={busy}
                  aria-pressed={network === n}
                  onClick={() => {
                    expand(false);
                    if (network !== n) choose(n, true);
                  }}
                >
                  {n.split(" ")[0]}
                </button>
              ),
            )}
        </div>
      ) : (
        <small className="sendChain">
          {network.split(" ")[0]} · Fees in{" "}
          {network === "Base Mainnet"
            ? "ETH"
            : network === "Stellar Mainnet"
              ? "XLM"
              : "SUI"}
        </small>
      )}
    </div>
  );
}

export function SendForm({
  picker,
  initialSui = false,
  wallet,
  amount,
  to,
  setAmount,
  setTo,
  busy,
  task,
  review,
  clear,
  paymentLink,
  onConfirmed,
}: {
  picker: React.ReactNode;
  initialSui?: boolean;
  wallet: Signer;
  amount: string;
  to: string;
  setAmount: (value: string) => void;
  setTo: (value: string) => void;
  busy: boolean;
  task: (label: string, fn: () => Promise<void>) => Promise<void>;
  review: () => Promise<void>;
  clear: () => void;
  paymentLink: boolean;
  onConfirmed: (receipt: Awaited<ReturnType<typeof verifySui>>) => void;
}) {
  const sender = wallet.toSuiAddress();
  const sui = initialSui;
  const [balance, update] = useState<string>();
  const [quote, show] = useState<SuiQuote>();
  const [stage, change] = useState<"review" | "submitted" | "confirmed">(
    "review",
  );
  useEffect(() => {
    if (!sui) return;
    let active = true;
    suiBalance(sender).then(
      (value) => {
        if (active) update(formatSui(value) + " SUI available");
      },
      () => {
        if (active) update("SUI balance unavailable. Review to retry.");
      },
    );
    return () => {
      active = false;
    };
  }, [sui, sender]);
  if (quote) {
    if (stage !== "review")
      return (
        <>
          <TransferResult
            state={stage === "confirmed" ? "confirmed" : "waiting"}
            title={
              stage === "confirmed" ? "Transfer sent" : "Confirming transfer"
            }
            amount={formatSui(quote.amount) + " SUI"}
            detail={
              "To " +
              quote.recipient.slice(0, 7) +
              "…" +
              quote.recipient.slice(-5)
            }
          />
          {stage === "submitted" && (
            <button
              className="pill"
              disabled={busy}
              onClick={() =>
                task("Checking transfer…", async () => {
                  const receipt = await verifySui(quote);
                  change("confirmed");
                  onConfirmed(receipt);
                })
              }
            >
              Check status
            </button>
          )}
        </>
      );
    return (
      <>
        <b>Review payment · Real funds</b>
        <div className="quoteSummary">
          <strong>{formatSui(quote.amount)} SUI</strong>
          <span>Maximum fee · {formatSui(quote.fee)} SUI</span>
          <span>Maximum total · {formatSui(quote.amount + quote.fee)} SUI</span>
        </div>
        <p className="wrap">To {quote.recipient}</p>
        <p className="wrap">From {quote.sender}</p>
        <button
          className="pill lime"
          disabled={busy}
          onClick={() =>
            task("Approve with your passkey…", async () => {
              const receipt = await sendSui(quote, wallet, () =>
                change("submitted"),
              );
              change("confirmed");
              onConfirmed(receipt);
            })
          }
        >
          Sign and send SUI
        </button>
        <button
          disabled={busy}
          onClick={() => {
            clear();
            show(undefined);
          }}
        >
          Edit
        </button>
      </>
    );
  }
  return (
    <>
      {!paymentLink && picker}
      <label>
        Recipient address
        <input
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="0x…"
          value={to}
          disabled={busy}
          onChange={(e) => setTo(e.target.value)}
        />
      </label>
      <label>
        {sui ? "SUI" : "USDC"} amount
        <input
          inputMode="decimal"
          placeholder="0.00"
          value={amount}
          disabled={busy}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <small role="status">
        {sui
          ? (balance ?? "Checking SUI balance…")
          : amount && /^0(?:\.0[0-9]*)?$/.test(amount)
            ? "Below 0.01 USDC · SUI fee applies"
            : "No SUI fee from 0.01 USDC"}
      </small>
      <button
        disabled={busy}
        className="pill"
        onClick={() =>
          task(
            "Checking funds…",
            sui
              ? async () =>
                  show(
                    await reviewSui({
                      sender,
                      recipient: to.trim().toLowerCase(),
                      amount: mist(amount),
                    }),
                  )
              : review,
          )
        }
      >
        Review payment
      </button>
    </>
  );
}
