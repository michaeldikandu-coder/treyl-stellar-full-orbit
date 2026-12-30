import { genesis } from "./cards.ts";
import { bcs } from "@mysten/sui/bcs";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { Transaction } from "@mysten/sui/transactions";
import { isValidSuiAddress, normalizeStructTag } from "@mysten/sui/utils";
export const usdc =
  "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
export const client = new SuiGrpcClient({
  network: "mainnet",
  baseUrl: "https://fullnode.mainnet.sui.io:443",
});
export const address = (s: string) =>
  /^0x[0-9a-f]{64}$/.test(s) && isValidSuiAddress(s) && BigInt(s) > 0n;
export function units(s: string) {
  if (!/^\d{1,14}(\.\d{1,6})?$/.test(s))
    throw Error("Enter a dollar amount with up to six decimal places.");
  const [a, b = ""] = s.split(".");
  const n = BigInt(a) * 1000000n + BigInt(b.padEnd(6, "0"));
  if (!n || n > 18446744073709551615n)
    throw Error("Amount outside the supported range.");
  return n;
}
export function dollars(n: bigint) {
  const f = (n % 1000000n)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/, "")
    .padEnd(2, "0");
  return (n / 1000000n).toLocaleString("en-US") + "." + f;
}
export type Payment = { sender: string; recipient: string; amount: bigint };
export async function balance(owner: string) {
  const { balance } = await client.core.getBalance({ owner, coinType: usdc });
  return BigInt(balance.balance);
}
function validatePayment({ sender, recipient, amount }: Payment) {
  if (!address(sender) || !address(recipient) || sender === recipient)
    throw Error("Enter another full Sui wallet address.");
  if (amount < 1n || amount > 18446744073709551615n)
    throw Error("Invalid amount.");
}

// Sui protocol gasless token allowlist. Only offer assets also listed by the provider.
export const stableTypes = {
  USDC: usdc,
  USDSUI:
    "0x44f838219cf67b058f3b37907b655f226153c18e33dfcd0da559a844fea9b1c1::usdsui::USDSUI",
  USDY: "0x960b531667636f39e85867775f52f6b1f220a058c4de786905bdf761e06a56bb::usdy::USDY",
  FDUSD:
    "0xf16e6b723f242ec745dfd7634ad072c42d5c1d9ac9d62a39c381303eaa57693a::fdusd::FDUSD",
  AUSD: "0x2053d08c1e2bd02791056171aab0fd12bd7cd7efad2ab8f6b9c8902f14df2ff2::ausd::AUSD",
  USDB: "0xe14726c336e81b32328e92afc37345d159f5b550b09fa92bd43640cfdd0a0cfd::usdb::USDB",
} as const;
export type Stable = keyof typeof stableTypes;
export function gaslessUSDC(
  payment: Payment,
  epoch: bigint,
  asset: Stable = "USDC",
) {
  const token = stableTypes[asset];
  const { sender, recipient, amount } = payment;
  validatePayment(payment);
  if (amount < 10000n) throw Error("Enter at least 0.01 for zero SUI gas.");
  const tx = new Transaction();
  tx.setSender(sender);
  tx.setGasPrice(0);
  tx.setGasBudget(0);
  tx.setGasPayment([]);
  // Address balances have no owned gas coin. Bind validity before the first SDK simulation.
  tx.setExpiration({
    ValidDuring: {
      minEpoch: String(epoch),
      maxEpoch: String(epoch + 1n),
      minTimestamp: null,
      maxTimestamp: null,
      chain: genesis,
      nonce: crypto.getRandomValues(new Uint32Array(1))[0],
    },
  });
  tx.moveCall({
    target: "0x2::balance::send_funds",
    typeArguments: [token],
    arguments: [
      tx.balance({ type: token, balance: amount }),
      tx.pure.address(recipient),
    ],
  });
  return tx;
}

export async function reviewGaslessUSDC(
  payment: Payment,
  asset: Stable = "USDC",
) {
  const { systemState } = await client.core
    .getCurrentSystemState()
    .catch(() => {
      throw Error("Sui network unavailable. Try again.");
    });
  const tx = gaslessUSDC(payment, BigInt(systemState.epoch), asset);
  const unavailable = (): never => {
    throw Error("Sui couldn’t verify a zero-fee transfer. Try again.");
  };
  const bytes = await tx.build({ client }).catch(unavailable),
    digest = await tx.getDigest();
  const simulation = await client.core
    .simulateTransaction({
      transaction: bytes,
      include: { balanceChanges: true, effects: true },
    })
    .catch(unavailable);
  const gas = tx.getData().gasData;
  if (gas.price !== "0" || gas.budget !== "0" || gas.payment?.length !== 0)
    throw Error("Unexpected network fee.");
  if (!simulation.Transaction?.effects.status.success)
    throw Error("Sui rejected the zero-fee transfer.");
  check(payment, simulation.Transaction, asset);
  if (
    !simulation.Transaction.balanceChanges.every(
      (c) => BigInt(c.amount) === 0n || c.coinType === stableTypes[asset],
    )
  )
    throw Error("Unexpected balance changes.");
  return { tx, bytes, digest };
}

export async function transfer(paymentRequest: Payment) {
  validatePayment(paymentRequest);
  const { sender, recipient, amount } = paymentRequest;
  const tx = new Transaction();
  tx.setSender(sender);
  const payment = await split(tx, sender, amount);
  tx.transferObjects([payment], recipient);
  return tx;
}
async function split(tx: Transaction, sender: string, amount: bigint) {
  const coins = [];
  let cursor: string | null | undefined;
  let left = amount;
  do {
    const page = await client.core.listCoins({
      owner: sender,
      coinType: usdc,
      cursor,
    });
    for (const c of page.objects) {
      if (BigInt(c.balance) === 0n) continue;
      coins.push(tx.object(c.objectId));
      left -= BigInt(c.balance);
      if (left <= 0n) break;
    }
    cursor = page.cursor;
  } while (left > 0n && cursor);
  if (left > 0n) throw Error("Insufficient USDC.");
  if (coins.length > 1) tx.mergeCoins(coins[0], coins.slice(1));
  const [payment] = tx.splitCoins(coins[0], [tx.pure.u64(amount)]);
  return payment;
}
export function check(
  p: Payment,
  r: {
    sender: string;
    status: { success: boolean };
    balanceChanges: { coinType: string; amount: string; address: string }[];
  },
  asset: Stable = "USDC",
) {
  validatePayment(p);
  const changes = r.balanceChanges.filter(
    (c) => normalizeStructTag(c.coinType) === stableTypes[asset],
  );
  if (
    !r.status.success ||
    r.sender !== p.sender ||
    changes.length !== 2 ||
    !changes.some(
      (c) => c.address === p.sender && BigInt(c.amount) === -p.amount,
    ) ||
    !changes.some(
      (c) => c.address === p.recipient && BigInt(c.amount) === p.amount,
    )
  )
    throw Error("Transfer effects did not match the payment.");
}
export async function verify(
  digest: string,
  p: Payment,
  asset: Stable = "USDC",
) {
  const result = await client.core.waitForTransaction({
    digest,
    include: { effects: true, balanceChanges: true },
  });
  const r = result.Transaction;
  if (!r || r.digest !== digest || !r.effects.status.success)
    throw Error("Transaction unsuccessful or unverified.");
  check(p, r, asset);
  return r.digest;
}

export const packageId = process.env.NEXT_PUBLIC_MAINNET_POOL_PACKAGE || "";
const share = bcs.struct("Share", {
  payer: bcs.Address,
  amount: bcs.U64,
  at: bcs.U64,
  refunded: bcs.Bool,
});
const pool = bcs.struct("Pool", {
  id: bcs.Address,
  creator: bcs.Address,
  recipient: bcs.Address,
  target: bcs.U64,
  suggested: bcs.U64,
  deadline: bcs.U64,
  funds: bcs.U64,
  shares: bcs.vector(share),
  receipt: bcs.option(bcs.Address),
});
const proof = bcs.struct("Receipt", {
  id: bcs.Address,
  pool: bcs.Address,
  recipient: bcs.Address,
  amount: bcs.U64,
  at: bcs.U64,
});
export type Bill = Awaited<ReturnType<typeof readBill>>;
function moduleName() {
  if (!address(packageId))
    throw Error("Pay Together is awaiting contract publication.");
  return packageId + "::together::";
}
async function object(id: string, name: string) {
  if (!address(id)) throw Error("Invalid bill ID.");
  const type = moduleName() + name + "<" + usdc + ">";
  const { object: o } = await client.core.getObject({
    objectId: id,
    include: { content: true, previousTransaction: true },
  });
  if (normalizeStructTag(o.type) !== normalizeStructTag(type))
    throw Error("Unrecognized bill or asset.");
  return o;
}
export async function readBill(id: string) {
  const o = await object(id, "Pool");
  const value = pool.parse(o.content);
  if (value.id !== id) throw Error("Wrong bill.");
  if (value.receipt) {
    const receipt = await object(value.receipt, "Receipt");
    const r = proof.parse(receipt.content);
    if (
      r.pool !== id ||
      r.recipient !== value.recipient ||
      r.amount !== value.target ||
      r.id !== value.receipt ||
      receipt.previousTransaction !== o.previousTransaction
    )
      throw Error("Receipt mismatch.");
  }
  return { ...value, digest: o.previousTransaction };
}
export type Operation =
  | {
      kind: "create";
      recipient: string;
      target: bigint;
      suggested: bigint;
      deadline: number;
    }
  | { kind: "contribute"; bill: Bill; amount: bigint }
  | { kind: "reclaim"; bill: Bill; index: number };
export async function groupTx(sender: string, op: Operation) {
  const tx = new Transaction();
  tx.setSender(sender);
  const target = moduleName() + op.kind;
  const args = [];
  if (op.kind === "create") {
    if (
      !address(op.recipient) ||
      op.suggested < 1n ||
      op.suggested > op.target ||
      !Number.isSafeInteger(op.deadline) ||
      op.deadline <= Date.now()
    )
      throw Error("Check the recipient, share and deadline.");
    args.push(
      tx.pure.address(op.recipient),
      tx.pure.u64(op.target),
      tx.pure.u64(op.suggested),
      tx.pure.u64(op.deadline),
    );
  } else {
    const b = op.bill;
    if (b.receipt) throw Error("Already paid.");
    args.push(tx.object(b.id));
    if (op.kind === "contribute") {
      if (
        Date.now() >= Number(b.deadline) ||
        op.amount < 1n ||
        op.amount + BigInt(b.funds) > BigInt(b.target)
      )
        throw Error("This payment is closed or exceeds the remaining amount.");
      args.push(await split(tx, sender, op.amount));
    } else {
      const s = b.shares[op.index];
      if (Date.now() < Number(b.deadline) || s?.payer !== sender || s.refunded)
        throw Error("This share cannot be reclaimed.");
      args.push(tx.pure.u64(op.index));
    }
  }
  args.push(tx.object.clock());
  tx.moveCall({ target, typeArguments: [usdc], arguments: args });
  return tx;
}
const event = bcs.struct("Payment", {
  pool: bcs.Address,
  payer: bcs.Address,
  amount: bcs.U64,
  refunded: bcs.Bool,
  receipt: bcs.option(bcs.Address),
});
export async function confirmedBill(
  digest: string,
  sender: string,
  op: Operation,
) {
  const { Transaction: r } = await client.core.waitForTransaction({
    digest,
    include: {
      effects: true,
      objectTypes: true,
      events: true,
      balanceChanges: true,
    },
  });
  if (!r?.effects.status.success || r.sender !== sender || r.digest !== digest)
    throw Error("Payment not verified. Refresh the bill before retrying.");
  if (op.kind === "create") {
    const id = Object.keys(r.objectTypes).find(
      (k) => r.objectTypes[k] === moduleName() + "Pool<" + usdc + ">",
    );
    if (!id) throw Error("No pool created.");
    const b = await readBill(id);
    if (
      b.creator !== sender ||
      b.recipient !== op.recipient ||
      BigInt(b.target) !== op.target ||
      BigInt(b.suggested) !== op.suggested ||
      Number(b.deadline) !== op.deadline
    )
      throw Error("Bill terms mismatch.");
    return b;
  }
  const e = r.events.find((e) => e.eventType === moduleName() + "Payment");
  if (!e) throw Error("Missing payment event.");
  const v = event.parse(e.bcs);
  const amount =
    op.kind === "contribute"
      ? op.amount
      : BigInt(op.bill.shares[op.index].amount);
  if (
    v.pool !== op.bill.id ||
    v.payer !== sender ||
    v.refunded !== (op.kind === "reclaim") ||
    BigInt(v.amount) !== amount
  )
    throw Error("Contribution mismatch.");
  const updated = await readBill(v.pool);
  if (v.receipt && (updated.receipt !== v.receipt || updated.digest !== digest))
    throw Error("Settlement not verified.");
  return updated;
}

export function splitShares(total: bigint, people: number) {
  if (
    !Number.isInteger(people) ||
    people < 2 ||
    people > 256 ||
    total < BigInt(people)
  )
    throw Error("Enter an amount of at least one micro-USDC per person.");
  const count = BigInt(people);
  const base = total / count;
  const extra = Number(total % count);
  return [
    { count: people - extra, amount: base },
    { count: extra, amount: base + 1n },
  ].filter((group) => group.count > 0);
}

export function requestPath(recipient: string, amount?: bigint) {
  if (!address(recipient)) throw Error("Invalid recipient.");
  const path = "/?network=mainnet&pay=" + recipient;
  if (amount === undefined) return path;
  const value = dollars(amount).replaceAll(",", "");
  if (units(value) !== amount) throw Error("Invalid amount.");
  return path + "&amount=" + value;
}

export function parseScanLink(text: string, origin: string): string {
  const u = new URL(text);
  if (u.origin !== origin || u.pathname !== "/" || u.username || u.password)
    throw Error("Invalid Treyl URL");
  const q = u.searchParams;
  for (const key of [
    "checkout",
    "publication",
    "bill",
    "pay",
    "amount",
    "network",
  ]) {
    if (q.getAll(key).length > 1) throw Error("Duplicate payment field");
  }
  if (
    (q.has("pay") || q.has("bill") || q.has("network")) &&
    q.get("network") !== "mainnet"
  )
    throw Error("Ask for a new payment link.");
  const invoice = q.get("checkout");
  const publication = q.get("publication");
  const bill = q.get("bill");
  const to = q.get("pay");
  const amount = q.get("amount");
  if (invoice !== null || publication !== null) {
    if (
      invoice &&
      address(invoice) &&
      publication &&
      /^[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(publication) &&
      bill === null &&
      to === null &&
      amount === null
    )
      return (
        "/?wallet=Cards&publication=" + publication + "&checkout=" + invoice
      );
  } else if (bill !== null) {
    if (address(bill) && to === null && amount === null)
      return "/?network=mainnet&bill=" + bill;
  } else if (to && address(to)) {
    if (amount !== null) units(amount);
    return "/?network=mainnet&pay=" + to + (amount ? "&amount=" + amount : "");
  }
  throw Error("Invalid Treyl payment link");
}
