import { mainnet, mainUSDC, checkChain } from "./cards.ts";

export const networks = ["Stellar", "Base", "Ethereum"] as const;
export type Network = (typeof networks)[number];
export type Watch = Partial<Record<Network, string>>;
export function validPublicAddress(network: Network, value: string) {
  return network === "Stellar"
    ? /^G[A-Z2-7]{55}$/.test(value)
    : /^0x[0-9a-fA-F]{40}$/.test(value) && !/^0x0{40}$/.test(value);
}
export function suiValue(mist: bigint, microRate: bigint) {
  if (mist < 0n || microRate <= 0n) throw Error("Invalid amount or price.");
  return (mist * microRate) / 1000000000n;
}
// Only retry display reads. A failed request must never become a zero balance.
export async function portfolioRead<T>(
  signal: AbortSignal,
  read: (attempt: AbortSignal) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await read(AbortSignal.any([signal, AbortSignal.timeout(6000)]));
    } catch (error) {
      if (attempt || signal.aborted) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, 800));
    }
  }
}
export async function walletCoins(
  owner: string,
  signal = new AbortController().signal,
) {
  await portfolioRead(signal, (attempt) => checkChain(mainnet, attempt));
  const read = (coinType?: string) =>
    portfolioRead(signal, async (attempt) => {
      const result = await mainnet.core.getBalance({
        owner,
        coinType,
        signal: attempt,
      });
      return BigInt(result.balance.balance);
    }).catch(() => null);
  const [usdc, sui] = await Promise.all([read(mainUSDC), read()]);
  return { usdc, sui };
}

export function completeBalance(
  values: readonly (bigint | null | undefined)[],
) {
  let sum = 0n;
  for (const value of values) {
    if (value == null) return undefined;
    sum += value;
  }
  return sum;
}
export async function externalUSDC(
  network: Network,
  address: string,
  signal?: AbortSignal,
) {
  if (!validPublicAddress(network, address))
    throw Error("Enter a public address.");
  const result = await fetch("/api/v1/portfolio/usdc", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ network, address }),
    cache: "no-store",
    signal,
  });
  if (!result.ok) throw Error("Balance unavailable.");
  const data = await result.json();
  if (
    data.network !== network ||
    data.address !== address ||
    typeof data.micros !== "string" ||
    !/^\d{1,78}$/.test(data.micros)
  )
    throw Error("Invalid balance.");
  return BigInt(data.micros);
}
export const freshQuoteMs = 5 * 60_000;
export const maxQuoteMs = 15 * 60_000;

type MarketAsset = "SUI" | "ETH" | "XLM";
const quoteKey = (asset: MarketAsset) => "treyl.market.v1." + asset;
function decodeQuote(data: Record<string, unknown>, asset: MarketAsset) {
  const stamp = data.asOf;
  if (
    typeof stamp !== "number" ||
    !Number.isSafeInteger(stamp) ||
    stamp > Date.now() + 60000 ||
    Date.now() - stamp >= maxQuoteMs ||
    (data.source !== "CoinGecko" &&
      data.source !== "Binance" &&
      !(asset === "SUI" && data.source === "DeepBook")) ||
    typeof data.cached !== "boolean" ||
    typeof data.micros !== "string" ||
    !/^[1-9]\d{0,18}$/.test(data.micros)
  )
    throw Error("Invalid rate.");
  return {
    price: BigInt(data.micros),
    asOf: stamp,
    source: data.source,
    cached: data.cached,
  };
}

// Only public display rates are persisted, never wallet balances or swap quotes.
export function cachedMarketRate(asset: MarketAsset) {
  try {
    const raw = localStorage.getItem(quoteKey(asset));
    if (!raw) return;
    return { ...decodeQuote(JSON.parse(raw), asset), cached: true };
  } catch {
    return;
  }
}

export async function marketRate(
  signal: AbortSignal,
  asset: MarketAsset = "SUI",
) {
  const result = await fetch("/api/v1/market/" + asset.toLowerCase(), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(9500)]),
    cache: "no-store",
  });
  if (!result.ok) throw Error("Rate unavailable.");
  const q = decodeQuote(await result.json(), asset);
  if (!signal.aborted) {
    try {
      localStorage.setItem(
        quoteKey(asset),
        JSON.stringify({
          micros: q.price.toString(),
          asOf: q.asOf,
          source: q.source,
          cached: true,
        }),
      );
    } catch {
      /* Optional offline cache. */
    }
  }
  return q;
}

// A missing Stellar trustline is a known zero. A failed read is unknown.
export function totalUSDC(
  sui: bigint | null | undefined,
  stellar: { active: boolean; usdc: bigint | null } | null | undefined,
  base: bigint | null | undefined,
) {
  const values = [
    sui,
    stellar ? (stellar.active ? (stellar.usdc ?? 0n) : 0n) : stellar,
    base,
  ];
  if (values.includes(undefined)) return undefined;
  return completeBalance(values) ?? null;
}
