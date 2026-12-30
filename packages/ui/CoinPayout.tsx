"use client";
import { useRef, useEffect, useState, useMemo, type ReactNode } from "react";
import { ResultMark } from "./TransferResult";
import { X, Clock3 } from "lucide-react";
import {
  preparePayout,
  type PayoutReview,
  type PayoutDeposit,
} from "@treyl/chain/payout";
import { unlockNativeAccounts } from "@treyl/chain/native";
import type { CashWallet } from "./CashOut";
import { save } from "./Withdraw";
import { AssetIcon } from "./AssetIcon";
import { nativeUnits, useNativeBalance } from "./MainnetWallets";
import type { NativeAccounts } from "@treyl/chain/native";

export type SourceCoin = {
  chain: string;
  asset: string;
  amount: string;
  refundTo?: string;
};
type Network = {
  chain: string;
  chainName: string;
  asset: string;
  decimals: number;
};
type Quote = { expectedNgn: number; minNgn: number };
export const ngn = (amount: string | number) =>
  "₦" + Number(amount).toLocaleString("en-NG", { maximumFractionDigits: 2 });
const keyOf = (n: Network) => n.chain + ":" + n.asset;
export function CashIssue({
  title,
  message,
  action,
  onAction,
  uncertain = false,
}: {
  title: string;
  message: string;
  action: string;
  onAction: () => void;
  uncertain?: boolean;
}) {
  return (
    <div className="cashIssue">
      <section className="cashResult" role="status" aria-live="polite">
        <span aria-hidden="true" className="cashSeal">
          {uncertain ? <Clock3 size={32} /> : <X size={34} strokeWidth={2.5} />}
        </span>
        <h3>{title}</h3>
        <small>{message}</small>
      </section>
      <button autoFocus className="pill" onClick={onAction}>
        {action}
      </button>
    </div>
  );
}
export function CoinPayout({
  signing,
  failure,
  dismiss,
  owner,
  viewAccounts,
  unlock,
  accounts,
  initial,
  directory,
  bankReady,
  number,
  setNumber,
  busy,
  request,
  open,
}: {
  signing: string;
  failure: string;
  dismiss: () => void;
  owner: string;
  viewAccounts?: NativeAccounts;
  unlock: () => void;
  accounts?: NativeAccounts;
  initial: string;
  directory: ReactNode;
  bankReady: boolean;
  number: string;
  setNumber: (s: string) => void;
  busy: boolean;
  request: <T>(action: string, body?: object) => Promise<T>;
  open: (from: SourceCoin, minimum: number) => void;
}) {
  const [nets, list] = useState<Network[]>(),
    [chosen, choose] = useState(""),
    [amount, edit] = useState(initial),
    [address, setAddress] = useState(""),
    [confirmed, confirm] = useState(false);
  const [reload, refresh] = useState(0),
    [result, set] = useState<{
      from: SourceCoin;
      quote?: Quote;
      error?: string;
    }>();
  useEffect(() => {
    let live = true;
    request<Network[]>("payout-networks")
      .then((rows) => {
        if (live) list(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (live) list([]);
      });
    return () => {
      live = false;
    };
  }, [request, reload]);
  const n = chosen
    ? nets?.find((r) => keyOf(r) === chosen)
    : (nets?.find((r) => r.chain === "sui" && r.asset === "USDC") ?? nets?.[0]);
  const direct = n?.chain === "stellar" && n.asset === "USDC";
  const own =
    n?.chain === "sui"
      ? owner
      : n?.chain === "base"
        ? accounts?.["Base Mainnet"]
        : n?.chain === "stellar"
          ? accounts?.["Stellar Mainnet"]
          : undefined;
  const network =
    n?.chain === "base"
      ? "Base Mainnet"
      : n?.chain === "stellar"
        ? "Stellar Mainnet"
        : n?.chain === "sui"
          ? "Sui Mainnet"
          : undefined;
  const balance = useNativeBalance(
    network ?? "Sui Mainnet",
    network ? (own ?? viewAccounts?.[network]) : undefined,
    0,
    reload,
  );
  const available =
    balance?.usdc != null && n?.asset === "USDC"
      ? nativeUnits(balance.usdc, 6)
      : undefined;
  function change(value: string) {
    choose(value);
    edit("");
    setAddress("");
    confirm(false);
    set(undefined);
  }
  const needsWallet =
    !direct && !own && (n?.chain === "base" || n?.chain === "stellar");
  const external = !!n && !needsWallet && !direct && !own;
  const valid =
    n &&
    /^\d{1,20}(\.\d+)?$/.test(amount) &&
    /[1-9]/.test(amount) &&
    (amount.split(".")[1]?.length ?? 0) <= n.decimals;
  const overBalance =
    valid &&
    available !== undefined &&
    balance?.usdc != null &&
    BigInt(amount.replace(".", "")) * 1000000n >
      balance.usdc * 10n ** BigInt(amount.split(".")[1]?.length ?? 0);
  const chain = n?.chain,
    asset = n?.asset;
  const from = useMemo<SourceCoin | undefined>(() => {
    if (
      !chain ||
      !asset ||
      !valid ||
      needsWallet ||
      (external && (!confirmed || address.length < 8))
    )
      return;
    return {
      chain,
      asset,
      amount,
      refundTo: direct ? undefined : own || address,
    };
  }, [
    chain,
    asset,
    amount,
    valid,
    needsWallet,
    external,
    confirmed,
    address,
    direct,
    own,
  ]);
  useEffect(() => {
    if (!from) return;
    let live = true;
    const timer = setTimeout(
      () =>
        request<Quote>("payout-quote", { from })
          .then((quote) => {
            if (live) set({ from, quote });
          })
          .catch((e) => {
            if (live) set({ from, error: e.message });
          }),
      400,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [from, request, reload]);
  const current = from && result?.from === from ? result : undefined;
  const quote = current?.quote;
  useEffect(() => {
    if (!quote) return;
    const timer = setTimeout(() => {
      set(undefined);
      refresh((x) => x + 1);
    }, 60000);
    return () => clearTimeout(timer);
  }, [quote]);
  if (failure)
    return (
      <CashIssue
        title="Couldn’t start cash out"
        message={failure}
        action="Back"
        onAction={dismiss}
      />
    );
  if (!nets)
    return (
      <div
        className="cashLoading"
        role="status"
        aria-label="Loading payout coins"
      >
        <span />
        <span />
      </div>
    );
  if (!n)
    return (
      <CashIssue
        title="Coins unavailable"
        message="Couldn’t load payout coins."
        action="Try again"
        onAction={() => {
          list(undefined);
          choose("");
          refresh((x) => x + 1);
        }}
      />
    );
  if (current?.error)
    return (
      <CashIssue
        title="Quote unavailable"
        message={current.error}
        action="Edit amount"
        onAction={() => {
          set({ from: current.from });
        }}
      />
    );
  return (
    <div className="coinPayout">
      <fieldset disabled={busy}>
        <div className="coinBox payoutHero">
          <b>You send</b>
          <div className="payoutCoins">
            {nets
              .filter((v) => v.asset === "USDC")
              .map((v) => (
                <button
                  key={keyOf(v)}
                  aria-pressed={keyOf(v) === keyOf(n)}
                  onClick={() => change(keyOf(v))}
                >
                  <AssetIcon asset="USDC" />
                  {v.chainName}
                </button>
              ))}
            <label>
              <span>
                {n.asset === "USDC" ? "More" : n.asset + " · " + n.chainName} ⌄
              </span>
              <select
                aria-label="Payout coin"
                value={keyOf(n)}
                onChange={(e) => change(e.target.value)}
              >
                {nets.map((v) => (
                  <option key={keyOf(v)} value={keyOf(v)}>
                    {v.asset} · {v.chainName}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label
            className="payoutValue"
            style={{
              fontSize: `min(102px,${Math.min(30, 134 / (amount.length + 1))}cqw)`,
            }}
          >
            {n.asset === "USDC" ? "$" : null}
            <input
              aria-label={"Amount in " + n.asset}
              placeholder="0"
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                edit(e.target.value.replace(",", "."));
                set(undefined);
              }}
            />
          </label>
          {available !== undefined && (
            <button
              className="useBalance"
              disabled={available === "0"}
              onClick={() => {
                edit(available);
                set(undefined);
              }}
            >
              Use all {available} USDC
            </button>
          )}
          {amount && !valid && (
            <small>
              Enter a positive amount with up to {n.decimals} decimals.
            </small>
          )}
          {needsWallet && (
            <button className="pill" onClick={unlock}>
              Use my {n.chainName} wallet for refunds
            </button>
          )}
          {external && (
            <>
              <label>
                Your {n.chainName} refund address
                <input
                  autoCapitalize="none"
                  spellCheck={false}
                  value={address}
                  onChange={(e) => {
                    setAddress(e.target.value.trim());
                    confirm(false);
                    set(undefined);
                  }}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => confirm(e.target.checked)}
                />
                I control this address on {n.chainName}
              </label>
            </>
          )}
          <b>You get</b>
          <strong
            aria-live="polite"
            style={{
              fontSize: `min(74px,${Math.min(20, 140 / (quote ? ngn(quote.expectedNgn).length : 2))}cqw)`,
            }}
          >
            {quote ? ngn(quote.expectedNgn) : amount ? "—" : "₦0"}
          </strong>
          {current && !quote && (
            <button
              onClick={() => {
                set(undefined);
                refresh((x) => x + 1);
              }}
            >
              Retry quote
            </button>
          )}
          {quote && <small>After fees · Minimum {ngn(quote.minNgn)}</small>}
        </div>
        {available === "0" && (
          <small className="payoutHint">No USDC on {n.chainName}.</small>
        )}
        {overBalance && available !== "0" && (
          <small role="status">
            Only {available} USDC available on {n.chainName}.
          </small>
        )}
        {directory}
        <input
          placeholder="Account number (10 digits)"
          aria-label="Account number"
          autoComplete="off"
          inputMode="numeric"
          maxLength={10}
          value={number}
          onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))}
        />
        {signing && <small role="status">{signing}</small>}
        <button
          className="pill"
          disabled={
            !bankReady ||
            number.length !== 10 ||
            !quote ||
            !!overBalance ||
            !from
          }
          onClick={() => from && quote && open(from, Number(quote.minNgn))}
        >
          {signing ? "Authorizing…" : busy ? "Checking…" : "Cash out"}
        </button>
      </fieldset>
    </div>
  );
}

export type CoinDetails = PayoutDeposit & {
  ExpectedNgn?: string;
  Fee?: string;
  Chain: string;
  Asset: string;
  Address: string;
  Memo: string;
  Amount: string;
  ExpiresAt: string;
  AccountName: string;
  AccountNumber: string;
  paidNgn?: string;
  refundReview?: boolean;
};
export async function sendReviewedPayout(
  review: PayoutReview,
  wallet: CashWallet["wallet"],
  claim: (hash: string, from: string) => Promise<void>,
) {
  await review.send(wallet, async (hash, from, row) => {
    await claim(hash, from);
    if (row)
      try {
        save(row);
      } catch {
        /* The server retains the funding hash. */
      }
  });
}

export function WalletPayment({
  data,
  wallet,
  accounts,
  balanceAccounts,
  setAccounts,
  refresh,
  block,
  claim,
  cancel,
}: CashWallet & {
  data: CoinDetails;
  claim: (hash: string, from: string) => Promise<void>;
  cancel: () => void;
}) {
  const owner = wallet.toSuiAddress();
  const current = accounts ?? balanceAccounts;
  const [review, setReview] = useState<PayoutReview>();
  const [error, fail] = useState("");
  const [cycle, reload] = useState(0);
  const [busy, wait] = useState(false);
  const lock = useRef(false);
  const needsUnlock = data.Chain !== "sui" && !current;
  const key = JSON.stringify([
    data.Chain,
    data.Asset,
    data.Amount,
    data.Address,
    data.Memo,
    data.RefundTo,
    data.ExpiresAt,
    data.FundingHash,
    owner,
    current?.["Sui Mainnet"],
    current?.["Base Mainnet"],
    current?.["Stellar Mainnet"],
  ]);
  useEffect(() => {
    let live = true;
    setReview(undefined);
    if (!needsUnlock)
      void preparePayout(data, owner, current)
        .then((q) => {
          if (live) setReview(q);
        })
        .catch(() => {
          if (live) fail("Check your balance and network fee.");
        });
    return () => {
      live = false;
    };
  }, [key, cycle]);
  async function pay() {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    block(true);
    let attempted = false;
    try {
      if (needsUnlock) {
        setAccounts(await unlockNativeAccounts(wallet));
        return;
      }
      if (!review) return;
      await sendReviewedPayout(review, wallet, async (hash, from) => {
        attempted = true;
        await claim(hash, from);
      });
      refresh();
    } catch (e) {
      if (!attempted)
        fail(
          e instanceof DOMException
            ? "Approval cancelled."
            : "Payment wasn’t submitted. Check your balance and network fee.",
        );
    } finally {
      lock.current = false;
      block(false);
      wait(false);
    }
  }
  if (error)
    return (
      <CashIssue
        title="Couldn’t prepare payment"
        message={error}
        action="Try again"
        onAction={() => {
          fail("");
          reload((c) => c + 1);
        }}
      />
    );
  return (
    <div className="coinBox">
      <small>
        {data.AccountName} · ••••{data.AccountNumber}
      </small>
      {Number(data.ExpectedNgn) > 0 && (
        <strong>≈ {ngn(data.ExpectedNgn!)}</strong>
      )}
      <div className="row">
        You send{" "}
        <b>
          {data.Amount} {data.Asset}
        </b>
      </div>
      {Number(data.Fee) > 0 && <small>Includes {data.Fee} USDC fee</small>}
      <div className="row">
        Network fee <b>{review?.fee ?? "—"}</b>
      </div>
      <button
        className="pill"
        disabled={busy || (!needsUnlock && !review)}
        onClick={pay}
      >
        {busy
          ? "Authorizing…"
          : needsUnlock
            ? "Unlock wallet"
            : review
              ? "Cash out"
              : "Checking fee…"}
      </button>
      <button disabled={busy} onClick={cancel}>
        Cancel cash out
      </button>
    </div>
  );
}
export function CoinDeposit({
  payment,
  confirm,
  ask,
  keep,
  data,
  status,
  reported,
  closed,
  done,
  mark,
  cancel,
  finish,
  busy,
}: {
  payment?: ReactNode;
  confirm: boolean;
  ask: (value: boolean) => void;
  keep: () => void;
  data: CoinDetails;
  status: string;
  reported: boolean;
  closed: boolean;
  done: boolean;
  mark: () => void;
  cancel: () => void;
  finish: () => void;
  busy: boolean;
}) {
  const [copied, notice] = useState("");
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      notice(label + " copied");
    } catch {
      notice("Select and copy the " + label.toLowerCase() + " manually.");
    }
  }
  const waiting = status === "pending" || status === "awaiting_deposit";
  const paid =
    status === "success" &&
    !!data.paidNgn &&
    Number.isFinite(Number(data.paidNgn)) &&
    Number(data.paidNgn) > 0;
  if (status === "failed" || status === "expired")
    return (
      <CashIssue
        title={status === "failed" ? "Cash out failed" : "Cash out expired"}
        message={
          data.refundReview
            ? "Refund under review. Don’t send again."
            : "Don’t send funds to this deposit address."
        }
        action="Done"
        onAction={finish}
      />
    );
  if (
    paid ||
    status === "cancelled" ||
    (confirm && waiting && !closed && !reported)
  ) {
    const asking = status !== "cancelled" && !paid;
    return (
      <>
        <section className="cashResult" role="status">
          <ResultMark
            state={paid ? "confirmed" : "cancelled"}
            from={data.Asset}
            to="NGN"
          />
          <h3>
            {paid
              ? "Cash out successful"
              : asking
                ? "Cancel this cash out?"
                : "Cash out cancelled"}
          </h3>
          {paid ? (
            <strong>
              {Number(data.paidNgn).toLocaleString("en-NG", {
                style: "currency",
                currency: "NGN",
                minimumFractionDigits: 2,
              })}
            </strong>
          ) : (
            <small>
              {asking
                ? "Only cancel if you haven’t sent funds."
                : "Don’t send funds."}
            </small>
          )}
          <div className="cashSummary">
            <div>
              <span>{paid ? "Sent" : "Amount"}</span>
              <b>
                {data.Amount} {data.Asset}
              </b>
            </div>
            <div>
              <span>Recipient</span>
              <b>
                {data.AccountName}
                <small>•••• {data.AccountNumber.slice(-4)}</small>
              </b>
            </div>
          </div>
        </section>
        {asking ? (
          <>
            <button className="pill" disabled={busy} onClick={() => ask(false)}>
              Keep cash out
            </button>
            <button disabled={busy} onClick={cancel}>
              {busy ? "Cancelling…" : "I haven’t sent funds · Cancel payout"}
            </button>
            <button disabled={busy} onClick={keep}>
              Close and keep tracking
            </button>
          </>
        ) : (
          <button className="pill" onClick={finish}>
            Done
          </button>
        )}
      </>
    );
  }
  if (
    (waiting && reported) ||
    status === "converting" ||
    status === "deposited" ||
    status === "processing"
  ) {
    const banking = status === "processing";
    return (
      <section
        className="cashResult cashPending"
        role="status"
        aria-live="polite"
      >
        <ResultMark state="waiting" from={data.Asset} to="NGN" />
        <h3>
          {banking
            ? "Sending to your bank"
            : waiting
              ? "Confirming payment"
              : "Processing payout"}
        </h3>
        {Number(data.ExpectedNgn) > 0 && (
          <strong>≈ {ngn(data.ExpectedNgn!)}</strong>
        )}
        <div className="cashSummary">
          <div>
            <span>Amount</span>
            <b>
              {data.Amount} {data.Asset}
            </b>
          </div>
          <div>
            <span>Recipient</span>
            <b>
              {data.AccountName}
              <small>•••• {data.AccountNumber.slice(-4)}</small>
            </b>
          </div>
        </div>
        <small>You can close this window. Don’t send again.</small>
      </section>
    );
  }
  if (waiting && !closed && !reported && payment) return <>{payment}</>;
  return (
    <>
      <b>
        {data.AccountName} · ••••{data.AccountNumber}
      </b>
      {waiting && !closed && !reported ? (
        <div className="coinBox">
          <small>Send once on {data.Chain.toUpperCase()}</small>
          <strong>
            {data.Amount} {data.Asset}
          </strong>
          <span className="coinAddress">{data.Address}</span>
          <button onClick={() => copy(data.Address, "Address")}>
            Copy address
          </button>
          {data.Memo && (
            <>
              <b>
                Required{" "}
                {data.Chain === "stellar" && data.Asset === "USDC" ? "ID " : ""}
                memo · {data.Memo}
              </b>
              <button onClick={() => copy(data.Memo, "Memo")}>Copy memo</button>
            </>
          )}
          {copied && <small role="status">{copied}</small>}
          <small>
            Send the exact amount before{" "}
            {new Date(data.ExpiresAt).toLocaleString()}. Rate may change.
          </small>
          <button className="pill" onClick={mark}>
            I’ve sent it
          </button>
          <button onClick={() => ask(true)}>Cancel unpaid payout</button>
        </div>
      ) : (
        <p role="status">
          {status === "success"
            ? "Waiting for confirmed bank amount"
            : data.refundReview
              ? "Refund under review."
              : waiting && closed
                ? "Deposit window closed. Don’t send funds."
                : status.replaceAll("_", " ")}
        </p>
      )}
      {done && (
        <button className="pill" onClick={finish}>
          Done
        </button>
      )}
    </>
  );
}
