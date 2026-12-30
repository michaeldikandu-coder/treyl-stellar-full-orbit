"use client";

import { matchesCashBudget, preparePayout } from "@treyl/chain/payout";
import { estimateNaira, fitsCashBudget } from "@treyl/chain/cash-conversion";
import {
  CashIssue,
  WalletPayment,
  sendReviewedPayout,
  CoinDeposit,
  CoinPayout,
  type CoinDetails,
  type SourceCoin,
  ngn,
} from "@treyl/ui/CoinPayout";
import { CashSource } from "@treyl/ui/CashSource";
import { CashOut, type CashWallet } from "@treyl/ui/CashOut";
import {
  AddMoneyPanel,
  WalletCredit,
  type ContinueUSDC,
} from "@treyl/ui/Exchange";
import { BankAccess } from "@treyl/ui/BankAccess";
import { bankProof } from "./passkey";
import type { PasskeyKeypair } from "@mysten/sui/keypairs/passkey";
import { BankPicker, bankName, type Bank } from "@treyl/ui/BankPicker";
import { useState, useEffect } from "react";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";

type Direction = "Add money" | "Cash out";

export function BankActions({
  open,
}: {
  open: (direction: Direction) => void;
}) {
  return (
    <div className="bankActions" role="group" aria-label="Bank transfers">
      <button onClick={() => open("Add money")}>
        <ArrowDownLeft size={18} />
        Add money
      </button>
      <button onClick={() => open("Cash out")}>
        <ArrowUpRight size={18} />
        Cash out
      </button>
    </div>
  );
}

type Rate = { Rate: number; FeeBps: number; MinNgn: number; MaxNgn: number };

type Details = Partial<CoinDetails> & {
  Wallet?: string;
  FundingHash?: string;
  FundingFrom?: string;
  amountNgn: number;
  Bank: string;
  AccountNumber: string;
  AccountName: string;
  Amount: string;
  Address: string;
  Memo: string;
  Fee: string;
  ExpiresAt: string;
};
type Receipt = {
  status: string;
  details: Details | null;
  unfunded?: boolean;
  windowClosed?: boolean;
  checkDelayed?: boolean;
};
class CoinRefusal extends Error {}
class PayoutConflict extends Error {}
class SessionExpired extends Error {}
function publicBank<T>(action: string, body?: object) {
  return request<T>("", action, body);
}
async function request<T>(
  token: string,
  action: string,
  body: object = {},
  reconcile = false,
): Promise<T> {
  const res = await fetch("/api/v1/bank/" + action, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "X-Treyl-Bank": token } : {}),
      ...(reconcile ? { "X-Treyl-Reconcile": "1" } : {}),
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (
    res.status === 400 &&
    (action === "payout-quote" || action === "payouts")
  ) {
    const reason = await res.json().catch(() => null);
    if (
      ["unsupported_asset", "below_minimum", "payout_limit"].includes(
        reason?.code,
      ) &&
      typeof reason?.error === "string"
    )
      throw new CoinRefusal(reason.error);
    throw Error("Check the payout coin, amount and refund address.");
  }
  if (
    res.status === 422 &&
    (action === "payout-quote" || (action === "payouts" && "from" in body))
  )
    throw new CoinRefusal(
      "Check this coin, amount and refund address on the selected network.",
    );
  if (action === "init" && [404, 503].includes(res.status))
    throw Error("Bank service unavailable on this site. Try again later.");
  if (action === "init" && res.status === 403)
    throw Error(
      "Open Treyl at the configured wallet address to access bank transfers.",
    );
  if (!res.ok && (action === "challenge" || action === "authenticate")) {
    throw Error(
      res.status === 503
        ? "Bank verification is temporarily unavailable."
        : "Couldn’t confirm this wallet. Use its original passkey.",
    );
  }
  if (action === "orders" && res.status === 422) {
    const reason = await res.json().catch(() => null);
    throw Error(
      typeof reason?.error === "string"
        ? reason.error
        : "Unable to verify this deposit. Do not pay.",
    );
  }
  if (res.status === 401)
    throw new SessionExpired(
      "Bank session expired. Close and reopen this screen.",
    );
  if (action === "verify" && res.status === 409)
    throw Error(
      "Verification already submitted. Check the status before trying again.",
    );
  if (res.status === 410)
    throw Error(
      "Payment window closed. Do not send money. Reopen Add money to check the order.",
    );
  if (action === "payouts" && res.status === 409 && "from" in body)
    throw new PayoutConflict(
      "The amount or recipient doesn’t match the pending payout.",
    );
  if (!res.ok && (action === "orders" || action === "payouts")) {
    const message =
      res.status === 409
        ? "Use the original transfer details."
        : res.status === 422
          ? "Check the amount and verified account details."
          : res.status === 429
            ? "Too many requests. Wait before retrying."
            : res.status === 503
              ? "Bank service temporarily unavailable. Retry this request later."
              : "Transfer instructions could not be verified. Reopen this request.";
    throw Error(message + " Do not send money until instructions appear.");
  }
  if (!res.ok && action === "verify")
    throw Error(
      res.status === 400
        ? "Some details aren’t in the right format. Check your email, phone and NIN."
        : res.status === 423
          ? "This NIN is already verified on another account or app that uses our naira partner. Contact support."
          : res.status === 422
            ? "Your NIN couldn’t be verified with these details. Enter your name as it appears on your NIN record."
            : res.status === 429
              ? "Too many attempts. Wait before trying again."
              : "Verification is temporarily unavailable. Your details may be fine. Try again in a minute.",
    );
  if (!res.ok && action === "convert")
    throw Error(
      res.status === 409
        ? "This conversion changed. Check its status."
        : res.status === 403
          ? "This conversion requires the original wallet."
          : "This conversion route is unavailable. Try again.",
    );
  if (!res.ok)
    throw Error(
      res.status === 422
        ? "Verification failed. Check the details."
        : res.status === 409
          ? "Details changed. Verify them again."
          : "Unable to confirm. Retry this request before starting another.",
    );
  return res.json();
}
export function BankTransfer({
  bankSession,
  beforePayoutClose,
  direction,
  initialUSDC,
  proceed,
  close,
  wallet,
  ...cash
}: CashWallet & {
  bankSession: { token: string; expires: number };
  beforePayoutClose: { current: (() => void) | null };
  direction: Direction;
  initialUSDC: string;
  proceed: ContinueUSDC;
  close: () => void;
  wallet: PasskeyKeypair;
}) {
  const owner = wallet.toSuiAddress();
  const [targetUSD, setTargetUSD] = useState("1");
  const [funding, funded] = useState("");
  const [token, authorize] = useState("");
  const [cashSession, setCashSession] = useState("");
  const [restore, setRestore] = useState(false);
  function cachedSession() {
    return Date.now() < bankSession.expires ? bankSession.token : "";
  }
  async function sessionRequest<T>(
    session: string,
    action: string,
    body: object = {},
    reconcile = false,
  ) {
    try {
      return await request<T>(session, action, body, reconcile);
    } catch (e) {
      if (e instanceof SessionExpired && session === bankSession.token) {
        bankSession.token = "";
        bankSession.expires = 0;
        setCashSession("");
      }
      throw e;
    }
  }
  function call<T>(action: string, body: object = {}, reconcile = false) {
    return sessionRequest<T>(
      token || cashSession || cachedSession(),
      action,
      body,
      reconcile,
    );
  }
  async function authenticate() {
    const current = cachedSession();
    if (current) return current;
    const fields = { public: wallet.getPublicKey().toBase64() };
    const nonce = await call<string>("challenge", fields);
    const proof = await bankProof(nonce, wallet);
    const session = await call<string>("authenticate", {
      ...fields,
      nonce,
      proof,
    });
    if (!/^[a-f0-9]{64}$/.test(session))
      throw Error("Could not confirm bank session.");
    bankSession.token = session;
    // Stay just inside the API's 15-minute lifetime. Reuse never extends it.
    bankSession.expires = Date.now() + 14 * 60 * 1000;
    return session;
  }
  async function privateCash<T>(action: string, body: object) {
    const session = await authenticate();
    setCashSession(session);
    return sessionRequest<T>(session, action, body);
  }
  function approve() {
    run(async () => {
      const session = await authenticate();
      load(true);
      enable(false);
      authorize(session);
    });
  }
  const deposit = direction === "Add money",
    kind = deposit ? "orders" : "payouts",
    storage = "treyl.bank." + kind + "." + owner;
  const [coinRetry, setCoinRetry] = useState("");
  const [rate, quote] = useState<Rate>(),
    [banks, list] = useState<Bank[]>([]),
    [verified, check] = useState(false),
    [pending, setPending] = useState(false),
    [amount, edit] = useState(""),
    [code, bank] = useState(""),
    [number, account] = useState(""),
    [holder, identify] = useState(""),
    [error, tell] = useState(""),
    [busy, wait] = useState(false),
    [review, prepare] = useState(""),
    [ref, select] = useState(""),
    [receipt, show] = useState<Receipt>(),
    [ready, enable] = useState(false),
    [loading, load] = useState(true);
  const directory = (
    <BankPicker
      banks={banks}
      value={code}
      onChange={(v) => {
        bank(v);
        identify("");
        tell("");
      }}
    />
  );
  const selectedBank = banks.find((b) => (b.Code || b.BankCode) === code);
  const min = rate?.MinNgn || 1000,
    max = Math.min(rate?.MaxNgn || 500000, 500000);
  const valid =
    /^[1-9]\d{0,5}$/.test(amount) &&
    Number(amount) >= min &&
    Number(amount) <= max;
  const [reported, markReported] = useState(false);
  const [checking, checkNow] = useState(false);
  const [pollCycle, recheck] = useState(0);
  const [delayed, delay] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const missingAccount = !deposit && (!code || !/^\d{10}$/.test(number));
  const [attempt, retry] = useState(0);
  const [availability, explain] = useState("");
  const [resume, reset] = useState(false);
  useEffect(() => {
    let active = true;
    async function init() {
      load(true);
      enable(false);
      explain("");
      let reason =
        "Unable to load the bank rate. Check your connection and try again.";
      try {
        const previous = localStorage.getItem(storage);
        const cached = cachedSession();
        if (previous && !resume && !token && cached) {
          authorize(cached);
          return;
        }
        if (!deposit && previous && !resume) {
          setRestore(!token);
          if (token) {
            markReported(
              localStorage.getItem(storage + ".reported") === previous,
            );
            funded(localStorage.getItem(storage + ".limit." + previous) ?? "");
            select(previous);
          }
          return;
        }
        if (deposit || (resume && !coinRetry)) {
          const r = await call<Rate>("init");
          if (!active) return;
          if (!Number.isFinite(r?.Rate) || r.Rate <= 0)
            throw Error("Invalid rate");
          quote(r);
        }
        setRestore(!!previous && !resume && !token);
        if (deposit && !token) return;
        if (previous && !resume && token) {
          markReported(
            localStorage.getItem(storage + ".reported") === previous,
          );
          select(previous);
          return;
        }
        reason = deposit
          ? "Couldn’t check your verification status."
          : "Couldn’t load the bank list.";
        if (deposit) {
          const v = await call<boolean | "pending">("customer");
          if (typeof v !== "boolean" && v !== "pending")
            throw Error("Customer status unavailable");
          if (active) {
            setPending(v === "pending");
            check(v === true);
            if (v === true && !resume && valid && !previous)
              startDeposit(amount);
          }
        } else {
          const v = await call<Bank[] | null>("banks");
          if (
            !Array.isArray(v) ||
            !v.length ||
            !v.every(
              (b) => b && (b.Code || b.BankCode) && (b.Name || b.BankName),
            )
          )
            throw Error("Bank list unavailable");
          if (active) list(v);
        }
        if (active) enable(true);
      } catch (e) {
        if (active)
          explain(
            e instanceof Error &&
              /^(Open Treyl|Bank service unavailable)/.test(e.message)
              ? e.message
              : reason,
          );
      } finally {
        if (active) load(false);
      }
    }
    init();
    return () => {
      active = false;
    };
  }, [deposit, storage, resume, attempt, token]);
  useEffect(() => {
    if (!ref || receipt?.status === "cancelled") return;
    let active = true;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const reconcile = deposit && attempts++ % 6 === 0;
      if (reconcile) checkNow(true);
      try {
        const r = await call<Receipt>("status", { ref }, reconcile);
        if (!active) return;
        if (
          !deposit &&
          r.status === "expired" &&
          r.unfunded === true &&
          !r.details &&
          localStorage.getItem(storage + ".coin." + ref) &&
          localStorage.getItem(storage + ".reported") !== ref
        ) {
          finish();
          retry((n) => n + 1);
          setCoinRetry("");
          show(undefined);
          select("");
          tell("");
          return;
        }
        if (
          !deposit &&
          r.status === "pending" &&
          !r.details &&
          localStorage.getItem(storage + ".coin." + ref)
        ) {
          setCoinRetry(ref);
          show(undefined);
          select("");
          reset(true);
          tell("");
          return;
        }
        if (reconcile) delay(!!r.checkDelayed);
        show((previous) =>
          previous?.status === "cancelled" ||
          (previous?.windowClosed && r.status === "pending")
            ? previous
            : r,
        );
        tell("");
        if (
          [
            "wallet_delivered",
            "settlement_review",
            "delivered",
            "cancelled",
            "success",
            "refunded",
            "failed",
          ].includes(r.status) ||
          (!deposit && r.status === "expired")
        )
          return;
      } catch (e) {
        if (!active) return;
        if (
          e instanceof Error &&
          e.message.startsWith("Bank session expired")
        ) {
          tell(e.message);
          return;
        }
        if (!deposit) {
          tell("We couldn’t confirm the payout. Don’t send again.");
          return;
        }
        if (reconcile) delay(true);
        tell("Couldn’t check the transfer. Don’t pay twice.");
      } finally {
        if (active) checkNow(false);
      }
      if (active) timer = setTimeout(poll, 10000);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [ref, deposit, token, pollCycle, receipt?.status === "cancelled"]);
  async function run(fn: () => Promise<void>) {
    wait(true);
    tell("");
    try {
      await fn();
    } catch (e) {
      tell(
        e instanceof DOMException
          ? "Passkey check canceled or unavailable."
          : e instanceof Error
            ? e.message
            : "Try again.",
      );
    } finally {
      wait(false);
    }
  }
  const data = receipt?.details;
  const refreshWallet = cash.refresh;
  useEffect(() => {
    if (receipt?.status === "wallet_delivered" && data?.Wallet === owner)
      refreshWallet();
  }, [receipt?.status, data?.Wallet, owner]);
  const direct = !!data && data.Wallet === owner;
  const done = [
    "wallet_delivered",
    "settlement_review",
    "delivered",
    "cancelled",
    "success",
    "refunded",
    "expired",
    "failed",
  ].includes(receipt?.status || "");
  const expiry = Date.parse(data?.ExpiresAt ?? "");
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (
      !Number.isFinite(expiry) ||
      now >= expiry ||
      done ||
      receipt?.windowClosed
    )
      return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.min(2147483647, Math.max(0, expiry - Date.now())),
    );
    return () => clearTimeout(timer);
  }, [expiry, done, receipt?.windowClosed, now]);
  const closed = !done && (receipt?.windowClosed || expiry <= Date.now());
  const awaiting = ["pending", "awaiting_payment", "awaiting_deposit"].includes(
    receipt?.status ?? "",
  );
  const [cancelPrompt, askCancel] = useState(false);
  useEffect(() => {
    if (deposit) return;
    if (error) return;
    if (busy) beforePayoutClose.current = () => {};
    else if (
      data?.Chain &&
      !data.FundingHash &&
      awaiting &&
      !reported &&
      !closed
    )
      beforePayoutClose.current = () => askCancel(true);
    return () => {
      beforePayoutClose.current = null;
    };
  }, [
    beforePayoutClose,
    error,
    busy,
    deposit,
    data?.Chain,
    data?.FundingHash,
    awaiting,
    reported,
    closed,
  ]);
  const base = { bankCode: code, accountNumber: number };
  async function quoteCashOut(budget: string) {
    const payout = estimateNaira(budget, rate!.Rate);
    if (missingAccount || !selectedBank || payout < min || payout > max)
      throw Error("Check your amount and bank details.");
    const session = await authenticate();
    setCashSession(session);
    const name = await sessionRequest<string>(session, "holder", base);
    if (!name?.trim()) throw Error("Check your bank details.");
    if (localStorage.getItem(storage))
      throw Error("Check your previous payout first.");
    const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    localStorage.setItem(storage + ".limit." + id, budget);
    localStorage.setItem(storage, id);
    try {
      const details = await sessionRequest<Details>(session, "payouts", {
        ...base,
        amountNgn: payout,
        holder: name,
        ref: id,
      });
      show({ status: "pending", details });
    } catch {
      tell("Checking your existing request. Don’t submit again.");
    }
    funded(budget);
    edit(String(payout));
    identify(name);
    select(id);
  }
  async function createDeposit(ngn: string, existing?: string) {
    const previous = localStorage.getItem(storage);
    if (previous && !existing) {
      select(previous);
      markReported(localStorage.getItem(storage + ".reported") === previous);
      return;
    }
    if (existing && previous !== existing)
      throw Error("Reopen Add money to check the current deposit.");
    const id =
      existing ??
      Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
    // Persist before sending so a lost response can only retry the same order.
    localStorage.setItem(storage, id);
    prepare(id);
    const details = await call<Details>("orders", {
      ref: id,
      amountNgn: Number(ngn),
    });
    show({ status: "pending", details });
    select(id);
  }
  function startDeposit(ngn: string, existing?: string) {
    void run(() => createDeposit(ngn, existing));
  }
  function confirm() {
    setAttempted(true);
    if (!ready || !valid || missingAccount || busy) return;
    if (deposit) {
      const existing = localStorage.getItem(storage);
      if (existing) startDeposit(amount, existing);
      else tell("Reopen Add money to check the current deposit.");
      return;
    }
    run(async () => {
      identify(await privateCash<string>("holder", base));
      prepare(
        localStorage.getItem(storage) ||
          Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
            b.toString(16).padStart(2, "0"),
          ).join(""),
      );
    });
  }
  function submit() {
    run(async () => {
      if (!deposit && funding)
        localStorage.setItem(storage + ".limit." + review, funding);
      localStorage.setItem(storage, review);
      const details = await call<Details>(kind, {
        ...base,
        amountNgn: Number(amount),
        holder,
        ref: review,
      });
      show({ status: "pending", details });
      select(review);
    });
  }
  const [signing, setSigning] = useState("");
  async function claimPayout(
    id: string,
    expected: Details,
    hash: string,
    from: string,
    session: string,
  ) {
    if (
      localStorage.getItem(storage) !== id ||
      localStorage.getItem(storage + ".reported") === id
    )
      throw Error("Check payment status.");
    localStorage.setItem(storage + ".reported", id);
    markReported(true);
    const saved = await sessionRequest<string>(session, "fund-payout", {
      ref: id,
      expected,
      fundingHash: hash,
      fundingFrom: from,
    });
    if (saved !== hash) throw Error("Unconfirmed payment.");
  }
  function openCoin(from: SourceCoin, minimum: number) {
    run(async () => {
      const session = await authenticate();
      setCashSession(session);
      const recipient = await sessionRequest<string>(session, "holder", base);
      if (!recipient?.trim()) throw Error("Check bank details.");
      const id =
        coinRetry ||
        Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join("");
      const prior = localStorage.getItem(storage);
      if (prior && prior !== coinRetry)
        throw Error("Reopen Cash out to check the existing request.");
      localStorage.setItem(storage + ".coin." + id, "1");
      localStorage.setItem(storage, id);
      let fresh: Details | undefined;
      try {
        const details = await sessionRequest<Details>(session, "payouts", {
          ...base,
          holder: recipient,
          ref: id,
          from,
        });
        if (details.Chain !== from.chain || details.Asset !== from.asset)
          throw Error("Payout mismatch");
        if (
          !coinRetry &&
          matchesCashBudget(from, details as CoinDetails) &&
          details.WalletFunding &&
          !details.FundingHash &&
          details.AccountName === recipient &&
          details.AccountNumber === base.accountNumber.slice(-4) &&
          minimum > 0 &&
          Number(details.ExpectedNgn) >= minimum
        )
          fresh = details;
        show({ status: "pending", details });
      } catch (e) {
        if (e instanceof CoinRefusal && !coinRetry) {
          if (localStorage.getItem(storage) === id)
            localStorage.removeItem(storage);
          localStorage.removeItem(storage + ".coin." + id);
          setCoinRetry("");
          throw e;
        }
        // Keep the form mounted until the server has actual payout instructions.
        // A lost response must never allocate a second payout reference.
        setCoinRetry(id);
        const existing = await sessionRequest<Receipt>(session, "status", {
          ref: id,
        }).catch(() => null);
        if (
          existing?.status === "expired" &&
          existing.unfunded === true &&
          !existing.details &&
          localStorage.getItem(storage + ".reported") !== id
        ) {
          clearRequest(id);
          setCoinRetry("");
          throw Error("The previous payout expired. Start a new cash out.");
        }
        if (!existing?.details?.Chain) {
          if (e instanceof PayoutConflict || e instanceof CoinRefusal) throw e;
          throw Error("Payout unconfirmed. Don’t send funds.");
        }
        show(existing);
      }
      // Only this explicit submit can start signing. Never sign on mount, retry or status recovery.
      if (fresh) {
        try {
          const accounts =
            from.chain === "sui"
              ? undefined
              : (cash.accounts ??
                cash.balanceAccounts ??
                (await (
                  await import("@treyl/chain/native")
                ).unlockNativeAccounts(wallet)));
          const review = await preparePayout(
            fresh as CoinDetails,
            owner,
            accounts,
          );
          setSigning(
            recipient +
              " · " +
              fresh.Amount +
              " " +
              fresh.Asset +
              " · Fee " +
              review.fee,
          );
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
          if (document.hidden || localStorage.getItem(storage) !== id)
            throw Error("Payment interrupted.");
          const expected = fresh;
          await sendReviewedPayout(review, wallet, (hash, sender) =>
            claimPayout(id, expected, hash, sender, session),
          );
          cash.refresh();
        } catch {
          // The existing order remains available after an interrupted passkey or fee check.
          // An attempted broadcast is locked by the claim and goes to status tracking.
        } finally {
          setSigning("");
        }
      }
      select(id);
    });
  }
  function finish() {
    clearRequest(ref);
  }
  function clearRequest(id: string) {
    if (localStorage.getItem(storage) === id) {
      localStorage.removeItem(storage);
      localStorage.removeItem(storage + ".reported");
      localStorage.removeItem(storage + ".limit." + id);
      localStorage.removeItem(storage + ".coin." + id);
    }
  }
  useEffect(() => {
    if (
      !deposit &&
      data?.Chain &&
      (receipt?.status === "cancelled" ||
        (receipt?.status === "success" && Number(data.paidNgn) > 0))
    )
      finish();
  }, [deposit, ref, data, receipt?.status]);
  if (!deposit && ref && error && !done) {
    const expired = error.startsWith("Bank session expired");
    return (
      <CashIssue
        uncertain
        title={expired ? "Session expired" : "Status unavailable"}
        message={error}
        action={expired ? "Close" : "Check status"}
        onAction={() => {
          if (expired) {
            close();
            return;
          }
          tell("");
          askCancel(false);
          recheck((n) => n + 1);
        }}
      />
    );
  }
  if (!deposit && availability && !ref)
    return (
      <CashIssue
        title="Cash out unavailable"
        message={availability}
        action="Try again"
        onAction={() => {
          explain("");
          retry((n) => n + 1);
        }}
      />
    );
  if (!deposit && ref && data?.Chain && receipt)
    return (
      <>
        <CoinDeposit
          payment={
            data.WalletFunding && !data.FundingHash ? (
              <WalletPayment
                key={ref}
                {...cash}
                wallet={wallet}
                data={data as CoinDetails}
                block={(locked) => {
                  wait(locked);
                  cash.block(locked);
                }}
                cancel={() => askCancel(true)}
                claim={(hash, from) =>
                  claimPayout(
                    ref,
                    data,
                    hash,
                    from,
                    token || cashSession || cachedSession(),
                  )
                }
              />
            ) : undefined
          }
          data={data as CoinDetails}
          confirm={cancelPrompt}
          ask={askCancel}
          keep={close}
          status={receipt.status}
          reported={reported || !!data.FundingHash}
          closed={!!closed}
          done={done}
          busy={busy}
          mark={() => {
            localStorage.setItem(storage + ".reported", ref);
            markReported(true);
          }}
          cancel={() =>
            run(async () => {
              if ((await call<boolean>("cancel-payout", { ref })) !== true)
                throw Error("Cancellation unconfirmed. Check status.");
              askCancel(false);
              show({ status: "cancelled", details: data });
            })
          }
          finish={() => {
            finish();
            close();
          }}
        />
      </>
    );
  if (
    !deposit &&
    !ref &&
    !restore &&
    !funding &&
    (!resume || coinRetry) &&
    !availability
  )
    return (
      <>
        <CoinPayout
          signing={signing}
          failure={error}
          dismiss={() => tell("")}
          viewAccounts={cash.balanceAccounts}
          request={publicBank}
          initial={initialUSDC}
          owner={owner}
          accounts={
            cash.accounts?.["Sui Mainnet"] === owner ? cash.accounts : undefined
          }
          unlock={() =>
            run(async () => {
              const { unlockNativeAccounts } =
                await import("@treyl/chain/native");
              cash.setAccounts(await unlockNativeAccounts(wallet));
            })
          }
          directory={directory}
          bankReady={ready && !!selectedBank}
          number={number}
          setNumber={(v) => {
            account(v);
            identify("");
            tell("");
          }}
          busy={busy}
          open={openCoin}
        />
      </>
    );
  if (!deposit && error)
    return (
      <CashIssue
        title="Cash out unavailable"
        message={error}
        action="Back"
        onAction={() => tell("")}
      />
    );
  if (
    deposit &&
    receipt?.status === "wallet_delivered" &&
    data?.Wallet === owner &&
    data.Amount
  ) {
    return (
      <>
        <WalletCredit
          value={data.Amount}
          proceed={(action, value) => {
            finish();
            proceed(action, value);
          }}
        />
        <button
          onClick={() => {
            finish();
            close();
          }}
        >
          Done
        </button>
      </>
    );
  }
  if (
    deposit &&
    !availability &&
    !restore &&
    !ref &&
    !review &&
    !resume &&
    (!token || loading || (verified && ready))
  )
    return (
      <>
        <AddMoneyPanel
          initial={targetUSD}
          close={close}
          rate={rate?.Rate}
          fee={rate?.FeeBps ?? 0}
          min={min}
          max={max}
          busy={busy || (!!token && loading)}
          next={(ngn, usd) => {
            setTargetUSD(usd);
            edit(ngn);
            if (!token) approve();
            else startDeposit(ngn);
          }}
        />
        {error && <small role="alert">{error}</small>}
      </>
    );
  return (
    <>
      {deposit && ref && data && !direct && awaiting && (
        <small role="alert">
          Wallet destination unverified. Don’t pay. Check status if already
          paid.
        </small>
      )}
      {!token && ((rate && deposit) || restore) ? (
        <>
          {!deposit && banks.length > 0 && directory}
          <BankAccess busy={busy} approve={approve} />
        </>
      ) : ref ? (
        <>
          <b role="status">
            {!deposit && awaiting && data
              ? null
              : deposit && awaiting
                ? reported
                  ? "Waiting for bank confirmation"
                  : "Awaiting bank confirmation"
                : deposit &&
                    ["processing", "received"].includes(receipt?.status ?? "")
                  ? "Transfer processing"
                  : receipt?.status === "wallet_delivered" && direct
                    ? "USDC received in your wallet"
                    : receipt?.status === "delivered" ||
                        receipt?.status === "settlement_review"
                      ? "Received by Treyl · Wallet credit needs review"
                      : receipt?.status === "success"
                        ? "Bank payout successful"
                        : receipt?.status.replaceAll("_", " ") ||
                          "Checking transfer…"}
          </b>
          {data && (
            <>
              {!deposit && awaiting && !closed ? (
                <div className="cashEstimate">
                  <small>Bank receives</small>
                  <strong>₦{data.amountNgn.toLocaleString("en-NG")}</strong>
                </div>
              ) : (
                <p>
                  {receipt?.status === "success"
                    ? data.paidNgn
                      ? ngn(data.paidNgn)
                      : "Amount unavailable"
                    : ngn(data.amountNgn)}
                </p>
              )}
              {!done &&
                !closed &&
                awaiting &&
                !reported &&
                (!deposit || direct) && (
                  <>
                    {deposit ? (
                      <div className="bankQuote">
                        <b>Send the exact naira amount once</b>
                        <span>
                          {data.Bank} · {data.AccountNumber}
                        </span>
                        <span>{data.AccountName}</span>
                      </div>
                    ) : funding &&
                      !data.FundingHash &&
                      !fitsCashBudget(data.Amount, funding) ? (
                      <>
                        <small role="alert">
                          ₦{data.amountNgn.toLocaleString("en-NG")} costs{" "}
                          {data.Amount} USDC with fees. Your limit is {funding}{" "}
                          USDC.
                        </small>
                        <button
                          className="pill"
                          onClick={() => {
                            if (localStorage.getItem(storage) !== ref) return;
                            localStorage.removeItem(storage);
                            localStorage.removeItem(storage + ".limit." + ref);
                            localStorage.removeItem(storage + ".coin." + ref);
                            select("");
                            show(undefined);
                            prepare("");
                            edit("");
                            retry((n) => n + 1);
                          }}
                        >
                          Choose a lower amount
                        </button>
                      </>
                    ) : (
                      <CashOut
                        key={[
                          ref,
                          data.Address,
                          data.Memo,
                          data.Amount,
                          data.Fee,
                          data.ExpiresAt,
                          data.AccountName,
                          data.AccountNumber,
                        ].join("/")}
                        {...cash}
                        wallet={wallet}
                        quote={data}
                        claim={(row) =>
                          call<string>("fund-payout", {
                            ref,
                            expected: data,
                            fundingHash: row.hash,
                            fundingFrom: row.from,
                          })
                        }
                      />
                    )}
                    <small>
                      Expires {new Date(data.ExpiresAt).toLocaleString()}
                    </small>
                  </>
                )}
            </>
          )}
          {deposit &&
            receipt &&
            (awaiting ||
              ["processing", "received", "expired"].includes(
                receipt.status,
              )) && (
              <>
                {reported && awaiting && (
                  <small>Keep your bank receipt. Don’t send again.</small>
                )}
                {delayed && (
                  <small role="status">
                    Bank confirmation delayed. Don’t pay again.
                  </small>
                )}
                <button
                  className="pill"
                  disabled={checking}
                  onClick={() => {
                    if (awaiting && !closed && direct) {
                      markReported(true);
                      try {
                        localStorage.setItem(storage + ".reported", ref);
                      } catch {
                        /* Keep the current screen in tracking mode. */
                      }
                    }
                    recheck((n) => n + 1);
                  }}
                >
                  {checking
                    ? "Checking…"
                    : awaiting && !closed && direct && !reported
                      ? "I’ve paid · Check status"
                      : "Check status"}
                </button>
              </>
            )}
          {closed && awaiting && !reported && (
            <>
              <p role="alert">
                Payment window closed. If you paid, keep your bank receipt and
                don’t send again.
              </p>
              {awaiting &&
                !data?.FundingHash &&
                (archiving ? (
                  <>
                    <p>
                      Only archive if you haven’t sent money. This clears the
                      request on this device. It won’t cancel a bank transfer or
                      issue a refund.
                    </p>
                    <button
                      className="pill"
                      onClick={() => {
                        if (localStorage.getItem(storage) !== ref) {
                          tell(
                            "The request changed. Close and reopen this screen.",
                          );
                          return;
                        }
                        localStorage.setItem(storage + ".closed." + ref, ref);
                        localStorage.removeItem(storage);
                        location.reload();
                      }}
                    >
                      I didn’t pay · Archive request
                    </button>
                    <button onClick={() => setArchiving(false)}>
                      Keep tracking
                    </button>
                  </>
                ) : (
                  <button className="pill" onClick={() => setArchiving(true)}>
                    Archive unpaid request
                  </button>
                ))}
            </>
          )}
          {!receipt?.windowClosed &&
            !data &&
            (error || receipt?.status === "pending") && (
              <button
                onClick={() => {
                  if (
                    !deposit &&
                    localStorage.getItem(storage + ".coin." + ref)
                  )
                    setCoinRetry(ref);
                  show(undefined);
                  select("");
                  reset(true);
                  tell("");
                }}
              >
                {deposit
                  ? "Recover deposit instructions"
                  : "Retry original details"}
              </button>
            )}
          {deposit &&
            (receipt?.status === "settlement_review" ||
              receipt?.status === "delivered") && (
              <small>Keep your receipt. Don’t pay again.</small>
            )}
          {done && (
            <button
              onClick={() => {
                finish();
                close();
              }}
            >
              Finish
            </button>
          )}
        </>
      ) : (
        <>
          {!ready && !(loading && !deposit && !funding && !resume) ? (
            loading ? (
              <small role="status">Loading…</small>
            ) : (
              <>
                <p role="alert">{availability}</p>
                <button className="pill" onClick={() => retry((n) => n + 1)}>
                  Try again
                </button>
              </>
            )
          ) : !deposit && !funding && !resume ? (
            <CashSource
              close={close}
              onArchive={close}
              initialUSDC={initialUSDC}
              {...cash}
              wallet={wallet}
              rate={rate?.Rate ?? 0}
              minimumNgn={min}
              directory={directory}
              number={number}
              setNumber={(v) => {
                account(v);
                identify("");
                tell("");
              }}
              bankReady={ready && !!selectedBank}
              maximumNgn={max}
              proceed={quoteCashOut}
              sessionReady={!!cachedSession()}
              startSession={async () => setCashSession(await authenticate())}
              convert={(conversion) => privateCash("convert", { conversion })}
            />
          ) : deposit && pending ? (
            <>
              <p role="status">
                Verification submitted. We haven’t received approval yet. Check
                again later or contact support before resubmitting.
              </p>
              <button className="pill" onClick={() => retry((n) => n + 1)}>
                Check status
              </button>
            </>
          ) : deposit && !verified ? (
            <form
              className="bankQuote"
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                run(async () => {
                  const values = Object.fromEntries(new FormData(form));
                  const phone = String(values.phone).replace(/[\s().-]/g, "");
                  if (!/^(\+?234|0)[789][01]\d{8}$/.test(phone))
                    throw Error(
                      "Enter a Nigerian mobile number, like 08012345678.",
                    );
                  if (!/^\d{11}$/.test(String(values.nin)))
                    throw Error("Enter the 11 digits of your NIN.");
                  // Keep the other fields for a retry, but never the NIN.
                  const nin = form.elements.namedItem("nin");
                  if (nin instanceof HTMLInputElement) nin.value = "";
                  const ok = await call<boolean>("verify", {
                    ...values,
                    phone,
                  });
                  setPending(ok !== true);
                  check(ok === true);
                  if (ok === true && valid && !resume)
                    await createDeposit(amount);
                });
              }}
            >
              <b>Verify your identity</b>
              <small>
                Already verified? Try your original passkey or contact support.
              </small>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  authorize("");
                  tell("");
                }}
              >
                Back to wallet options
              </button>
              {["firstName", "lastName", "email", "phone", "nin"].map(
                (n, i) => (
                  <label key={n}>
                    {["First name", "Last name", "Email", "Phone", "NIN"][i]}
                    <input
                      name={n}
                      required
                      type={
                        n === "email"
                          ? "email"
                          : n === "nin"
                            ? "password"
                            : n === "phone"
                              ? "tel"
                              : "text"
                      }
                      inputMode={n === "nin" ? "numeric" : undefined}
                      autoComplete="off"
                      maxLength={
                        n === "nin" ? 11 : n.endsWith("Name") ? 60 : 100
                      }
                    />
                  </label>
                ),
              )}
              <small>
                Your NIN is sent for verification and is never stored by Treyl.
              </small>
              <button className="pill" disabled={busy}>
                Verify identity
              </button>
            </form>
          ) : deposit && review ? (
            busy ? null : (
              <button
                className="pill"
                onClick={() => startDeposit(amount, review)}
              >
                Check existing deposit
              </button>
            )
          ) : review ? (
            <>
              <b>Pay out ₦{Number(amount).toLocaleString("en-NG")}</b>
              <p>
                {selectedBank && bankName(selectedBank)} · {holder} · {number}
              </p>
              <button className="pill" disabled={busy} onClick={submit}>
                Get cash-out quote
              </button>
              {!localStorage.getItem(storage) && (
                <button disabled={busy} onClick={() => prepare("")}>
                  Edit
                </button>
              )}
            </>
          ) : (
            <>
              {!deposit && funding && (
                <button className="row" onClick={() => funded("")}>
                  <b>{funding} Stellar USDC</b>Change
                </button>
              )}
              {deposit ? (
                <label>
                  Original amount in NGN
                  <input
                    inputMode="numeric"
                    value={amount}
                    onChange={(e) => edit(e.target.value)}
                  />
                </label>
              ) : (
                <label>
                  Bank receives · NGN
                  <input
                    inputMode="numeric"
                    placeholder="0"
                    value={amount}
                    maxLength={6}
                    onChange={(e) => edit(e.target.value)}
                  />
                </label>
              )}
              {(amount || attempted) && !valid && (
                <small role="alert">
                  Enter whole naira from ₦{min} to ₦{max}.
                </small>
              )}
              {!deposit && ready && (
                <>
                  {directory}
                  <label>
                    Account number
                    <input
                      value={number}
                      inputMode="numeric"
                      maxLength={10}
                      onChange={(e) => account(e.target.value)}
                    />
                  </label>
                </>
              )}
              {deposit && rate && (
                <small>
                  ₦{rate.Rate.toLocaleString("en-NG")} / USDC
                  {rate.FeeBps != null &&
                    " · " + rate.FeeBps / 100 + "% collection fee"}
                </small>
              )}
              <button
                className="pill"
                disabled={busy || missingAccount}
                onClick={confirm}
              >
                {deposit ? "Recover deposit instructions" : "Verify account"}
              </button>
            </>
          )}
        </>
      )}
      {deposit && error && <p role="alert">{error}</p>}
      {busy && <small role="status">Checking…</small>}
    </>
  );
}
