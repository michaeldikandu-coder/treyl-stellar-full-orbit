import { base64 } from "@scure/base";
import { parseUnits, isAddress } from "viem";
import { reviewGaslessUSDC, client, units, verify, address } from "./index.ts";
import { checkChain } from "./cards.ts";
import { mist, formatSui, reviewSui, sendSui, verifySui } from "./sui.ts";
import {
  prepareWithdrawal,
  confirmWithdrawal,
  reviewXlmConversion,
  checkCashDestination,
  verifyStellarDelivery,
} from "./withdraw.ts";
import {
  nativeBalance,
  type NativeAccounts,
  type unlockNativeAccounts,
} from "./native.ts";

export const sources = [
  { chain: "stellar", asset: "USDC", name: "Stellar", decimals: 6 },
  { chain: "sui", asset: "SUI", name: "Sui", decimals: 9 },
  { chain: "sui", asset: "USDC", name: "Sui", decimals: 6 },
  { chain: "stellar", asset: "XLM", name: "Stellar", decimals: 7 },
  { chain: "base", asset: "ETH", name: "Base", decimals: 18 },
  { chain: "base", asset: "USDC", name: "Base", decimals: 6 },
] as const;
export type Source = (typeof sources)[number];
type Wallet = Parameters<typeof unlockNativeAccounts>[0];
type Intent = {
  chain: string;
  asset: string;
  source: string;
  stellar: string;
  nonce: string;
  amount: string;
  id?: string;
  hash?: string;
  minimum?: string;
  deposit?: string;
};
type Order = {
  id: string;
  deposit: string;
  expected: string;
  minimum: string;
  status: string;
  payment: string;
  delivery: string;
  received: string;
  expires: string;
};
export type Convert = (conversion: Intent) => Promise<Order>;
export type Pending = {
  intent: Intent;
  hash: string;
  minimum: string;
  deposit: string;
  fee: string;
};
export type ConversionReview = {
  expected: string;
  minimum: string;
  fee: string;
  send: (save: (row: Pending) => void) => Promise<void>;
};
function ensure(ok: unknown): asserts ok {
  if (!ok) throw Error("Couldn’t verify this conversion.");
}
// Stellar can report seven places. Never round available funds up.
export function fitsCashBudget(total: string, available: string) {
  if (
    !/^\d{1,12}(?:\.\d{1,6}0?)?$/.test(total) ||
    !/^\d{1,12}(?:\.\d{1,7})?$/.test(available)
  )
    return false;
  const cost = parseUnits(total, 7) / 10n;
  return cost > 0n && cost <= parseUnits(available, 7) / 10n;
}

export function parseSource(s: Source, amount: string) {
  const fraction = amount.split(".")[1] ?? "";
  if (
    !/^(0|[1-9]\d{0,18})(\.\d+)?$/.test(amount) ||
    fraction.length > s.decimals
  )
    throw Error("Enter a valid " + s.asset + " amount.");
  const n = parseUnits(amount, s.decimals);
  if (n <= 0n) throw Error("Enter a positive amount.");
  return n;
}
export async function reviewConversion(
  wallet: Wallet,
  accounts: NativeAccounts,
  s: Source,
  amount: string,
  convert: Convert,
): Promise<ConversionReview> {
  const value = parseSource(s, amount);
  const stellar = accounts["Stellar Mainnet"],
    network = `${s.name} Mainnet` as const;
  const source = accounts[network];
  ensure(accounts["Sui Mainnet"] === wallet.toSuiAddress());
  const signal = AbortSignal.timeout(12000);
  const destination = await nativeBalance("Stellar Mainnet", stellar, signal);
  if (!destination.active || destination.usdc === null)
    throw Error("Activate Stellar and enable USDC in Wallets first.");
  const balance =
    network === "Stellar Mainnet"
      ? destination
      : await nativeBalance(network, source, signal);
  if (value > (s.asset === "USDC" ? (balance.usdc ?? 0n) : balance.native))
    throw Error("Insufficient " + s.asset + " balance.");
  const intent: Intent = {
    stellar,
    source,
    chain: s.chain,
    asset: s.asset,
    amount,
    nonce: Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join(""),
  };
  if (s.chain === "stellar") {
    ensure(s.asset === "XLM");
    const x = await reviewXlmConversion(stellar, amount);
    return {
      ...x,
      send: (save) =>
        x.send(wallet, async (hash) =>
          save({
            intent,
            hash,
            minimum: x.minimum,
            deposit: stellar,
            fee: x.fee,
          }),
        ),
    };
  }
  if (s.chain === "sui" && s.asset === "USDC" && value < 10000n)
    throw Error("Enter at least 0.01 USDC for zero SUI gas.");
  const order = await convert(intent);
  const { id, deposit, minimum, expected } = order;
  const expiry = Date.parse(order.expires);
  ensure(
    order.status === "awaiting_deposit" &&
      /^swp_[\w-]{8,64}$/.test(id) &&
      expiry > Date.now() + 30000 &&
      /^\d+(\.\d{1,7})?$/.test(minimum) &&
      /^\d+(\.\d{1,7})?$/.test(expected) &&
      parseUnits(minimum, 7) > 0n &&
      parseUnits(expected, 7) >= parseUnits(minimum, 7),
  );
  await checkCashDestination(stellar, expected);
  intent.id = id;
  let used = false;
  async function claim(
    hash: string,
    fee: string,
    save: (row: Pending) => void,
  ) {
    ensure(!used && Date.now() + 15000 < expiry);
    used = true;
    const fresh = await convert({ ...intent, hash, minimum, deposit });
    ensure(
      fresh.id === id &&
        fresh.status === "awaiting_deposit" &&
        fresh.deposit === deposit &&
        fresh.minimum === minimum &&
        Math.min(Date.parse(fresh.expires), expiry) > Date.now() + 5000,
    );
    save({ intent, hash, fee, minimum, deposit });
  }
  if (s.chain === "base") {
    ensure(isAddress(deposit));
    const tx = await prepareWithdrawal(
      {
        network: "Base Mainnet",
        asset: s.asset,
        from: source,
        to: deposit,
        amount,
        memo: "",
      },
      expiry - 5000,
    );
    return {
      minimum,
      expected,
      fee: tx.fee,
      send: (save) => tx.send(wallet, (row) => claim(row.hash, row.fee, save)),
    };
  }
  ensure(address(deposit));
  if (s.asset === "SUI") {
    const tx = await reviewSui({
      sender: source,
      recipient: deposit,
      amount: value,
    });
    const fee = formatSui(tx.fee) + " SUI";
    return {
      minimum,
      expected,
      fee,
      async send(save) {
        await sendSui(tx, wallet, () => claim(tx.digest, fee, save));
      },
    };
  }
  await checkChain(client);
  const payment = { sender: source, recipient: deposit, amount: value };
  const { bytes, digest } = await reviewGaslessUSDC(payment);
  const fee = "0 SUI";
  return {
    minimum,
    expected,
    fee,
    async send(save) {
      const signed = await wallet.signTransaction(bytes);
      ensure(signed.bytes === base64.encode(bytes));
      await claim(digest, fee, save);
      const result = await client.core.executeTransaction({
        transaction: bytes,
        signatures: [signed.signature],
      });
      ensure(result.Transaction?.digest === digest);
      await verify(digest, payment);
    },
  };
}

export async function checkConversion(
  p: Pending,
  accounts: NativeAccounts,
  convert: Convert,
) {
  const { intent, deposit, fee, hash, minimum } = p;
  const { stellar, source, amount, chain, asset } = intent;
  const s = sources.find((v) => v.chain === chain && v.asset === asset);
  ensure(
    s &&
      accounts[`${s.name} Mainnet`] === source &&
      accounts["Stellar Mainnet"] === stellar,
  );
  if (chain === "stellar") {
    ensure(asset === "XLM");
    return verifyStellarDelivery(stellar, hash, minimum, undefined, amount);
  }
  ensure(intent.id && /^swp_[\w-]{8,64}$/.test(intent.id));
  const order = await convert({ ...intent, hash: undefined });
  ensure(
    order.id === intent.id &&
      order.deposit === deposit &&
      order.minimum === minimum,
  );
  if (
    ["expired", "failed", "incomplete", "refunded", "cancelled"].includes(
      order.status,
    )
  )
    throw Error(
      "Conversion " + order.status + ". Check your wallet before retrying.",
    );
  if (order.status !== "completed") return null;
  ensure(order.payment === hash && order.received);
  if (chain === "base") {
    ensure(asset === "ETH" || asset === "USDC");
    const result = await confirmWithdrawal(
      {
        network: "Base Mainnet",
        from: source,
        to: deposit,
        asset,
        amount,
        memo: "",
        hash,
        fee,
        created: 0,
      },
      source,
    );
    ensure(result.status === "Confirmed");
  } else if (asset === "SUI") {
    await verifySui({
      sender: source,
      recipient: deposit,
      amount: mist(amount),
      fee: mist(fee.split(" ")[0]),
      digest: hash,
    });
  } else {
    await verify(hash, {
      sender: source,
      recipient: deposit,
      amount: units(amount),
    });
  }
  return verifyStellarDelivery(
    stellar,
    order.delivery,
    minimum,
    order.received,
  );
}

// Indicative collection rate only. Never used for payout verification.
export function estimateNaira(usdc: string, rate: number) {
  if (
    !/^\d{1,12}(\.\d{1,6})?$/.test(usdc) ||
    !Number.isFinite(rate) ||
    rate <= 0 ||
    rate > 1000000
  )
    throw Error("Invalid estimate");
  return Number(
    (parseUnits(usdc, 6) * BigInt(Math.floor(rate * 100))) / 100000000n,
  );
}

// Collection orders accept whole naira. Round up only the estimated funding requirement.
export function depositNaira(usd: string, rate: number, fee: number) {
  if (
    !/^\d{1,6}(\.\d{0,6})?$/.test(usd) ||
    !Number.isSafeInteger(Math.round(rate * 1e6)) ||
    rate <= 0 ||
    rate > 1e6 ||
    !Number.isInteger(fee) ||
    fee < 0 ||
    fee >= 10000
  )
    return 0;
  const numerator =
    parseUnits(usd.replace(/\.$/, ""), 6) *
    BigInt(Math.round(rate * 1e6)) *
    10000n;
  const denominator = 1000000000000n * BigInt(10000 - fee);
  return Number((numerator + denominator - 1n) / denominator);
}
