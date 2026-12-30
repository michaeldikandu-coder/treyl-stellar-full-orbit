import { Check, CircleAlert, X, ArrowRight } from "lucide-react";
import { AssetIcon } from "./AssetIcon";

type State = "waiting" | "confirmed" | "review" | "cancelled";
function Coin({ name }: { name: string }) {
  const asset = name === "ETH" ? "Ethereum" : name === "XLM" ? "Stellar" : name;
  return (
    <span className="resultCoin">
      {asset === "SUI" ||
      asset === "USDC" ||
      asset === "Ethereum" ||
      asset === "Stellar" ? (
        <AssetIcon asset={asset} />
      ) : name === "NGN" ? (
        "₦"
      ) : (
        name.slice(0, 3)
      )}
    </span>
  );
}
export function ResultMark({
  state,
  from,
  to,
}: {
  state: State;
  from?: string;
  to?: string;
}) {
  const Icon =
    state === "confirmed" ? Check : state === "cancelled" ? X : CircleAlert;
  return (
    <div aria-hidden className="resultMark" data-state={state}>
      {from && <Coin name={from} />}
      <span className="resultSignal">
        {state === "waiting" ? (
          <>
            <i />
            <i />
            <i />
          </>
        ) : (
          <Icon size={from ? 20 : 30} strokeWidth={2.7} />
        )}
      </span>
      {to && <Coin name={to} />}
    </div>
  );
}
export function TransferResult({
  state,
  title,
  amount,
  detail,
  from,
  to,
}: {
  state: State;
  title: string;
  amount: string;
  detail?: string;
  from?: string;
  to?: string;
}) {
  return (
    <section className="transferResult" role="status" aria-atomic="true">
      <ResultMark state={state} from={from} to={to} />
      <strong>
        {amount}
        {to && (
          <>
            <ArrowRight size={22} aria-label="to" />
            {to}
          </>
        )}
      </strong>
      <h3>{title}</h3>
      {detail && <small>{detail}</small>}
    </section>
  );
}
