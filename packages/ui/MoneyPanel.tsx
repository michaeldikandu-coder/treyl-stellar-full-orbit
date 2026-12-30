"use client";
import { ArrowLeft } from "lucide-react";
import { useState, type ReactNode } from "react";
import { depositNaira } from "@treyl/chain/cash-conversion";

export function MoneyPanel({
  cash = false,
  busy,
  close,
  children,
}: {
  cash?: boolean;
  busy: boolean;
  close: () => void;
  children: ReactNode;
}) {
  return (
    <section className={"moneyPanel " + (cash ? "cashPanel" : "addPanel")}>
      <header>
        <button type="button" disabled={busy} aria-label="Back" onClick={close}>
          <ArrowLeft size={21} />
        </button>
        {cash ? "Cash out to your bank" : "Add money"}
      </header>
      {children}
    </section>
  );
}
export function DollarInput({
  value,
  edit,
  disabled = false,
}: {
  value: string;
  edit: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <label
      className="moneyEntry"
      style={{
        fontSize: `min(${Math.min(36, 119 / (value.length + 1))}cqw, 154px)`,
      }}
    >
      $
      <input
        aria-label="Amount in USDC"
        inputMode="decimal"
        placeholder="0"
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const v = e.target.value.replace(",", ".");
          if (/^\d{0,6}(\.\d{0,6})?$/.test(v))
            edit(v.replace(/^\./, "0.").replace(/^0+(?=\d)/, ""));
        }}
      />
    </label>
  );
}
export function NairaOutput({ value }: { value?: number }) {
  if (value === undefined)
    return (
      <output className="moneyOutput" aria-busy="true">
        &nbsp;
      </output>
    );
  const text = value.toLocaleString("en-NG");
  return (
    <output
      className="moneyOutput"
      style={{
        fontSize: `min(${Math.min(21, 144 / (text.length + 1))}cqw, 88px)`,
      }}
    >
      ₦{text}
    </output>
  );
}
export function AddMoneyPanel({
  rate,
  fee,
  min,
  max,
  busy,
  close,
  next,
  initial,
}: {
  rate?: number;
  fee: number;
  min: number;
  max: number;
  busy: boolean;
  close: () => void;
  next: (amount: string, usd: string) => void;
  initial: string;
}) {
  const [usd, edit] = useState(initial);
  const amount = rate ? depositNaira(usd, rate, fee) : 0;
  const valid = amount >= min && amount <= max;
  return (
    <>
      <MoneyPanel close={close} busy={busy}>
        <b>You get · USDC</b>
        <DollarInput value={usd} edit={edit} disabled={busy} />
        <div className="moneyShortcuts">
          {[10, 20, 50, 100].map((n) => (
            <button
              key={n}
              disabled={
                busy || (!!rate && depositNaira(String(n), rate, fee) > max)
              }
              aria-pressed={usd === String(n)}
              onClick={() => edit(String(n))}
            >
              ${n}
            </button>
          ))}
        </div>
        <b>You transfer about</b>
        <NairaOutput value={rate ? amount : undefined} />
        <small>
          {!rate
            ? " "
            : valid
              ? "Final cost shown before payment."
              : `Enter an amount worth ₦${min.toLocaleString("en-NG")} – ₦${max.toLocaleString("en-NG")}.`}
        </small>
      </MoneyPanel>
      <button
        className="pill"
        disabled={busy || !valid}
        onClick={() => next(String(amount), usd)}
      >
        {busy
          ? "Checking…"
          : "Add $" +
            Number(usd || 0).toLocaleString("en-US", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 6,
            })}
      </button>
    </>
  );
}
