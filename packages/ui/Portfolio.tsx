"use client";
import { useState, useEffect, useRef } from "react";
import {
  Eye,
  EyeOff,
  RefreshCw,
  ChevronDown,
  ChevronRight,
  Plus,
  SlidersHorizontal,
  X,
  Check,
  Pencil,
} from "lucide-react";
import { dollars } from "@treyl/chain";
import {
  networks,
  validPublicAddress,
  externalUSDC,
  walletCoins,
  portfolioRead,
  completeBalance,
  totalUSDC,
  marketRate,
  cachedMarketRate,
  freshQuoteMs,
  maxQuoteMs,
  suiValue,
  type Network,
  type Watch,
} from "@treyl/chain/portfolio";
import type { NativeAccounts, NativeNetwork } from "@treyl/chain/native";
import { tokens, nativeUnits, useNativeBalance } from "./MainnetWallets";
import { useLogoOrder } from "./useLogoOrder";
import { AssetIcon } from "./AssetIcon";
import { Sprout } from "./index";
type Props = {
  choice?: AssetChoice;
  selectAsset: (choice?: AssetChoice) => void;
  owner: string;
  nativeAccounts?: NativeAccounts;
  viewNetwork: (network: NativeNetwork) => void;
  hidden: boolean;
  toggle: () => void;
  refresh: number;
  renew: () => void;
  currency: string;
  rate: string;
};
function loadWatch(key: string): Watch {
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "{}");
    return Object.fromEntries(
      networks
        .filter(
          (n) => typeof raw[n] === "string" && validPublicAddress(n, raw[n]),
        )
        .map((n) => [n, raw[n]]),
    );
  } catch {
    return {};
  }
}
type Amount = bigint | null | undefined;
function amountText(value: Amount, hidden: boolean) {
  return hidden
    ? "••••"
    : value === undefined
      ? "Checking…"
      : value === null
        ? "Unavailable"
        : dollars(value);
}
function Holding({
  asset,
  label,
  detail,
  value,
  hidden,
  estimate = false,
}: {
  asset: Network | "USDC" | "SUI";
  label: string;
  detail: string;
  value: Amount;
  hidden: boolean;
  estimate?: boolean;
}) {
  return (
    <div className="holding">
      <AssetIcon asset={asset} />
      <div>
        <b>{label}</b>
        <small>{detail}</small>
      </div>
      <div className="holdingAmount">
        <b>
          {!hidden && estimate && typeof value === "bigint" && value > 0n
            ? "≈ "
            : ""}
          {amountText(value, hidden)}
        </b>
        {!hidden && typeof value === "bigint" && <small>USDC</small>}
      </div>
    </div>
  );
}
export type AssetChoice =
  | { network: NativeNetwork; stable: boolean }
  | { network: "All networks"; stable: true };
export function USDCNetworks({
  choose,
}: {
  choose: (network: NativeNetwork) => void;
}) {
  return (
    <div className="withdrawal">
      {(["Sui Mainnet", "Stellar Mainnet", "Base Mainnet"] as const).map(
        (n) => (
          <button key={n} className="pill" onClick={() => choose(n)}>
            {n.split(" ")[0]}
          </button>
        ),
      )}
    </div>
  );
}
function useMarket(
  asset: "SUI" | "ETH" | "XLM" | null,
  cycle: number,
  refresh: number,
) {
  const [latest, price] = useState<Awaited<
    ReturnType<typeof marketRate>
  > | null>();
  // Expire even if a refresh stalls. Retain the provider's original trade time.
  const [, recheck] = useState(0);
  const age = latest ? Date.now() - latest.asOf : 0;
  const quote = age >= maxQuoteMs ? null : latest;
  const stale = age >= freshQuoteMs;
  const quoteTime =
    quote &&
    new Date(quote.asOf).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  useEffect(() => {
    if (!quote) return;
    const deadline = quote.asOf + (stale ? maxQuoteMs : freshQuoteMs);
    const timer = setTimeout(
      () => recheck((n) => n + 1),
      Math.max(0, deadline - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [quote, stale]);
  useEffect(() => {
    if (!asset) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const saved = cachedMarketRate(asset);
    if (saved) price((old) => old ?? saved);
    portfolioRead(signal, (attempt) => marketRate(attempt, asset))
      .catch(() => cachedMarketRate(asset) ?? null)
      .then((v) => {
        if (!signal.aborted)
          price((old) => v ?? (old ? { ...old, cached: true } : null));
      });
    return () => controller.abort();
  }, [asset, cycle, refresh]);
  return { quote, stale, quoteTime };
}

export function Portfolio({
  owner,
  choice,
  selectAsset,
  nativeAccounts,
  viewNetwork,
  hidden,
  toggle,
  refresh,
  renew,
  currency,
  rate,
}: Props) {
  const key = "treyl.tracked.v1." + owner;
  const [watch, save] = useState<Watch>(() => (owner ? loadWatch(key) : {}));
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, choose] = useState<Network>();
  const [draft, edit] = useState("");
  const [balances, publish] = useState<{
    watch: Watch;
    at: number;
    usdc: Amount;
    sui: Amount;
    extra: Partial<Record<Network, Amount>>;
  }>();
  const coins = balances?.watch === watch ? balances : undefined;
  const extra = coins?.extra ?? {};
  const [last, setLast] = useState<{
    watch: Watch;
    value: bigint;
    at: number;
  }>();
  const [note, tell] = useState("");
  const [cycle, update] = useState(0);
  const quoteState = useMarket(owner ? "SUI" : null, cycle, refresh);
  const { quote, stale, quoteTime } = quoteState;
  const eth = useMarket(nativeAccounts ? "ETH" : null, cycle, refresh);
  const xlm = useMarket(nativeAccounts ? "XLM" : null, cycle, refresh);
  useEffect(() => {
    if (!owner) return;
    const timer = setInterval(() => {
      if (!document.hidden) update((n) => n + 1);
    }, 30000);
    const resume = () => {
      if (!document.hidden) update((n) => n + 1);
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [owner]);
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    const signal = controller.signal;
    // Publish the entire refresh together so an old tracked balance cannot
    // be mixed with a new Sui balance and cached as a completed refresh.
    const at = Date.now();
    const tracked = networks
      .filter((n) => watch[n])
      .map(async (n) => {
        const value = await portfolioRead(signal, (attempt) =>
          externalUSDC(n, watch[n]!, attempt),
        ).catch(() => null);
        return [n, value] as const;
      });
    void Promise.all([
      walletCoins(owner, signal).catch(() => ({ usdc: null, sui: null })),
      Promise.all(tracked),
    ]).then(([values, rows]) => {
      if (!signal.aborted)
        publish({ ...values, watch, at, extra: Object.fromEntries(rows) });
    });
    return () => controller.abort();
  }, [owner, refresh, cycle, watch]);
  const sui = coins?.sui,
    spendable = coins?.usdc;
  const worth =
    sui == null
      ? sui
      : sui === 0n
        ? 0n
        : stale
          ? null
          : quote
            ? suiValue(sui, quote.price)
            : quote;
  const linked = networks.filter((n) => watch[n]);
  const stellar = useNativeBalance(
    "Stellar Mainnet",
    nativeAccounts?.["Stellar Mainnet"],
    cycle,
    refresh,
  );
  const base = useNativeBalance(
    "Base Mainnet",
    nativeAccounts?.["Base Mainnet"],
    cycle,
    refresh,
  );
  const chains = [
    {
      name: "Sui",
      icon: "SUI",
      balance: { native: sui, usdc: spendable, active: true },
    },
    { name: "Stellar", icon: "Stellar", balance: stellar },
    { name: "Base", icon: "Base", balance: base },
  ] as const;
  const combined = nativeAccounts
    ? totalUSDC(spendable, stellar, base === null ? null : base?.usdc)
    : undefined;
  const logos = [
    ...[true, false].flatMap((stable) =>
      chains.map((chain) => ({
        ...chain,
        stable,
        id: chain.name + (stable ? "-usdc" : "-native"),
      })),
    ),
    {
      name: "All networks",
      id: "usdc",
      stable: true,
      icon: "USDC",
      balance: { active: true, usdc: combined, native: null },
    } as const,
  ];
  const rail = useLogoOrder(
    owner,
    logos.map((logo) => logo.id),
  );
  const [expanded, expand] = useState(false);
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const moved = useRef(false);
  const [direction, setDirection] = useState(1);
  const ordered = rail.order.map((id) => logos.find((logo) => logo.id === id)!);
  const position = ordered.findIndex(
    (l) =>
      choice?.network ===
        (l.id === "usdc" ? "All networks" : l.name + " Mainnet") &&
      choice.stable === l.stable,
  );
  const homeIndex = rail.order.indexOf("Sui-usdc");
  const currentIndex = position < 0 ? homeIndex : position;
  const active = ordered[currentIndex];
  function cycleAsset(step: number) {
    const index =
      step < 0
        ? rail.order.indexOf("usdc")
        : (currentIndex + 1) % ordered.length;
    const next = ordered[index];
    setDirection(step);
    expand(false);
    selectAsset(
      next.name === "All networks"
        ? { network: next.name, stable: true }
        : { network: `${next.name} Mainnet`, stable: next.stable },
    );
    rail.tick();
  }
  function face({ stable, name, icon }: (typeof logos)[number]) {
    return (
      <span className="coinFace">
        <AssetIcon
          asset={stable ? "USDC" : name === "Base" ? "Ethereum" : icon}
        />
        {name !== "All networks" && (stable || name === "Base") && (
          <span className="chainBadge">
            <AssetIcon asset={icon} />
          </span>
        )}
      </span>
    );
  }
  function isFunded({ stable, balance, name }: (typeof logos)[number]) {
    return (
      !hidden &&
      stable &&
      (name === "Sui" || !!nativeAccounts) &&
      balance?.active &&
      balance.usdc != null &&
      balance.usdc > 0n
    );
  }
  function displayBalance(network: AssetChoice["network"], stable: boolean) {
    if (hidden) return "••••";
    if (network !== "Sui Mainnet" && !nativeAccounts) return "Unlock";
    if (network === "All networks")
      return combined === undefined
        ? "Checking…"
        : combined === null
          ? "Unavailable"
          : nativeUnits(combined, 6);
    const balance = chains.find(
      (c) => c.name + " Mainnet" === network,
    )?.balance;
    if (balance === null) return "Unavailable";
    if (balance?.active === false) return "Inactive";
    const value = stable ? balance?.usdc : balance?.native;
    if (value === null)
      return stable && network === "Stellar Mainnet"
        ? "No trustline"
        : "Unavailable";
    return value === undefined
      ? "Checking…"
      : nativeUnits(value, stable ? 6 : tokens[network][1]);
  }
  const symbol = choice && (choice.stable ? "USDC" : tokens[choice.network][0]);
  const items = [spendable, worth, ...linked.map((n) => extra[n])];
  const loading = items.includes(undefined);
  const total = completeBalance(items);
  // One in-memory overview per wallet and tracked-address set. Never reuse it
  // for the spendable amount, individual assets or transaction reviews.
  useEffect(() => {
    if (coins && total !== undefined)
      setLast({ watch, value: total, at: coins.at });
  }, [coins, total, watch]);
  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(
      () => setLast(undefined),
      Math.max(0, last.at + 300000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [last]);
  const previous =
    last?.watch === watch && Date.now() - last.at < 300000 ? last : undefined;
  const incomplete = total === undefined && !loading;
  const selected =
    choice && active.balance?.active
      ? choice.stable
        ? active.balance.usdc
        : active.balance.native
      : null;
  const market = symbol === "ETH" ? eth : symbol === "XLM" ? xlm : quoteState;
  const cardValue = !choice
    ? (total ?? previous?.value)
    : selected == null || choice.stable || selected === 0n
      ? selected
      : market.stale
        ? null
        : market.quote
          ? (selected * market.quote.price) /
            10n ** BigInt(tokens[choice.network][1])
          : market.quote;
  const nativeOnly =
    choice && !choice.stable && selected != null && cardValue === null;
  const parts = cardValue == null ? [] : dollars(cardValue).split(".");

  function apply(remove = false) {
    if (!editing) return;
    const next = { ...watch };
    if (remove) delete next[editing];
    else {
      const value = draft.trim();
      if (!validPublicAddress(editing, value)) {
        tell("Enter a valid " + editing + " public address.");
        return;
      }
      next[editing] = value;
    }
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      tell("Browser storage unavailable.");
      return;
    }
    setLast(undefined);
    save(next);
    dialog.current?.close();
  }
  return (
    <>
      <section className="balance">
        <Sprout />
        <div className="balanceLabel">
          {choice ? (
            <button
              type="button"
              className="overviewBack"
              aria-label="Show overview"
              onClick={() => selectAsset(undefined)}
            >
              <ChevronRight size={15} style={{ transform: "rotate(180deg)" }} />
              {symbol}
              {choice.network === "All networks"
                ? " · All networks"
                : symbol === "SUI"
                  ? null
                  : " · " + choice.network.split(" ")[0]}
            </button>
          ) : owner ? (
            "Balance"
          ) : (
            "Wallet balance"
          )}
          <button
            aria-label={hidden ? "Show balance" : "Hide balance"}
            onClick={toggle}
          >
            {hidden ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        <strong aria-live="polite">
          {hidden ? (
            "••••"
          ) : choice && selected == null ? (
            <span className="chosenAmount">
              {displayBalance(choice.network, choice.stable)}
            </span>
          ) : (choice ? cardValue === undefined : loading) ? (
            <span className="balanceSkeleton" role="status">
              <span className="sr-only">Loading balance</span>
            </span>
          ) : nativeOnly && choice ? (
            <span className="chosenAmount">
              {displayBalance(choice.network, false)} {symbol}
            </span>
          ) : cardValue == null ? (
            <span aria-label="Balance unavailable">—</span>
          ) : (
            <>
              ${parts[0]}
              <span>.{parts[1]}</span>
            </>
          )}
        </strong>
        {owner && !choice && incomplete && !hidden && (
          <p className="marketLine" role="status">
            {previous
              ? "Last updated " +
                new Date(previous.at).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "Retrying balance…"}
          </p>
        )}
        {owner &&
          (choice || !incomplete) &&
          (!choice || !choice.stable) &&
          market.quote &&
          !market.stale &&
          (!choice || selected != null) && (
            <p className="marketLine">
              1 {symbol ?? "SUI"} ≈ {dollars(market.quote.price)} USDC
              {market.quote.source === "CoinGecko" && " · CoinGecko"}
              {market.quote.cached && " · " + market.quoteTime}
            </p>
          )}
        <div className="balanceFoot">
          <span className={owner ? "desktopUnit" : undefined}>
            {symbol ?? "USDC"}
          </span>
          {owner && (
            <>
              {" "}
              <button
                type="button"
                className="mobileAsset"
                aria-expanded={expanded}
                aria-label={`Switch asset, ${symbol ?? "USDC"} on ${active.name}. Swipe down for next, up for total USDC.`}
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0) return;
                  moved.current = false;
                  rail.enableSound();
                  start.current = {
                    id: e.pointerId,
                    x: e.clientX,
                    y: e.clientY,
                  };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => {
                  const s = start.current;
                  if (
                    s?.id === e.pointerId &&
                    Math.hypot(e.clientX - s.x, e.clientY - s.y) > 9
                  )
                    moved.current = true;
                }}
                onPointerUp={(e) => {
                  const s = start.current;
                  if (s?.id !== e.pointerId) return;
                  start.current = null;
                  const dy = e.clientY - s.y;
                  if (
                    Math.abs(dy) >= 28 &&
                    Math.abs(dy) > Math.abs(e.clientX - s.x)
                  ) {
                    moved.current = true;
                    cycleAsset(dy > 0 ? 1 : -1);
                  }
                }}
                onLostPointerCapture={() => {
                  start.current = null;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") expand(false);
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    rail.enableSound();
                    cycleAsset(e.key === "ArrowDown" ? 1 : -1);
                  }
                }}
                onClick={(e) => {
                  if (!e.detail || !moved.current) expand(!expanded);
                }}
              >
                <span className="mobileWindow">
                  <span
                    key={active?.id ?? "overview"}
                    className="mobileSlot"
                    data-direction={direction}
                    data-funded={isFunded(active) || undefined}
                  >
                    {face(active)}
                  </span>
                </span>
              </button>
              {choice &&
                choice.network !== "Sui Mainnet" &&
                !nativeAccounts && (
                  <button
                    className="mobileUnlock"
                    onClick={() =>
                      viewNetwork(
                        choice.network === "All networks"
                          ? "Stellar Mainnet"
                          : choice.network,
                      )
                    }
                  >
                    Unlock
                  </button>
                )}
            </>
          )}
          <p>
            {!owner
              ? "Unlock to view balance"
              : hidden
                ? "Balances hidden"
                : choice
                  ? choice.network === "All networks"
                    ? "Across 3 networks"
                    : nativeOnly
                      ? "Updating price…"
                      : selected != null
                        ? displayBalance(choice.network, choice.stable) +
                          " " +
                          symbol
                        : "Wallet balance"
                  : spendable === null
                    ? "Checking USDC…"
                    : spendable === undefined
                      ? "Checking…"
                      : dollars(spendable) + " available to send"}
          </p>
          <button aria-label="Refresh balance" onClick={renew}>
            <RefreshCw size={17} />
          </button>
        </div>
      </section>
      {owner && (
        <>
          <section
            className="portfolio"
            data-expanded={expanded}
            aria-label="Your assets"
          >
            <div className="assetStrip">
              <span className="sr-only" role="status">
                {rail.message}
              </span>
              <div
                className="coinRail"
                data-expanded={expanded}
                role="group"
                aria-label="Select asset. Drag or use Alt and the left or right arrow to reorder."
                data-dragging={rail.dragging || undefined}
              >
                {ordered.map((logo, index) => {
                  const { name, stable, id } = logo;
                  const network =
                    name === "All networks"
                      ? name
                      : (`${name} Mainnet` as const);
                  const unit =
                    stable || network === "All networks"
                      ? "USDC"
                      : tokens[network][0];

                  const locked = name !== "Sui" && !nativeAccounts;
                  const selected =
                    choice?.network === network && choice.stable === stable;
                  const funded = isFunded(logo);
                  const amount = displayBalance(network, stable);
                  return (
                    <button
                      key={id}
                      {...rail.props(index)}
                      title={unit + " on " + name + " · " + amount}
                      aria-pressed={selected}
                      aria-label={unit + " on " + name + ", " + amount}
                      data-funded={funded || undefined}
                      onClick={() => {
                        expand(false);
                        selectAsset(
                          selected && !locked
                            ? undefined
                            : network === "All networks"
                              ? { network, stable: true }
                              : { network, stable },
                        );
                        if (locked)
                          viewNetwork(
                            network === "All networks"
                              ? "Stellar Mainnet"
                              : network,
                          );
                      }}
                    >
                      {face(logo)}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="assetSettings"
                aria-label="Manage wallets"
                title="Manage wallets"
                onClick={() => {
                  choose(undefined);
                  tell("");
                  dialog.current?.showModal();
                }}
              >
                <SlidersHorizontal size={18} />
              </button>
            </div>
          </section>
          <dialog
            className="walletEditor"
            ref={dialog}
            aria-labelledby="trackingTitle"
          >
            <div className="row">
              <h3 id="trackingTitle">Track a wallet</h3>
              <button
                aria-label="Close wallet settings"
                onClick={() => dialog.current?.close()}
              >
                <X size={21} />
              </button>
            </div>
            {quote ? (
              <div className="priceCaption">
                <span>1 SUI ≈ {dollars(quote.price)} USDC</span>
                <span>
                  {stale ? "Last known · " : quote.cached ? "Cached · " : ""}
                  {quote.source} · {quoteTime}
                </span>
              </div>
            ) : (
              <small>
                {quote === null ? "Retrying SUI price…" : "Checking SUI price…"}
              </small>
            )}
            {linked.length > 0 && (
              <div className="watchList">
                <b>Tracked wallets</b>
                <small>View only</small>
                {linked.map((n) => (
                  <Holding
                    key={n}
                    asset={n}
                    label={n}
                    detail={
                      hidden
                        ? "USDC"
                        : watch[n]!.slice(0, 6) + "…" + watch[n]!.slice(-4)
                    }
                    value={extra[n]}
                    hidden={hidden}
                  />
                ))}
              </div>
            )}
            {incomplete && (
              <small role="status">Waiting for all balances to refresh.</small>
            )}
            {!hidden &&
              total !== undefined &&
              currency !== "USD" &&
              Number(rate) > 0 && (
                <small>
                  About{" "}
                  {((Number(total) / 1e6) * Number(rate)).toLocaleString(
                    undefined,
                    { maximumFractionDigits: 2 },
                  )}{" "}
                  {currency} at your saved rate
                </small>
              )}

            {networks.map((n) => (
              <div key={n} className="editorNetwork">
                <button
                  type="button"
                  aria-expanded={editing === n}
                  aria-label={n}
                  onClick={() => {
                    choose(editing === n ? undefined : n);
                    edit(watch[n] || "");
                    tell("");
                  }}
                >
                  <AssetIcon asset={n} />
                  <span>
                    <b>{n}</b>
                    {watch[n] && (
                      <small>
                        {hidden
                          ? "Tracked"
                          : watch[n]!.slice(0, 7) + "…" + watch[n]!.slice(-5)}
                      </small>
                    )}
                  </span>
                  {editing === n ? (
                    <ChevronDown size={18} />
                  ) : watch[n] ? (
                    <Pencil size={16} />
                  ) : (
                    <Plus size={18} />
                  )}
                </button>
                {editing === n && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      apply();
                    }}
                  >
                    <label>
                      {n} address
                      <input
                        autoFocus
                        autoComplete="off"
                        spellCheck={false}
                        value={draft}
                        placeholder={n === "Stellar" ? "G…" : "0x…"}
                        onChange={(e) => {
                          edit(e.target.value);
                          tell("");
                        }}
                      />
                    </label>
                    {note && <small role="alert">{note}</small>}
                    <div className="row">
                      {watch[n] && (
                        <button type="button" onClick={() => apply(true)}>
                          Remove
                        </button>
                      )}
                      <button className="pill" type="submit">
                        <Check size={16} />
                        Save address
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ))}
            <small>
              Public addresses only. Saved on this device and checked through
              public network providers.
            </small>
          </dialog>
        </>
      )}
    </>
  );
}
