import { TransferResult } from "./TransferResult";
import { ArrowDown, ArrowUpDown, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { AssetIcon } from "./AssetIcon";

type Coin = { asset: string; chainName?: string };
export function Currency({
  asset,
  chainName,
  children,
}: Coin & { children?: ReactNode }) {
  const icon =
    asset === "ETH"
      ? "Ethereum"
      : asset === "XLM"
        ? "Stellar"
        : asset === "SUI" || asset === "USDC"
          ? asset
          : null;
  return (
    <span className="currencyChip">
      {icon ? (
        <AssetIcon asset={icon} />
      ) : (
        <span aria-hidden className="currencyGlyph">
          {asset === "NGN" ? "₦" : asset.slice(0, 2)}
        </span>
      )}
      <span>
        <b>{asset}</b>
        {chainName && <small>{chainName}</small>}
      </span>
      {children && <ChevronDown size={15} aria-hidden />}
      {children}
    </span>
  );
}
export function Exchange({
  send,
  receive,
  amount,
  inputText,
  outputText,
  output,
  hint,
  reverse,
  disabled,
  title = "You receive",
}: {
  send: ReactNode;
  receive: ReactNode;
  amount: ReactNode;
  inputText: string;
  outputText?: string;
  output: ReactNode;
  hint?: ReactNode;
  reverse?: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <div className="exchange">
      <div>
        <div className="exchangeLine">
          <b>You send</b>
          {send}
        </div>
        <div
          className="exchangeValue"
          style={{
            fontSize: `min(${Math.min(36, 144 / Math.max(4, inputText.length))}cqw, 154px)`,
          }}
        >
          {amount}
        </div>
        {hint && <small>{hint}</small>}
      </div>
      {reverse ? (
        <button
          type="button"
          className="exchangeArrow"
          aria-label="Reverse swap"
          disabled={disabled}
          onClick={reverse}
        >
          <ArrowUpDown size={17} />
        </button>
      ) : (
        <span className="exchangeArrow" aria-hidden>
          <ArrowDown size={17} />
        </span>
      )}
      <div>
        <div className="exchangeLine">
          <b>{title}</b>
          {receive}
        </div>
        <div
          className="exchangeValue"
          style={{
            fontSize: `min(${Math.min(21, 144 / ((outputText?.length ?? 2) + 2))}cqw, 88px)`,
          }}
        >
          <strong aria-live="polite">{output}</strong>
        </div>
      </div>
    </div>
  );
}
export type ContinueUSDC = (
  action: "Send" | "Cash out",
  amount: string,
) => void;
export function WalletCredit({
  value,
  proceed,
}: {
  value: string;
  proceed: ContinueUSDC;
}) {
  return (
    <>
      <TransferResult
        state="confirmed"
        title="USDC received"
        amount={value + " USDC"}
        detail="Sui"
      />
      <div className="swapTabs">
        <button onClick={() => proceed("Send", value)}>Send</button>
        <button onClick={() => proceed("Cash out", value)}>Cash out</button>
      </div>
    </>
  );
}

export { AddMoneyPanel } from "./MoneyPanel";
