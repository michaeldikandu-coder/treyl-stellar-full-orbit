"use client";
import { TransferResult } from "./TransferResult";
import { rememberSwap } from "./ServiceHistory";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronRight, Fingerprint } from "lucide-react";
import {
  nativeBalance,
  unlockNativeAccounts,
  type NativeNetwork,
  type NativeBalance,
} from "@treyl/chain/native";
import {
  estimateNaira,
  parseSource,
  sources,
  reviewConversion,
  checkConversion,
  type Source,
  type Pending,
  type Convert,
  type ConversionReview,
} from "@treyl/chain/cash-conversion";
import { estimateXlmUSDC } from "@treyl/chain/withdraw";
import { totalUSDC } from "@treyl/chain/portfolio";
import { MoneyPanel, DollarInput, NairaOutput } from "./MoneyPanel";
import { AssetIcon } from "./AssetIcon";
import { nativeUnits } from "./MainnetWallets";
import type { CashWallet } from "./CashOut";

export function CashSource({
  onArchive,
  wallet,
  initialUSDC,
  close,
  accounts,
  balanceAccounts = accounts,
  setAccounts,
  block,
  refresh,
  convert,
  proceed,
  rate,
  minimumNgn,
  directory,
  number,
  setNumber,
  bankReady,
  maximumNgn,
  sessionReady,
  startSession,
}: CashWallet & {
  onArchive: () => void;
  initialUSDC: string;
  close: () => void;
  convert: Convert;
  proceed: (amount: string) => Promise<void>;
  number: string;
  setNumber: (value: string) => void;
  bankReady: boolean;
  maximumNgn: number;
  rate: number;
  minimumNgn: number;
  directory: React.ReactNode;
  sessionReady: boolean;
  startSession: () => Promise<void>;
}) {
  const owner = wallet.toSuiAddress();
  const key = "treyl.cash.convert.v1." + owner;
  const [selection, choose] = useState<Source | undefined>(
    initialUSDC
      ? sources.find((s) => s.chain === "sui" && s.asset === "USDC")
      : undefined,
  );
  const [amount, edit] = useState(initialUSDC || "1");
  const [balances, show] = useState<
    Partial<Record<NativeNetwork, NativeBalance | null>>
  >({});
  const [expanded, expand] = useState(false);
  const [more, showMore] = useState(false);
  const stablecoins = sources.filter((s) => s.asset === "USDC");
  const source = more
    ? undefined
    : (selection ??
      stablecoins.find(
        (s) => (balances[`${s.name} Mainnet`]?.usdc ?? 0n) > 0n,
      ) ??
      stablecoins[0]);
  const sui = balances["Sui Mainnet"],
    base = balances["Base Mainnet"];
  const total = totalUSDC(
    sui && sui.usdc,
    balances["Stellar Mainnet"],
    base && base.usdc,
  );
  const [review, prepare] = useState<ConversionReview>();
  const [pending, track] = useState<Pending>();
  const [received, credit] = useState("");
  const [error, tell] = useState("");
  const [archive, askArchive] = useState(false);
  const [busy, wait] = useState(false);
  const [loaded, ready] = useState(false);
  const [cycle, retry] = useState(0);
  const [preview, setPreview] = useState<{
    amount: string;
    value: number | null;
  }>();
  const xlm = source?.asset === "XLM";
  const stable = source?.asset === "USDC";
  const direct = stable && source.chain === "stellar";
  const validUSDC =
    stable &&
    /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(amount) &&
    /[1-9]/.test(amount);
  const availableUSD = stable
    ? balances[`${source.name} Mainnet`]?.usdc
    : undefined;
  const missingAddress = stable && source.chain !== "sui" && !balanceAccounts;
  const readFailed = stable && balances[`${source.name} Mainnet`] === null;
  const insufficient =
    validUSDC &&
    (availableUSD === null ||
      (availableUSD !== undefined &&
        parseSource(source, amount) > availableUSD));
  const estimate = !rate
    ? undefined
    : validUSDC
      ? estimateNaira(amount, rate)
      : xlm && preview?.amount === amount
        ? preview.value
        : undefined;
  useEffect(() => {
    if (!rate || !xlm || !amount || pending || review) return;
    let active = true;
    setPreview(undefined);
    const timer = setTimeout(() => {
      estimateXlmUSDC(amount)
        .then((v) => estimateNaira(v, rate))
        .then((value) => {
          if (active) setPreview({ amount, value });
        })
        .catch(() => {
          if (active) setPreview({ amount, value: null });
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [xlm, amount, rate, pending, review, cycle]);
  const lock = useRef(false);
  const lookup = useRef(convert);
  lookup.current = convert;
  useEffect(() => {
    try {
      const stored = localStorage.getItem(key);
      if (stored) {
        const row = JSON.parse(stored);
        if (
          !row?.intent ||
          typeof row.hash !== "string" ||
          !sources.some(
            (s) => s.asset === row.intent.asset && s.chain === row.intent.chain,
          )
        )
          throw Error();
        track(row);
      }
      ready(true);
    } catch {
      tell("Check browser storage before converting.");
    }
  }, [key]);
  useEffect(() => {
    show({});
    const controller = new AbortController();
    for (const network of [
      "Sui Mainnet",
      "Stellar Mainnet",
      "Base Mainnet",
    ] as const) {
      const address =
        network === "Sui Mainnet" ? owner : balanceAccounts?.[network];
      if (!address) continue;
      nativeBalance(
        network,
        address,
        AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
      )
        .catch(() => null)
        .then((v) => {
          if (!controller.signal.aborted)
            show((old) => ({ ...old, [network]: v }));
        });
    }
    return () => controller.abort();
  }, [owner, balanceAccounts, cycle]);
  useEffect(() => {
    const addresses =
      accounts ??
      (pending?.intent.chain === "stellar" ? balanceAccounts : undefined);
    if (
      !pending ||
      !addresses ||
      received ||
      (pending.intent.chain !== "stellar" && !sessionReady)
    )
      return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll(row: Pending, addresses: NonNullable<typeof accounts>) {
      try {
        const result = await checkConversion(row, addresses, lookup.current);
        if (!active) return;
        tell("");
        if (result) {
          credit(result);
          return;
        }
      } catch (e) {
        if (!active) return;
        tell(
          e instanceof Error &&
            /^Conversion (failed|refunded|incomplete|expired|cancelled)/.test(
              e.message,
            )
            ? e.message
            : e instanceof Error && e.message.startsWith("Bank session expired")
              ? e.message
              : "Checking delivery. Don’t send again.",
        );
      }
      timer = setTimeout(() => poll(row, addresses), 12000);
    }
    void poll(pending, addresses);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [accounts, balanceAccounts, sessionReady, pending, cycle, received]);
  useEffect(() => {
    if (!pending) return;
    rememberSwap(owner, {
      ID: "swap:" + pending.hash,
      Kind: "swap",
      Timestamp: new Date().toISOString(),
      Hash: pending.hash,
      State: received
        ? "Completed"
        : error.startsWith("Conversion ")
          ? "Needs review"
          : "Pending",
      Asset: pending.intent.asset,
      Value: pending.intent.amount,
      output: received ? received + " USDC" : undefined,
    });
  }, [owner, pending, received, error]);
  function available(s: Source) {
    const b = balances[`${s.name} Mainnet`];
    if (!b) return b === null ? "Unavailable" : accounts ? "…" : "";
    if (!b.active) return "Inactive";
    const n = s.asset === "USDC" ? b.usdc : b.native;
    return n === null ? "Enable USDC" : nativeUnits(n, s.decimals);
  }
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    wait(true);
    block(true);
    tell("");
    try {
      await fn();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      tell(
        /^(Sui network unavailable|Sui couldn’t verify|Sui rejected|Leave enough|Enter a|Activate Stellar|No XLM|Insufficient|Review expired|Not enough|Bank session expired|This conversion|Check your)/.test(
          msg,
        )
          ? msg
          : e instanceof DOMException
            ? "Passkey cancelled or unavailable."
            : direct || received
              ? "Couldn’t verify the bank details. Try again."
              : "Couldn’t verify the conversion. Try again.",
      );
    } finally {
      lock.current = false;
      wait(false);
      block(false);
    }
  }
  async function unlock() {
    const current = accounts ?? (await unlockNativeAccounts(wallet));
    if (current["Sui Mainnet"] !== owner) throw Error("Wallet mismatch");
    setAccounts(current);
    return current;
  }
  const detailsReady = bankReady && /^\d{10}$/.test(number);
  const details = (
    <fieldset className="cashDetails" disabled={busy}>
      {directory}
      <label>
        <span className="sr-only">Account number</span>
        <input
          value={number}
          placeholder="Account number (10 digits)"
          inputMode="numeric"
          autoComplete="off"
          maxLength={10}
          onChange={(e) => setNumber(e.target.value.replace(/\D/g, ""))}
        />
      </label>
    </fieldset>
  );
  async function finish() {
    await proceed(received);
    if (
      localStorage.getItem(key) &&
      JSON.parse(localStorage.getItem(key)!).hash === pending?.hash
    )
      localStorage.removeItem(key);
    refresh();
  }
  return (
    <>
      {!loaded ? null : pending ? (
        <>
          <TransferResult
            state={
              received
                ? "confirmed"
                : error.startsWith("Conversion ")
                  ? "review"
                  : "waiting"
            }
            title={received ? "USDC received" : "Checking delivery"}
            amount={
              received
                ? received + " USDC"
                : pending.intent.amount + " " + pending.intent.asset + " → USDC"
            }
            detail={
              received && rate
                ? "≈ ₦" +
                  estimateNaira(received, rate).toLocaleString("en-NG") +
                  " before fees"
                : error || undefined
            }
          />
          {received ? (
            <>
              {details}
              <button
                className="pill"
                disabled={busy || !detailsReady}
                onClick={() => run(finish)}
              >
                {busy ? "Checking bank…" : "Get bank quote"}
              </button>
            </>
          ) : (
            <>
              <button
                className="pill"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    if (
                      !accounts &&
                      !(balanceAccounts && pending.intent.chain === "stellar")
                    )
                      await unlock();
                    if (pending.intent.chain !== "stellar" && !sessionReady)
                      await startSession();
                    retry((n) => n + 1);
                  })
                }
              >
                {(accounts || balanceAccounts) &&
                (sessionReady || pending.intent.chain === "stellar")
                  ? "Check delivery"
                  : "Check with passkey"}
              </button>
              {archive ? (
                <>
                  <small>
                    Only archive after checking the transaction. This stops
                    tracking on this device. It cannot cancel a transfer or
                    issue a refund.
                  </small>
                  <button
                    disabled={busy}
                    onClick={() => {
                      const saved = localStorage.getItem(key);
                      if (!saved || JSON.parse(saved).hash !== pending.hash) {
                        tell("Check your previous conversion.");
                        return;
                      }
                      localStorage.setItem(
                        key + ".archive." + pending.hash,
                        saved,
                      );
                      localStorage.removeItem(key);
                      onArchive();
                      track(undefined);
                      prepare(undefined);
                      choose(undefined);
                      edit("");
                      tell("");
                      askArchive(false);
                      retry((n) => n + 1);
                    }}
                  >
                    Archive and return to assets
                  </button>
                  <button onClick={() => askArchive(false)}>
                    Keep tracking
                  </button>
                </>
              ) : (
                error && (
                  <button disabled={busy} onClick={() => askArchive(true)}>
                    Archive conversion
                  </button>
                )
              )}
            </>
          )}
        </>
      ) : review && source ? (
        <>
          <div className="cashEstimate">
            <small>Bank estimate · before payout fees</small>
            <strong>
              ≈ ₦{estimateNaira(review.expected, rate).toLocaleString("en-NG")}
            </strong>
            <div className="cashRoute">
              <span>
                {amount} {source.asset} · {source.name}
              </span>
              <ArrowRight size={16} aria-hidden />
              <span>{review.expected} USDC · Stellar</span>
            </div>
            <small>
              Minimum {review.minimum} USDC · Gas {review.fee}
            </small>
            {estimateNaira(review.minimum, rate) < minimumNgn && (
              <small role="alert">
                Increase the amount to cover the bank minimum.
              </small>
            )}
            <small>
              Approve the bank payout next.
              {source.chain !== "stellar" && " Refund fees may apply."}
            </small>
          </div>
          <button
            className="pill"
            disabled={busy || estimateNaira(review.minimum, rate) < minimumNgn}
            onClick={() =>
              run(async () => {
                try {
                  await review.send((row) => {
                    if (localStorage.getItem(key))
                      throw Error("Check your previous conversion.");
                    localStorage.setItem(key, JSON.stringify(row));
                    track(row);
                  });
                } finally {
                  prepare(undefined);
                }
              })
            }
          >
            <Fingerprint size={18} />
            {busy
              ? "Authorizing…"
              : stable
                ? "Approve transfer to Stellar"
                : "Approve conversion"}
          </button>
          <button
            disabled={busy}
            onClick={() => {
              prepare(undefined);
              tell("");
            }}
          >
            Back
          </button>
        </>
      ) : source ? (
        <>
          {stable ? (
            <>
              <MoneyPanel cash close={close} busy={busy}>
                <div className="moneyNetworks">
                  {stablecoins.map((s) => (
                    <button
                      type="button"
                      key={s.chain}
                      disabled={busy}
                      aria-label={"USDC on " + s.name}
                      aria-pressed={source.chain === s.chain}
                      onClick={() => {
                        choose(s);
                        tell("");
                      }}
                    >
                      <AssetIcon asset="USDC" />
                      {s.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={busy}
                    aria-label="Other assets"
                    onClick={() => {
                      showMore(true);
                      expand(false);
                      edit("");
                      tell("");
                    }}
                  >
                    •••
                  </button>
                </div>
                <b>You send · USDC</b>
                <DollarInput
                  value={amount}
                  disabled={busy}
                  edit={(v) => {
                    choose(source);
                    edit(v);
                    tell("");
                  }}
                />
                <button
                  className="moneyAll"
                  disabled={
                    busy || (!missingAddress && !readFailed && !availableUSD)
                  }
                  onClick={() => {
                    if (missingAddress) {
                      choose(source);
                      void run(async () => {
                        await unlock();
                      });
                      return;
                    }
                    if (readFailed) {
                      retry((n) => n + 1);
                      return;
                    }
                    if (availableUSD) {
                      choose(source);
                      edit(nativeUnits(availableUSD, 6));
                      tell("");
                    }
                  }}
                >
                  {missingAddress
                    ? "Load balance"
                    : readFailed
                      ? "Retry balance"
                      : availableUSD == null
                        ? availableUSD === null
                          ? "USDC unavailable"
                          : "Checking balance…"
                        : "Use all " + nativeUnits(availableUSD, 6) + " USDC"}
                </button>
                <b>You get · estimate</b>
                <NairaOutput value={rate ? (estimate ?? 0) : undefined} />
                <small>
                  {rate ? (
                    <>
                      ₦{rate.toLocaleString("en-NG")} per $1 before fees.{" "}
                      {direct
                        ? "Final rate at confirmation."
                        : "Via Stellar · XLM fee applies."}
                    </>
                  ) : (
                    " "
                  )}
                </small>
              </MoneyPanel>
              {total === 0n ? (
                <div className="moneyNotice">
                  <b>No USDC available yet</b>
                  <br />
                  You can still choose your bank below.
                </div>
              ) : insufficient ? (
                <small role="alert">Insufficient USDC on {source.name}.</small>
              ) : estimate != null &&
                (estimate < minimumNgn || estimate > maximumNgn) ? (
                <small>
                  Bank range · ₦{minimumNgn.toLocaleString("en-NG")} – ₦
                  {maximumNgn.toLocaleString("en-NG")}
                </small>
              ) : null}
            </>
          ) : (
            <>
              <button
                className="row"
                disabled={busy}
                onClick={() => {
                  choose(undefined);
                  showMore(true);
                  edit("");
                  tell("");
                }}
              >
                <b className="cashAsset">
                  <AssetIcon
                    asset={
                      stable
                        ? "USDC"
                        : xlm
                          ? "Stellar"
                          : source.asset === "SUI"
                            ? "SUI"
                            : "Ethereum"
                    }
                  />
                  {source.asset} · {source.name}
                </b>
                Change
              </button>
              <label>
                Amount in {source.asset}
                <input
                  inputMode="decimal"
                  maxLength={38}
                  disabled={busy}
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => {
                    edit(e.target.value);
                    tell("");
                  }}
                />
              </label>
              {available(source) && (
                <small>
                  Balance · {available(source)} {source.asset}
                </small>
              )}
              {xlm ? (
                <>
                  <div className="cashEstimate" aria-live="polite">
                    <small>Bank estimate · before fees</small>
                    <strong>
                      {!amount
                        ? "₦0"
                        : stable && !validUSDC
                          ? "—"
                          : estimate === null
                            ? "Estimate unavailable"
                            : estimate === undefined
                              ? "…"
                              : "≈ ₦" + estimate.toLocaleString("en-NG")}
                    </strong>
                    {typeof estimate === "number" && estimate < minimumNgn && (
                      <small>
                        Minimum ₦{minimumNgn.toLocaleString("en-NG")}
                      </small>
                    )}
                  </div>
                  {estimate === null && (
                    <button onClick={() => retry((n) => n + 1)}>
                      Retry estimate
                    </button>
                  )}
                </>
              ) : (
                <small>Via Stellar USDC · XLM for payout</small>
              )}
              {typeof estimate === "number" && estimate > maximumNgn && (
                <small>Maximum ₦{maximumNgn.toLocaleString("en-NG")}</small>
              )}
            </>
          )}
          {details}
          <button
            className="pill"
            disabled={
              busy ||
              !amount ||
              !detailsReady ||
              insufficient ||
              (estimate != null && estimate > maximumNgn) ||
              ((xlm || stable) && (estimate == null || estimate < minimumNgn))
            }
            onClick={() =>
              run(async () => {
                choose(source);
                if (direct) {
                  const current = balanceAccounts ?? (await unlock());
                  const b = await nativeBalance(
                    "Stellar Mainnet",
                    current["Stellar Mainnet"],
                    AbortSignal.timeout(12000),
                  );
                  if (!b.active || b.usdc === null)
                    throw Error(
                      "Activate Stellar and enable USDC in Wallets first.",
                    );
                  if (parseSource(source, amount) > b.usdc)
                    throw Error("Insufficient USDC balance.");
                  await proceed(amount);
                  return;
                }
                prepare(
                  await reviewConversion(
                    wallet,
                    xlm && balanceAccounts ? balanceAccounts : await unlock(),
                    source,
                    amount,
                    convert,
                  ),
                );
              })
            }
          >
            {busy ? "Checking amount…" : "Withdraw"}
          </button>
        </>
      ) : (
        <>
          <button
            onClick={() => {
              showMore(false);
              choose(undefined);
              edit("1");
            }}
          >
            ← USDC
          </button>
          <b>Choose a balance</b>
          <div className="cashSources">
            <button
              type="button"
              aria-expanded={expanded}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  if (total === null) retry((n) => n + 1);
                  expand(!expanded);
                })
              }
            >
              <AssetIcon asset="USDC" />
              <span>
                <b>USDC</b>
                <small>
                  {expanded ? "Show other assets" : "Show USDC balances"}
                </small>
              </span>
              <span>
                {!balanceAccounts
                  ? "—"
                  : total === null
                    ? "Retry"
                    : total === undefined
                      ? "…"
                      : nativeUnits(total, 6)}
              </span>
              <ChevronRight
                size={16}
                style={{ transform: expanded ? "rotate(90deg)" : undefined }}
              />
            </button>
            {sources
              .filter((s) =>
                expanded ? s.asset === "USDC" : s.asset !== "USDC",
              )
              .sort(
                (a, b) =>
                  Number((balances[`${b.name} Mainnet`]?.usdc ?? 0n) > 0n) -
                  Number((balances[`${a.name} Mainnet`]?.usdc ?? 0n) > 0n),
              )
              .map((s) => (
                <button
                  key={s.chain + s.asset}
                  disabled={
                    busy ||
                    (s.asset === "USDC" &&
                      !!balances[`${s.name} Mainnet`] &&
                      !balances[`${s.name} Mainnet`]?.usdc)
                  }
                  onClick={() => {
                    choose(s);
                    showMore(false);
                    tell("");
                  }}
                >
                  <AssetIcon
                    asset={
                      s.asset === "USDC"
                        ? "USDC"
                        : s.asset === "SUI"
                          ? "SUI"
                          : s.asset === "ETH"
                            ? "Ethereum"
                            : "Stellar"
                    }
                  />
                  <span>
                    <b>{s.asset}</b>
                    <small>{s.name}</small>
                  </span>
                  <span>{available(s)}</span>
                  <ChevronRight size={16} />
                </button>
              ))}
          </div>
        </>
      )}
      {busy && ((pending && !received) || !source) && (
        <small role="status">Checking…</small>
      )}
      {!pending && error && <small role="alert">{error}</small>}
    </>
  );
}
