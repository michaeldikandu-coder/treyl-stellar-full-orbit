"use client";
import { useEffect, useState } from "react";
import type { NativeAccounts } from "@treyl/chain/native";
import { QuickSwap, type SwapProps } from "./QuickSwap";
import { Currency, Exchange } from "./Exchange";
import { swapToken } from "@treyl/chain/sui";
import { ArrowLeftRight } from "lucide-react";

type Route = {
  chain: string;
  chainName: string;
  asset: string;
  decimals?: number;
};
type Quote = {
  expected: string;
  minimum: string;
  fee: string;
};

function post(body: object) {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}
export function SwapButton({ open }: { open: () => void }) {
  return (
    <button className="swapButton" onClick={open}>
      <ArrowLeftRight size={17} />
      Swap
    </button>
  );
}
const supported = new Set([
  "btc:BTC",
  "sui:SUI",
  "stellar:XLM",
  "eth:ETH",
  "base:ETH",
  "inj:INJ",
  "injective:INJ",
  "sui:USDC",
  "stellar:USDC",
]);
const primary: Route[] = [
  { chain: "sui", chainName: "Sui", asset: "SUI", decimals: 9 },
  { chain: "sui", chainName: "Sui", asset: "USDC", decimals: 6 },
];
export function Swap(
  props: SwapProps & {
    addresses?: NativeAccounts;
    loadAddresses: () => Promise<void>;
  },
) {
  const owner = props.wallet.toSuiAddress();
  const [routes, setRoutes] = useState<Route[]>(primary);

  const [target, setTarget] = useState("sui:USDC");
  const [retry, refresh] = useState(0);
  const [error, fail] = useState("");
  const [amount, edit] = useState("");
  const [address, destination] = useState("");
  const [source, setSource] = useState("sui:SUI");
  const [refund, setRefund] = useState("");
  const [busy, wait] = useState(false);
  const [quote, show] = useState<Quote>();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/swap/options", {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const options: Route[] = await r.json();
        if (!Array.isArray(options) || !options.length) throw Error();
        const rows = [
          ...primary,
          ...options.filter(
            (x) =>
              supported.has(coinId(x)) &&
              !primary.some((y) => coinId(x) === coinId(y)),
          ),
        ];
        if (!controller.signal.aborted) setRoutes(rows);
      })
      .catch(() => {
        if (!controller.signal.aborted) fail("Asset list unavailable.");
      });
    return () => controller.abort();
  }, [retry]);
  const from = routes.find((x) => coinId(x) === source) ?? routes[0];
  const available = routes.filter((x) => coinId(x) !== source);
  const unavailableInj = !routes.some((x) => x.asset === "INJ") && (
    <option disabled value="inj:INJ">
      INJ · Unavailable
    </option>
  );
  const route = available.find((x) => coinId(x) === target) ?? available[0];
  const selected = route?.chain;
  function pair(a: string, b: string) {
    if (props.busy || busy) return;
    props.clear();
    reset();
    setSource(a);
    setTarget(b);
    edit("");
    destination("");
    setRefund("");
  }
  const reverse = () => pair(coinId(route), source);
  const send = (
    <Currency
      asset={from.asset}
      chainName={from.asset === "SUI" ? undefined : from.chainName}
    >
      <select
        aria-label="You send"
        value={source}
        disabled={busy || props.busy}
        onChange={(e) => {
          const id = e.target.value;
          pair(id, id === target ? source : target);
        }}
      >
        {routes.map((x) => (
          <option key={coinId(x)} value={coinId(x)}>
            {x.asset} · {x.chainName}
          </option>
        ))}
        {unavailableInj}
      </select>
    </Currency>
  );
  const receive = route && (
    <Currency
      asset={route.asset}
      chainName={route.asset === "SUI" ? undefined : route.chainName}
    >
      <select
        aria-label="You receive"
        disabled={busy || props.busy}
        value={coinId(route)}
        onChange={(e) => pair(source, e.target.value)}
      >
        {available.map((x) => (
          <option key={coinId(x)} value={coinId(x)}>
            {x.asset} · {x.chainName}
          </option>
        ))}
        {unavailableInj}
      </select>
    </Currency>
  );
  // Cached public addresses are for non-binding previews only.
  function walletAddress(chain: string | undefined) {
    if (chain === "sui") return owner;
    if (chain !== "stellar" && chain !== "base") return undefined;
    if (props.addresses?.["Sui Mainnet"] !== owner) return "";
    return (
      props.addresses?.[
        chain === "stellar" ? "Stellar Mainnet" : "Base Mainnet"
      ] || ""
    );
  }
  const destinationWallet = walletAddress(selected);
  const sourceWallet = walletAddress(from.chain);
  const recipient = destinationWallet ?? address.trim();
  const refundTo = sourceWallet ?? refund.trim();
  const missingWallet = destinationWallet === "" || sourceWallet === "";
  const auto =
    !!route &&
    destinationWallet !== undefined &&
    sourceWallet !== undefined &&
    (from.chain !== "sui" || selected !== "sui");
  const [refreshId, reload] = useState(0);
  const [loading, checking] = useState(false);
  const valid =
    /^\d{1,20}(\.\d+)?$/.test(amount) &&
    /[1-9]/.test(amount) &&
    (amount.split(".")[1]?.length ?? 0) <= (from?.decimals ?? 0) &&
    /^[-\w]{20,128}$/.test(refundTo);
  function reset() {
    show(undefined);
    fail("");
  }
  const canQuote = !!route && valid && /^[-\w]{20,128}$/.test(recipient);
  useEffect(() => {
    if (!auto) return;
    show(undefined);
    fail("");
    if (!canQuote) {
      checking(false);
      return;
    }
    checking(true);
    const controller = new AbortController();
    const timer = setTimeout(() => void request(controller.signal), 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    auto,
    canQuote,
    amount,
    source,
    selected,
    route?.asset,
    refundTo,
    recipient,
    refreshId,
  ]);
  async function request(signal?: AbortSignal) {
    reset();
    if (!signal) wait(true);
    try {
      const res = await fetch("/api/v1/swap/quote", {
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
          : undefined,
        ...post({
          from: { chain: from.chain, asset: from.asset },
          to: { chain: selected, asset: route.asset, address: recipient },
          refundTo,
          amount,
        }),
      });
      if (signal?.aborted) return;
      if (!res.ok) {
        const error = await res.json().catch(() => null);
        if (signal?.aborted) return;
        if (swapErrors[error?.code]) {
          fail(swapErrors[error.code]);
          return;
        }
        throw Error();
      }
      const result = await res.json();
      if (
        !["expected", "minimum", "fee"].every(
          (k) =>
            typeof result[k] === "string" && /^\d+(\.\d+)?$/.test(result[k]),
        )
      )
        throw Error();
      if (!signal?.aborted) show(result);
    } catch {
      if (!signal?.aborted) fail("Quote unavailable. Try again.");
    } finally {
      if (!signal) wait(false);
      else if (!signal.aborted) checking(false);
    }
  }
  if (
    from.chain === "sui" &&
    route?.chain === "sui" &&
    swapToken(from.asset) &&
    swapToken(route.asset) &&
    [from, route].every((x) => x.decimals === (x.asset === "SUI" ? 9 : 6))
  ) {
    return (
      <>
        <QuickSwap
          key={source + target}
          {...props}
          from={from.asset}
          to={route.asset}
          send={send}
          receive={receive}
          reverse={reverse}
        />
        {error && (
          <button
            onClick={() => {
              reset();
              refresh((n) => n + 1);
            }}
          >
            Retry assets
          </button>
        )}
      </>
    );
  }
  if (!route)
    return (
      <>
        {send}
        {error ? (
          <button
            onClick={() => {
              reset();
              refresh((n) => n + 1);
            }}
          >
            Retry quotes
          </button>
        ) : (
          <small>Loading…</small>
        )}
      </>
    );
  return (
    <div className="swapSheet">
      <Exchange
        inputText={amount}
        outputText={quote?.expected}
        send={send}
        receive={receive}
        reverse={reverse}
        disabled={busy}
        amount={
          <input
            aria-label="Amount"
            inputMode="decimal"
            placeholder="0.00"
            disabled={busy}
            value={amount}
            onChange={(e) => {
              reset();
              edit(e.target.value);
            }}
          />
        }
        output={
          quote ? (
            <>
              ≈ {quote.expected}
              <span className="sr-only"> {route.asset}</span>
            </>
          ) : auto && amount ? (
            loading && canQuote ? (
              "…"
            ) : (
              "—"
            )
          ) : (
            "0.00"
          )
        }
      />
      {sourceWallet === undefined && (
        <label>
          Your {from.chainName} refund address
          <input
            placeholder="Your own wallet address"
            disabled={busy}
            value={refund}
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => {
              reset();
              setRefund(e.target.value);
            }}
          />
        </label>
      )}
      {destinationWallet === undefined && (
        <label>
          Public destination address
          <input
            value={address}
            disabled={busy}
            placeholder={route.chainName + " address"}
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => {
              reset();
              destination(e.target.value);
            }}
          />
        </label>
      )}
      {auto ? (
        <small>Preview only · Cross-network swaps unavailable</small>
      ) : (
        <small>Quote only · 1% slippage</small>
      )}
      {quote && (
        <div className="quoteSummary" role="status">
          <span>
            Minimum {quote.minimum} {route.asset}
          </span>
          <span>Service fee {quote.fee} USDC</span>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {missingWallet ? (
        <button
          className="pill"
          disabled={props.busy}
          onClick={() => props.task("Loading wallets…", props.loadAddresses)}
        >
          Load my wallets
        </button>
      ) : (
        (!auto || quote || error) && (
          <button
            className="pill"
            disabled={busy || !canQuote || (auto && loading)}
            onClick={() => (auto ? reload((n) => n + 1) : void request())}
          >
            {busy
              ? "Checking…"
              : quote
                ? "Refresh quote"
                : auto
                  ? "Retry quote"
                  : "Get quote"}
          </button>
        )
      )}
    </div>
  );
}

function coinId(route: Route) {
  return route.chain + ":" + route.asset;
}
const swapErrors: Record<string, string> = {
  below_minimum: "Increase the amount to meet the network minimum.",
  bad_address: "Wallet unavailable for this pair.",
  unsupported_asset: "This asset is currently unavailable.",
  no_trustline: "Add the asset trustline to your Stellar wallet first.",
  poor_price: "This quote would lose too much value. Try a different route.",
  no_liquidity: "There’s no liquidity for this amount. Try a smaller amount.",
  bridge_refused: "This route is unavailable. Try another network.",
};
