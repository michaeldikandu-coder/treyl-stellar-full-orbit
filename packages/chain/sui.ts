import {
  stableTypes,
  type Stable,
  reviewGaslessUSDC,
  verify,
} from "./index.ts";
import type { Signer } from "@mysten/sui/cryptography";
import { checkChain, mainnet } from "./cards.ts";
import { Transaction } from "@mysten/sui/transactions";
import { normalizeStructTag, toBase64 } from "@mysten/sui/utils";

const coinType = normalizeStructTag("0x2::sui::SUI");
const scale = 1_000_000_000n;
const max = (1n << 64n) - 1n;

export function mist(text: string) {
  if (!/^\d{1,11}(\.\d{1,9})?$/.test(text))
    throw Error("Enter a SUI amount with up to nine decimal places.");
  const [whole, fraction = ""] = text.split(".");
  const value = BigInt(whole) * scale + BigInt(fraction.padEnd(9, "0"));
  if (value < 1n || value > max) throw Error("Invalid SUI amount.");
  return value;
}
export function formatSui(value: bigint) {
  const fraction = (value % scale)
    .toString()
    .padStart(9, "0")
    .replace(/0+$/, "");
  return String(value / scale) + (fraction ? "." + fraction : "");
}
type Send = { sender: string; recipient: string; amount: bigint };
function validate(p: Send) {
  if (
    ![p.sender, p.recipient].every(
      (s) => /^0x[a-f0-9]{64}$/.test(s) && BigInt(s) > 0n,
    ) ||
    p.sender === p.recipient
  )
    throw Error("Enter another full Sui wallet address.");
  if (p.amount < 1n || p.amount > max) throw Error("Invalid SUI amount.");
}
export async function suiBalance(owner: string) {
  await checkChain();
  const { balance } = await mainnet.core.getBalance({ owner, coinType });
  return BigInt(balance.balance);
}

type Effects = {
  sender: string;
  status: { success: boolean };
  effects: {
    status: { success: boolean };
    gasUsed: {
      computationCost: string;
      storageCost: string;
      storageRebate: string;
    };
  };
  balanceChanges: { address: string; amount: string; coinType: string }[];
};
export function checkSui(p: Send & { fee: bigint }, result: Effects) {
  validate(p);
  const { computationCost, storageCost, storageRebate } =
    result.effects.gasUsed;
  const gas =
    BigInt(computationCost) + BigInt(storageCost) - BigInt(storageRebate);
  // Multiple gas coins can yield a storage rebate, even a net credit.
  const changes = result.balanceChanges;
  if (
    !result.status.success ||
    !result.effects.status.success ||
    result.sender !== p.sender ||
    p.fee <= 0n ||
    gas > p.fee ||
    changes.length !== 2 ||
    changes.some((c) => normalizeStructTag(c.coinType) !== coinType) ||
    !changes.some(
      (c) => c.address === p.recipient && BigInt(c.amount) === p.amount,
    ) ||
    !changes.some(
      (c) => c.address === p.sender && BigInt(c.amount) === -p.amount - gas,
    )
  )
    throw Error("SUI transfer effects did not match the payment.");
}

export async function reviewSui(p: Send) {
  validate(p);
  const total = await suiBalance(p.sender);
  if (total <= p.amount) throw Error("Leave enough SUI for the network fee.");
  const tx = new Transaction();
  tx.setSender(p.sender);
  const [coin] = tx.splitCoins(tx.gas, [tx.pure.u64(p.amount)]);
  tx.transferObjects([coin], p.recipient);
  const bytes = await tx.build({ client: mainnet });
  const fee = BigInt(tx.getData().gasData.budget ?? 0);
  if (fee <= 0n || p.amount + fee > total)
    throw Error("Not enough SUI for the amount and maximum fee.");
  const preview = await mainnet.core.simulateTransaction({
    transaction: bytes,
    include: { effects: true, balanceChanges: true },
  });
  if (!preview.Transaction)
    throw Error("SUI simulation failed. Check the amount and fee.");
  checkSui({ ...p, fee }, preview.Transaction);
  return { ...p, fee, bytes, digest: await tx.getDigest() };
}
export type SuiQuote = Awaited<ReturnType<typeof reviewSui>>;
export async function verifySui(q: Omit<SuiQuote, "bytes">) {
  await checkChain();
  const { Transaction: result } = await mainnet.core.waitForTransaction({
    digest: q.digest,
    include: { effects: true, balanceChanges: true },
  });
  if (!result || result.digest !== q.digest)
    throw Error(
      "SUI transfer unconfirmed. Check the transaction before retrying.",
    );
  checkSui(q, result);
  return {
    Asset: "SUI" as const,
    Sender: result.sender,
    Recipient: q.recipient,
    Amount: q.amount.toString(),
    Digest: result.digest,
    Timestamp: new Date(result.timestampMs ?? Date.now()).toISOString(),
  };
}
export async function sendSui(
  q: SuiQuote,
  signer: Signer,
  onSigned: () => void | Promise<void>,
) {
  await checkChain();
  const tx = Transaction.from(q.bytes);
  if (
    signer.toSuiAddress() !== q.sender ||
    tx.getData().sender !== q.sender ||
    (await tx.getDigest()) !== q.digest
  )
    throw Error("Wallet or payment changed. Review again.");
  const signed = await signer.signTransaction(q.bytes);
  if (signed.bytes !== toBase64(q.bytes))
    throw Error("The wallet changed this transaction.");
  await onSigned();
  const { Transaction: sent } = await mainnet.core.executeTransaction({
    transaction: q.bytes,
    signatures: [signed.signature],
  });
  if (!sent || sent.digest !== q.digest)
    throw Error(
      "Submission unconfirmed. Check the transaction before retrying.",
    );
  return verifySui(q);
}

export function checkDelivery(
  owner: string,
  amount: bigint,
  changes: Effects["balanceChanges"],
  asset: SwapToken = "USDC",
) {
  const credits = changes.filter(
    (c) =>
      c.address === owner &&
      normalizeStructTag(c.coinType) ===
        (asset === "SUI" ? coinType : stableTypes[asset]),
  );
  if (
    amount <= 0n ||
    credits.length !== 1 ||
    BigInt(credits[0].amount) !== amount
  )
    throw Error("The credit could not be verified.");
}

export async function verifyDelivery(
  owner: string,
  digest: string,
  amount: bigint,
  asset: SwapToken = "USDC",
) {
  await checkChain();
  const { Transaction: t } = await mainnet.core.getTransaction({
    digest,
    include: { effects: true, balanceChanges: true },
  });
  if (
    !t ||
    t.digest !== digest ||
    !t.status.success ||
    !t.effects.status.success
  )
    throw Error("Delivery is still unconfirmed.");
  if (t.sender === owner) throw Error("Unexpected delivery sender.");
  checkDelivery(owner, amount, t.balanceChanges, asset);
}

export type SwapToken = Stable | "SUI";
export function swapToken(asset: string): asset is SwapToken {
  return asset === "SUI" || Object.hasOwn(stableTypes, asset);
}
export async function swapBalance(owner: string, asset: SwapToken) {
  if (asset === "SUI") return suiBalance(owner);
  await checkChain();
  const { balance } = await mainnet.core.getBalance({
    owner,
    coinType: stableTypes[asset],
  });
  return BigInt(balance.balance);
}
export async function fundSwap(
  asset: SwapToken,
  p: Send,
  signer: Signer,
  save: (digest: string, fee: bigint) => Promise<void>,
) {
  await checkChain();
  if (signer.toSuiAddress() !== p.sender) throw Error("Wallet changed.");
  if (asset === "SUI") {
    const q = await reviewSui(p);
    if (q.fee > 10000000n) throw Error("Fee exceeds 0.01 SUI.");
    return sendSui(q, signer, () => save(q.digest, q.fee));
  }
  const { bytes, digest } = await reviewGaslessUSDC(p, asset);
  const signed = await signer.signTransaction(bytes);
  if (signed.bytes !== toBase64(bytes)) throw Error("Transaction changed.");
  await save(digest, 0n);
  const result = await mainnet.core.executeTransaction({
    transaction: bytes,
    signatures: [signed.signature],
  });
  if (result.Transaction?.digest !== digest) throw Error("Check swap status.");
  await verify(digest, p, asset);
}
