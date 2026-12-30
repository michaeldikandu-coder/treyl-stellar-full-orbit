"use client";
import { TransferResult } from "./TransferResult";
import { useEffect, useState, useRef } from "react";
import type { NativeAccounts, unlockNativeAccounts } from "@treyl/chain/native";
import {
  prepareWithdrawal,
  recentWithdrawals,
  rememberBaseWithdrawal,
  confirmWithdrawal,
  explorer,
  type Review,
  type Withdrawal,
  type Confirmation,
} from "@treyl/chain/withdraw";

type Wallet = Parameters<typeof unlockNativeAccounts>[0];
const prefix = "treyl.withdraw.v1.";
export function save(record: Withdrawal) {
  localStorage.setItem(
    prefix + record.from + "." + record.hash,
    JSON.stringify(record),
  );
}
function load(accounts: NativeAccounts) {
  const rows: Withdrawal[] = [];
  for (const network of ["Stellar Mainnet", "Base Mainnet"] as const) {
    const from = accounts[network];
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix + from + ".")) continue;
      try {
        const row = JSON.parse(localStorage.getItem(key) ?? "null");
        if (
          row.network === network &&
          row.from === from &&
          key === prefix + from + "." + row.hash &&
          typeof row.amount === "string" &&
          typeof row.asset === "string" &&
          typeof row.to === "string" &&
          Number.isFinite(row.created) &&
          explorer(row)
        )
          rows.push(row);
      } catch {
        continue;
      }
    }
  }
  return rows.sort((a, b) => b.created - a.created);
}
function Receipt({
  row,
  owner,
  hidden,
  refresh,
}: {
  row: Withdrawal;
  owner: string;
  hidden: boolean;
  refresh?: () => void;
}) {
  const [result, set] = useState<Confirmation>();
  const [cycle, retry] = useState(0);
  const [checking, wait] = useState(true);
  const notify = useRef(refresh);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check(attempt: number) {
      try {
        const verified = await confirmWithdrawal(row, owner);
        if (stopped) return;
        set(verified);
        void rememberBaseWithdrawal(row).catch(() => {
          /* Recheck on the next history view. */
        });
        wait(false);
        notify.current?.();
      } catch {
        if (stopped) return;
        if (attempt < (notify.current ? 5 : 0))
          timer = setTimeout(() => check(attempt + 1), 4000);
        else wait(false);
      }
    }
    wait(true);
    void check(0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [row, owner, cycle]);
  if (refresh)
    return (
      <>
        <TransferResult
          state={
            result?.status === "Confirmed"
              ? "confirmed"
              : checking
                ? "waiting"
                : "review"
          }
          title={
            result?.status === "Confirmed"
              ? "Transfer sent"
              : result?.status === "Failed"
                ? "Transfer failed"
                : checking
                  ? "Confirming transfer"
                  : "Check transfer"
          }
          amount={row.amount + " " + row.asset}
          detail={
            row.network.split(" ")[0] +
            " · " +
            row.to.slice(0, 7) +
            "…" +
            row.to.slice(-5) +
            (result ? " · Fee " + result.paid : "")
          }
        />
        {!result && !checking && (
          <button className="pill" onClick={() => retry((n) => n + 1)}>
            Check status
          </button>
        )}
      </>
    );
  return (
    <div className="withdrawReceipt" aria-live="polite">
      <strong>
        {result?.status ??
          (checking
            ? "Checking transaction…"
            : "Unverified · Check before retrying")}
      </strong>
      <span>
        {hidden ? "••••" : row.amount + " " + row.asset} ·{" "}
        {row.network.split(" ")[0]}
      </span>
      {!hidden && (
        <small>
          To {row.to.slice(0, 7)}…{row.to.slice(-5)}
        </small>
      )}
      {result && (
        <small>
          {new Date(result.time).toLocaleString()}
          {!hidden && " · Fee " + result.paid}
        </small>
      )}

      {!result && !checking && (
        <button className="pill" onClick={() => retry((n) => n + 1)}>
          Check status
        </button>
      )}
    </div>
  );
}
export function WithdrawalHistory({
  accounts,
  hidden,
}: {
  accounts: NativeAccounts;
  hidden: boolean;
}) {
  const [rows, set] = useState<Withdrawal[]>([]);
  const [limit, more] = useState(5);
  const [partial, fail] = useState(false);
  const [syncing, sync] = useState(true);
  const [cycle, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(30000),
    ]);
    fail(false);
    sync(true);
    const records = new Map<string, Withdrawal>();
    const merge = (rows: Withdrawal[]) => {
      for (const row of rows) records.set(row.network + ":" + row.hash, row);
      set([...records.values()].sort((a, b) => b.created - a.created));
    };
    try {
      merge(load(accounts));
    } catch {
      merge([]);
      fail(true);
    }
    void Promise.all(
      (["Base Mainnet", "Stellar Mainnet"] as const).map(async (network) => {
        try {
          const found = await recentWithdrawals(
            network,
            accounts[network],
            signal,
          );
          if (controller.signal.aborted) return;
          merge(found);
          if (signal.aborted) fail(true);
          for (const row of found) save(row);
        } catch {
          if (!controller.signal.aborted) fail(true);
        }
      }),
    ).then(() => {
      if (!controller.signal.aborted) sync(false);
    });
    return () => controller.abort();
  }, [accounts, cycle]);
  if (!rows.length && !partial && !syncing) return null;
  return (
    <section className="panel withdrawal withdrawalHistory">
      <h3>Recent withdrawals</h3>
      {syncing ? (
        <small role="status">Syncing…</small>
      ) : partial ? (
        <button className="pill" onClick={() => retry((n) => n + 1)}>
          Partial history · Retry
        </button>
      ) : null}
      {rows.slice(0, limit).map((row) => (
        <Receipt
          key={row.hash}
          row={row}
          owner={accounts[row.network]}
          hidden={hidden}
        />
      ))}
      {rows.length > limit && (
        <button className="pill" onClick={() => more((n) => n + 5)}>
          Show more
        </button>
      )}
    </section>
  );
}

export default function Withdraw({
  wallet,
  network,
  from,
  stable,
  picker,
  block,
  refresh,
}: {
  wallet: Wallet;
  network: Withdrawal["network"];
  from: string;
  stable: boolean;
  picker: React.ReactNode;
  block: (busy: boolean) => void;
  refresh: () => void;
}) {
  const native = network === "Base Mainnet" ? "ETH" : "XLM";
  const asset = stable ? "USDC" : native;
  const [to, address] = useState(""),
    [amount, edit] = useState(""),
    [memo, note] = useState("");
  const [review, show] = useState<Review>();
  const [record, remember] = useState<Withdrawal>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const lock = useRef(false);
  async function submit() {
    if (lock.current) return;
    lock.current = true;
    block(true);
    wait(true);
    fail("");
    let saved = false;
    try {
      if (!review) {
        show(
          await prepareWithdrawal({
            network,
            asset,
            from,
            to: to.trim(),
            amount: amount.trim(),
            memo,
          }),
        );
      } else {
        await review.send(wallet, (row) => {
          save(row);
          saved = true;
          remember(row);
        });
      }
    } catch (e) {
      show(undefined);
      if (!saved) {
        const message = e instanceof Error ? e.message : "";
        fail(
          review
            ? "Couldn’t authorize or save. Review again."
            : /^(Invalid withdrawal addresses|Insufficient balance or fee budget|Invalid amount|Too many decimal places|Recipient requires a memo|Amount out of range)\.$/.test(
                  message,
                )
              ? message
              : "Couldn’t verify transfer. Check the network, account and balances.",
        );
      }
    } finally {
      wait(false);
      block(false);
      lock.current = false;
    }
  }
  if (record)
    return (
      <Receipt row={record} owner={from} hidden={false} refresh={refresh} />
    );
  return (
    <form
      className="withdrawal"
      onSubmit={(e) => {
        e.preventDefault();
        if (!review) void submit();
      }}
    >
      {review && <b>{network.split(" ")[0]}</b>}
      {review ? (
        <div className="withdrawReceipt">
          <strong>
            {review.request.amount} {asset}
          </strong>
          <span>To</span>
          <code>{review.request.to}</code>
          {memo && <span>Memo · {memo}</span>}
          <span>
            {native === "ETH" ? "Estimated fee incl. L1" : "Maximum fee"} ·{" "}
            {review.fee}
          </span>
          <button
            type="button"
            className="pill lime"
            disabled={busy}
            onClick={() => void submit()}
          >
            Sign and send {asset}
          </button>
          <button type="button" disabled={busy} onClick={() => show(undefined)}>
            Edit
          </button>
        </div>
      ) : (
        <>
          {picker}
          <label>
            Recipient address
            <input
              required
              disabled={busy}
              placeholder={native === "XLM" ? "G…" : "0x…"}
              value={to}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => address(e.target.value)}
            />
          </label>
          <label>
            {asset} amount
            <input
              required
              disabled={busy}
              placeholder="0.00"
              inputMode="decimal"
              value={amount}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          {native === "XLM" && (
            <label>
              Text memo (optional)
              <input
                disabled={busy}
                maxLength={28}
                value={memo}
                onChange={(e) => note(e.target.value)}
              />
            </label>
          )}
          <small>
            {stable && `Fees paid in ${native}. `}
            {native === "ETH"
              ? "Personal wallets only for ETH."
              : "Active accounts only."}
          </small>
          <button type="submit" className="pill" disabled={busy}>
            Review payment
          </button>
        </>
      )}
      {error && <small role="alert">{error}</small>}
    </form>
  );
}
