import { bcs } from "@mysten/sui/bcs";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import {
  normalizeStructTag,
  normalizeSuiAddress,
  isValidTransactionDigest,
  toBase64,
} from "@mysten/sui/utils";
import type { Signer } from "@mysten/sui/cryptography";
import artifact from "./card-package.json" with { type: "json" };
export const mainUSDC =
  "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
export const genesis = "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S";
export const mainnet = new SuiGrpcClient({
  network: "mainnet",
  baseUrl:
    process.env.NEXT_PUBLIC_MAINNET_GRPC ||
    "https://fullnode.mainnet.sui.io:443",
});
const card = bcs.struct("Card", {
  id: bcs.Address,
  owner: bcs.Address,
  funds: bcs.U64,
  frozen: bcs.Bool,
  single: bcs.Bool,
  used: bcs.Bool,
  per: bcs.U64,
  daily: bcs.U64,
  weekly: bcs.U64,
  merchants: bcs.vector(bcs.Address),
  day: bcs.U64,
  week: bcs.U64,
  spentDay: bcs.U64,
  spentWeek: bcs.U64,
});
const invoice = bcs.struct("Invoice", {
  id: bcs.Address,
  merchant: bcs.Address,
  amount: bcs.U64,
  expires: bcs.U64,
  cancelled: bcs.Bool,
  receipt: bcs.option(bcs.Address),
});
const proof = bcs.struct("Receipt", {
  id: bcs.Address,
  invoice: bcs.Address,
  card: bcs.Address,
  merchant: bcs.Address,
  payer: bcs.Address,
  amount: bcs.U64,
  paidAt: bcs.U64,
});
export type Card = ReturnType<typeof card.parse>;
export type Limits = {
  per: bigint;
  daily: bigint;
  weekly: bigint;
  merchants: string[];
};
export type Command =
  | { kind: "publish" }
  | { kind: "create"; single: boolean; limits: Limits }
  | { kind: "fund" | "withdraw"; card: string; amount: bigint }
  | { kind: "configure"; card: string; limits: Limits }
  | { kind: "set_frozen"; card: string; freeze: boolean }
  | { kind: "invoice"; amount: bigint; expires: number }
  | { kind: "cancel"; invoice: string }
  | { kind: "pay"; invoice: string; card: string };
export const artifactId = artifact.digest
  .map((x) => x.toString(16).padStart(2, "0"))
  .join("");
export async function checkChain(network = mainnet, signal?: AbortSignal) {
  if (
    (await network.core.getChainIdentifier({ signal })).chainIdentifier !==
    genesis
  )
    throw Error("Wrong Sui network.");
}
export async function mainnetWalletBalance(owner: string): Promise<bigint> {
  await checkChain();
  const { balance } = await mainnet.core.getBalance({
    owner,
    coinType: mainUSDC,
  });
  return BigInt(balance.balance);
}
export async function deployment(
  digest: string,
  build = artifact,
  publisher?: string,
) {
  if (!isValidTransactionDigest(digest))
    throw Error("Invalid publish transaction.");
  await checkChain();
  const { Transaction: t } = await mainnet.core.getTransaction({
    digest,
    include: { effects: true, bcs: true },
  });
  if (
    !t ||
    t.digest !== digest ||
    !t.effects.status.success ||
    (publisher && t.sender !== publisher)
  )
    throw Error("Cannot confirm package publication.");
  const cmds = Transaction.from(t.bcs).getData().commands;
  const pub = cmds[0]?.Publish;
  const writes = t.effects.changedObjects.filter(
    (x) => x.outputState === "PackageWrite",
  );
  if (
    !pub ||
    cmds.length !== 2 ||
    cmds[1].$kind !== "TransferObjects" ||
    writes.length !== 1 ||
    JSON.stringify(pub.modules) !== JSON.stringify(build.modules) ||
    JSON.stringify(pub.dependencies.map((x) => normalizeSuiAddress(x))) !==
      JSON.stringify(build.dependencies)
  )
    throw Error("Package does not match the reviewed build.");
  return writes[0].objectId;
}
export async function cards(owner: string, pkg: string) {
  await checkChain();
  const type = pkg + "::card::Card<" + mainUSDC + ">";
  const all: Card[] = [];
  let cursor: string | null = null;
  do {
    const page: import("@mysten/sui/client").SuiClientTypes.ListOwnedObjectsResponse<{
      content: true;
    }> = await mainnet.core.listOwnedObjects({
      owner,
      type,
      cursor,
      include: { content: true },
    });
    for (const obj of page.objects) {
      const c = card.parse(obj.content);
      if (
        c.owner !== owner ||
        c.id !== obj.objectId ||
        normalizeStructTag(obj.type) !== normalizeStructTag(type)
      )
        throw Error("Invalid card.");
      all.push(c);
    }
    cursor = page.hasNextPage ? page.cursor : null;
  } while (cursor);
  return all;
}
export async function checkout(pkg: string, id: string) {
  await checkChain();
  async function read(objectId: string, name: string) {
    const { object: o } = await mainnet.core.getObject({
      objectId,
      include: { content: true, previousTransaction: true },
    });
    if (o.type !== pkg + "::card::" + name || o.objectId !== objectId)
      throw Error("Invalid checkout object.");
    return o;
  }
  const o = await read(id, "Invoice");
  const i = invoice.parse(o.content);
  if (i.id !== id) throw Error("Invoice mismatch.");
  if (!i.receipt) return { ...i, proof: null, digest: o.previousTransaction };
  const p = await read(i.receipt, "Receipt");
  const r = proof.parse(p.content);
  if (
    r.invoice !== id ||
    r.id !== i.receipt ||
    r.merchant !== i.merchant ||
    r.amount !== i.amount ||
    !p.previousTransaction ||
    p.previousTransaction !== o.previousTransaction
  )
    throw Error("Receipt mismatch.");
  return { ...i, proof: r, digest: p.previousTransaction };
}
export type Invoice = Awaited<ReturnType<typeof checkout>>;
// Unfunded preview only. Never return the simulated bytes to the signing flow.
export async function estimatePublish(sender: string, build = artifact) {
  await checkChain();
  const tx = new Transaction();
  tx.setSender(sender);
  const [cap] = tx.publish({
    modules: build.modules,
    dependencies: build.dependencies,
  });
  tx.transferObjects([cap], sender);
  tx.setGasPayment([]);
  tx.setGasPrice((await mainnet.core.getReferenceGasPrice()).referenceGasPrice);
  tx.setGasBudget(5_000_000_000);
  const preview = await mainnet.core.simulateTransaction({
    transaction: await tx.build({ client: mainnet }),
    checksEnabled: false,
    include: { effects: true },
  });
  const gas = preview.Transaction?.effects.gasUsed;
  if (!gas) throw Error("Publishing estimate unavailable. Refresh and retry.");
  return (
    BigInt(gas.computationCost) +
    BigInt(gas.storageCost) -
    BigInt(gas.storageRebate)
  );
}

export async function buildCard(
  sender: string,
  pkg: string,
  op: Command,
  build = artifact,
) {
  await checkChain();
  const tx = new Transaction();
  tx.setSender(sender);
  if (op.kind === "publish") {
    const [cap] = tx.publish({
      modules: build.modules,
      dependencies: build.dependencies,
    });
    tx.transferObjects([cap], sender);
  } else {
    if (!/^0x[a-f0-9]{64}$/.test(pkg))
      throw Error("Publish the card package first.");
    const args = [];
    if ("card" in op) args.push(tx.object(op.card));
    if ("invoice" in op) args.push(tx.object(op.invoice));
    if ("limits" in op) {
      const l = op.limits;
      if (
        l.per < 1n ||
        l.daily < l.per ||
        l.weekly < l.daily ||
        l.merchants.length > 32
      )
        throw Error("Use increasing limits and at most 32 merchants.");
      args.push(
        tx.pure.u64(l.per),
        tx.pure.u64(l.daily),
        tx.pure.u64(l.weekly),
      );
      if (op.kind === "create") args.push(tx.pure.bool(op.single));
      args.push(tx.pure.vector("address", l.merchants));
    }
    if (op.kind === "fund") {
      const coins = [];
      let left = op.amount,
        cursor: string | null = null;
      do {
        const page = await mainnet.core.listCoins({
          owner: sender,
          coinType: mainUSDC,
          cursor,
        });
        for (const c of page.objects) {
          coins.push(tx.object(c.objectId));
          left -= BigInt(c.balance);
          if (left <= 0n) break;
        }
        cursor = page.hasNextPage ? page.cursor : null;
      } while (cursor && left > 0n);
      if (left > 0n) throw Error("Insufficient USDC.");
      if (coins.length > 1) tx.mergeCoins(coins[0], coins.slice(1));
      args.push(tx.splitCoins(coins[0], [tx.pure.u64(op.amount)])[0]);
    }
    if (op.kind === "withdraw") args.push(tx.pure.u64(op.amount));
    if (op.kind === "set_frozen") args.push(tx.pure.bool(op.freeze));
    if (op.kind === "invoice")
      args.push(tx.pure.u64(op.amount), tx.pure.u64(op.expires));
    if (op.kind === "invoice" || op.kind === "pay")
      args.push(tx.object.clock());
    tx.moveCall({
      target: pkg + "::card::" + op.kind,
      typeArguments:
        op.kind === "invoice" || op.kind === "cancel" ? [] : [mainUSDC],
      arguments: args,
    });
  }
  const bytes = await tx.build({ client: mainnet });
  const budget = tx.getData().gasData.budget;
  if (!budget) throw Error("Gas estimation failed.");
  const sim = await mainnet.core.simulateTransaction({ transaction: bytes });
  if (!sim.Transaction)
    throw Error(
      "Simulation failed. Check card rules, funds and invoice status.",
    );
  return { bytes, digest: await tx.getDigest(), budget, sender, op, pkg };
}
export type CardReview = Awaited<ReturnType<typeof buildCard>>;
export async function submitCard(
  q: CardReview,
  signer: Signer,
  onSigned: (digest: string) => void,
) {
  if (
    signer.toSuiAddress() !== q.sender ||
    (await Transaction.from(q.bytes).getDigest()) !== q.digest
  )
    throw Error("Review this operation again.");
  await checkChain();
  const signed = await signer.signTransaction(q.bytes);
  if (signed.bytes !== toBase64(q.bytes)) throw Error("Transaction changed.");
  onSigned(q.digest);
  const res = await mainnet.core.executeTransaction({
    transaction: q.bytes,
    signatures: [signed.signature],
  });
  if (!res.Transaction || res.Transaction.digest !== q.digest)
    throw Error("Submission unconfirmed. Check the digest before retrying.");
  const { Transaction: t } = await mainnet.core.waitForTransaction({
    digest: q.digest,
    include: { objectTypes: true, effects: true },
  });
  if (
    !t ||
    t.sender !== q.sender ||
    t.digest !== q.digest ||
    !t.effects.status.success
  )
    throw Error("Payment could not be verified.");
  return t;
}
