"use client";
import { useEffect, useRef, useState } from "react";
import { Fingerprint } from "lucide-react";
import { unlockNativeAccounts, type NativeAccounts } from "@treyl/chain/native";
import {
  prepareWithdrawal,
  confirmWithdrawal,
  type Review,
  type Withdrawal,
} from "@treyl/chain/withdraw";
import { save } from "./Withdraw";

export type CashWallet = {
  wallet: Parameters<typeof unlockNativeAccounts>[0];
  balanceAccounts?: NativeAccounts;
  accounts?: NativeAccounts;
  setAccounts: (accounts: NativeAccounts) => void;
  block: (busy: boolean) => void;
  refresh: () => void;
};
type Quote = {
  AccountName: string;
  AccountNumber: string;
  Amount: string;
  Fee: string;
  Address: string;
  Memo: string;
  ExpiresAt: string;
  FundingHash?: string;
  FundingFrom?: string;
};
function micros(value: string) {
  if (!/^\d{1,12}(\.\d{1,6}0?)?$/.test(value)) throw Error("Invalid amount.");
  return value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}
export function CashOut({
  wallet,
  accounts,
  balanceAccounts = accounts,
  setAccounts,
  block,
  refresh,
  quote,
  claim,
}: CashWallet & { quote: Quote; claim: (row: Withdrawal) => Promise<string> }) {
  const [review, prepare] = useState<Review>();
  const [submitted, record] = useState<Withdrawal>();
  const [message, tell] = useState("");
  const [busy, wait] = useState(false);
  const lock = useRef(false);
  const [cycle, retry] = useState(0);
  const [status, report] = useState("");
  const hash = submitted?.hash ?? quote.FundingHash;
  const from = submitted?.from ?? quote.FundingFrom;
  const { Address: to, Memo: memo, Amount: amount } = quote;
  const notify = useRef(refresh);
  useEffect(() => {
    if (!hash || !from) return;
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    async function check(hash: string, from: string, left: number) {
      try {
        const result = await confirmWithdrawal(
          {
            network: "Stellar Mainnet",
            asset: "USDC",
            amount: micros(amount),
            memo,
            memoType: "id",
            from,
            to,
            hash,
            created: 0,
            fee: "",
          },
          from,
        );
        if (active) {
          report(
            result.status === "Confirmed"
              ? "USDC confirmed · Waiting for bank"
              : "Stellar payment failed",
          );
          notify.current();
        }
      } catch {
        if (!active) return;
        if (left > 0)
          timer = setTimeout(() => check(hash, from, left - 1), 4000);
        else report("Unconfirmed · Don’t pay again");
      }
    }
    report("Checking Stellar payment…");
    void check(hash, from, 4);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [hash, from, to, memo, amount, cycle]);
  function buildPayment(current: NativeAccounts) {
    if (current["Sui Mainnet"] !== wallet.toSuiAddress())
      throw Error("Wallet mismatch.");
    return prepareWithdrawal(
      {
        network: "Stellar Mainnet",
        asset: "USDC",
        from: current["Stellar Mainnet"],
        to,
        amount: micros(amount),
        memo,
        memoType: "id",
      },
      Date.parse(quote.ExpiresAt) - 5000,
    );
  }
  const [estimating, estimate] = useState(!!balanceAccounts);
  useEffect(() => {
    let active = true;
    if (
      hash ||
      !balanceAccounts ||
      !quote.AccountName ||
      !/^\d{4}$/.test(quote.AccountNumber)
    ) {
      estimate(false);
      return;
    }
    estimate(true);
    prepare(undefined);
    void Promise.resolve()
      .then(() => buildPayment(balanceAccounts))
      .then((next) => {
        if (active) prepare(next);
      })
      .catch(() => {
        if (active)
          tell("Couldn’t check the network fee. Retry before approving.");
      })
      .finally(() => {
        if (active) estimate(false);
      });
    return () => {
      active = false;
    };
  }, [
    hash,
    balanceAccounts?.["Stellar Mainnet"],
    balanceAccounts?.["Sui Mainnet"],
    to,
    memo,
    amount,
    quote.ExpiresAt,
    quote.AccountName,
    quote.AccountNumber,
  ]);
  async function run() {
    if (lock.current || hash) return;
    lock.current = true;
    wait(true);
    block(true);
    tell("");
    let attempted = false;
    try {
      if (!review) {
        const current = accounts ?? (await unlockNativeAccounts(wallet));
        if (current["Sui Mainnet"] !== wallet.toSuiAddress())
          throw Error("Wallet mismatch.");
        setAccounts(current);
        const next = await buildPayment(current);
        prepare(next);
      } else {
        await review.send(wallet, async (row) => {
          attempted = true;
          if ((await claim(row)) !== row.hash)
            throw Error("Check payout status.");
          record(row);
          try {
            save(row);
          } catch {
            /* The authenticated bank receipt retains the hash. */
          }
        });
      }
    } catch (e) {
      prepare(undefined);
      const msg = e instanceof Error ? e.message : "";
      tell(
        attempted
          ? "Check payment status before retrying."
          : /^(Review expired|Enable Stellar|Insufficient balance|Sign in again)/.test(
                msg,
              )
            ? msg
            : e instanceof DOMException
              ? "Passkey unavailable or cancelled."
              : "Check your Stellar USDC balance and XLM for fees.",
      );
    } finally {
      wait(false);
      block(false);
      lock.current = false;
    }
  }
  if (hash)
    return (
      <div className="bankQuote">
        <b role="status">{status || "Checking Stellar payment…"}</b>
        {status.startsWith("Unconfirmed") && (
          <button onClick={() => retry((n) => n + 1)}>Check again</button>
        )}
        <a
          href={"https://stellar.expert/explorer/public/tx/" + hash}
          target="_blank"
          rel="noreferrer"
        >
          View Stellar transaction ↗
        </a>
      </div>
    );
  if (!quote.AccountName || !/^\d{4}$/.test(quote.AccountNumber))
    return (
      <small>
        Older request · Bank recipient unavailable. Wait for expiry before
        creating another.
      </small>
    );
  return (
    <div className="bankQuote">
      <b>
        {quote.AccountName} · •••• {quote.AccountNumber}
      </b>
      <div className="row">
        You pay <b>{quote.Amount} USDC</b>
      </div>
      <span>Includes {quote.Fee} USDC fee</span>
      {review && (
        <div className="row">
          Network fee <b>{review.fee}</b>
        </div>
      )}
      <button className="pill" disabled={busy || estimating} onClick={run}>
        {busy || estimating ? (
          "Checking…"
        ) : review ? (
          <>
            <Fingerprint size={18} />
            Confirm withdrawal
          </>
        ) : (
          "Check network fee"
        )}
      </button>
      {message && <small role="alert">{message}</small>}
    </div>
  );
}
