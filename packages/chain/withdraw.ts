import { StrKey } from "@stellar/stellar-sdk/base";
import { isAddress, zeroAddress } from "viem";

// All balances and fees
// are integer atomic units. USDC uses micros even on Stellar.
type Draft = {
  network: Network;
  asset: "USDC" | "XLM" | "ETH";
  from: string;
  to: string;
  amount: string;
  availableNative: bigint; // net of reserves and liabilities
  availableMicros: bigint;
  feeBudget: bigint;
};

export function reviewWithdrawalDraft(draft: Draft) {
  return validate(draft);
}

type Network = "Base Mainnet" | "Stellar Mainnet";
type Input = Omit<
  Draft,
  "network" | "availableNative" | "availableMicros" | "feeBudget"
> & { network: Network; memo: string; memoType?: "id" };
function validate(draft: Draft) {
  const {
    network,
    asset,
    from,
    to,
    amount,
    feeBudget,
    availableNative,
    availableMicros,
  } = draft;
  const stellar = network === "Stellar Mainnet";
  if (
    (!stellar && network !== "Base Mainnet") ||
    (asset !== "USDC" && asset !== (stellar ? "XLM" : "ETH"))
  )
    throw Error("Unsupported network or asset.");
  const valid = (address: string) =>
    stellar
      ? StrKey.isValidEd25519PublicKey(address)
      : isAddress(address) && address !== zeroAddress;
  if (!valid(from) || !valid(to) || from.toLowerCase() === to.toLowerCase())
    throw Error("Invalid withdrawal addresses.");
  const decimals = asset === "USDC" ? 6 : stellar ? 7 : 18;
  if (amount.length > 98 || !/^(0|[1-9]\d*)(\.\d+)?$/.test(amount))
    throw Error("Invalid amount.");
  const [whole, fraction = ""] = amount.split(".");
  if (fraction.length > decimals) throw Error("Too many decimal places.");
  const units = BigInt(whole + fraction.padEnd(decimals, "0"));
  const chainUnits = stellar && asset === "USDC" ? units * 10n : units;
  if (units <= 0n || chainUnits >= 1n << (stellar ? 63n : 256n))
    throw Error("Amount out of range.");
  if (
    feeBudget <= 0n ||
    availableNative < feeBudget + (asset === "USDC" ? 0n : units) ||
    (asset === "USDC" && availableMicros < units)
  )
    throw Error("Insufficient balance or fee budget.");
  return Object.freeze({
    network,
    asset,
    from,
    to,
    units,
    chainUnits,
    feeBudget,
  });
}

import {
  Account,
  Asset,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk/base";
import { base64 } from "@scure/base";
import {
  createPublicClient,
  http,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  keccak256,
  serializeTransaction,
  toHex,
  hexToBytes,
  parseEventLogs,
  formatUnits,
  parseUnits,
  type Hex,
} from "viem";
import { base as baseChain } from "viem/chains";
import { estimateL1Fee } from "viem/op-stack";
import { authorizeWithdrawal } from "./native.ts";

const issuer = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const token = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const horizon = "https://horizon.stellar.org";
function baseClient(endpoint: string) {
  return createPublicClient({
    chain: baseChain,
    transport: http(endpoint, { retryCount: 0, timeout: 8000 }),
  });
}
type Wallet = Parameters<typeof authorizeWithdrawal>[0];
export type Withdrawal = Input & { hash: string; fee: string; created: number };
export type Review = {
  request: Readonly<Input>;
  fee: string;
  expires: number;
  send: (
    wallet: Wallet,
    save: (record: Withdrawal) => void | Promise<void>,
  ) => Promise<void>;
};
function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw Error("Network verification failed.");
}
async function read<T>(path: string): Promise<T> {
  const response = await fetch(horizon + path, {
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("Stellar request failed.");
  return response.json();
}
async function stellarNetwork() {
  requireMatch(
    (await read<{ network_passphrase: string }>("/")).network_passphrase ===
      Networks.PUBLIC,
  );
}
async function baseNetwork() {
  const primary = process.env.NEXT_PUBLIC_BASE_RPC;
  for (const endpoint of new Set([primary, "https://mainnet.base.org"])) {
    if (!endpoint?.startsWith("https://")) continue;
    try {
      const client = baseClient(endpoint);
      if ((await client.getChainId()) === 8453) return client;
    } catch {
      continue;
    }
  }
  throw Error("Base unavailable.");
}
type Line = {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
  selling_liabilities: string;
  buying_liabilities: string;
  limit: string;
  is_authorized: boolean;
};
type StellarAccount = {
  id: string;
  sequence: string;
  balances: Line[];
  data: Record<string, string>;
  subentry_count: number;
  num_sponsoring: number;
  num_sponsored: number;
  signers: { key: string; weight: number }[];
  thresholds: { med_threshold: number };
};
const usdc = (line: Line) =>
  line.asset_code === "USDC" &&
  line.asset_issuer === issuer &&
  line.is_authorized;
function stroops(amount: string) {
  requireMatch(/^\d+(\.\d{1,7})?$/.test(amount));
  return parseUnits(amount, 7);
}
function available(line: Line) {
  return stroops(line.balance) - stroops(line.selling_liabilities);
}
function validateInput(request: Input) {
  const { network, memo } = request;
  requireMatch(network === "Stellar Mainnet" || network === "Base Mainnet");
  requireMatch(
    typeof memo === "string" &&
      new TextEncoder().encode(memo).length <= 28 &&
      !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(memo) &&
      (!memo || network === "Stellar Mainnet"),
  );
  if (request.memoType !== undefined)
    requireMatch(
      request.memoType === "id" &&
        network === "Stellar Mainnet" &&
        /^(0|[1-9]\d{0,19})$/.test(memo) &&
        BigInt(memo) < 1n << 64n,
    );
  const max = 1n << 256n;
  return validate({
    ...request,
    availableNative: max,
    availableMicros: max,
    feeBudget: 1n,
  });
}
export async function prepareWithdrawal(
  input: Input,
  deadline?: number,
): Promise<Review> {
  const request = Object.freeze({
    network: input.network,
    asset: input.asset,
    from: input.from,
    to: input.to,
    amount: input.amount,
    memo: input.memo,
    memoType: input.memoType,
  });
  const { from, to, asset, network, memo } = request;
  const { units, chainUnits } = validateInput(request);
  const expires = Math.min(Date.now() + 120000, deadline ?? Infinity);
  requireMatch(Number.isFinite(expires) && expires > Date.now());
  let used = false;
  function checkTime() {
    if (Date.now() >= expires) throw Error("Review expired.");
  }
  function start() {
    checkTime();
    requireMatch(!used);
    used = true;
  }
  if (network === "Stellar Mainnet") {
    await stellarNetwork();
    const [src, dst, ledgers, stats] = await Promise.all([
      read<StellarAccount>("/accounts/" + from),
      read<StellarAccount>("/accounts/" + to),
      read<{
        _embedded: {
          records: {
            base_reserve_in_stroops: number;
            base_fee_in_stroops: number;
          }[];
        };
      }>("/ledgers?order=desc&limit=1"),
      read<{ fee_charged: { p90: string } }>("/fee_stats"),
    ]);
    requireMatch(
      src.id === from &&
        dst.id === to &&
        src.signers.some(
          (s) =>
            s.key === from &&
            s.weight > 0 &&
            s.weight >= src.thresholds.med_threshold,
        ),
    );
    if (dst.data["config.memo_required"] === "MQ==" && !memo)
      throw Error("Recipient requires a memo.");
    const ledger = ledgers._embedded.records[0];
    const reserve =
      BigInt(2 + src.subentry_count + src.num_sponsoring - src.num_sponsored) *
      BigInt(ledger.base_reserve_in_stroops);
    const native = src.balances.find((l) => l.asset_type === "native");
    requireMatch(native && reserve >= 0n);
    const usd = src.balances.find(usdc);
    if (asset === "USDC" && !usd)
      throw Error("Enable Stellar USDC in Wallets first.");
    if (asset === "USDC") {
      const target = dst.balances.find(usdc);
      requireMatch(
        usd &&
          target &&
          stroops(target.limit) -
            stroops(target.balance) -
            stroops(target.buying_liabilities) >=
            chainUnits,
      );
    }
    const feeBudget = BigInt(
      Math.max(ledger.base_fee_in_stroops, Number(stats.fee_charged.p90)),
    );
    validate({
      ...request,
      availableNative: available(native) - reserve,
      availableMicros: usd ? available(usd) / 10n : 0n,
      feeBudget,
    });
    const builder = new TransactionBuilder(new Account(from, src.sequence), {
      fee: String(feeBudget),
      networkPassphrase: Networks.PUBLIC,
      timebounds: { minTime: 0, maxTime: Math.floor(expires / 1000) },
    });
    builder.addOperation(
      Operation.payment({
        destination: to,
        amount: formatUnits(chainUnits, 7),
        asset: asset === "XLM" ? Asset.native() : new Asset("USDC", issuer),
      }),
    );
    if (memo)
      builder.addMemo(
        request.memoType === "id" ? Memo.id(memo) : Memo.text(memo),
      );
    const tx = builder.build(),
      digest = tx.hash(),
      hash = toHex(digest).slice(2),
      fee = formatUnits(feeBudget, 7) + " XLM";
    return {
      request,
      expires,
      fee,
      async send(wallet, save) {
        start();
        const signature = await authorizeWithdrawal(
          wallet,
          network,
          from,
          digest,
        );
        checkTime();
        tx.addSignature(from, base64.encode(signature));
        const body = new URLSearchParams({ tx: tx.toXDR() });
        await save({ ...request, hash, fee, created: Date.now() });
        checkTime();
        const res = await fetch(horizon + "/transactions", {
          method: "POST",
          body,
          signal: AbortSignal.timeout(30000),
        });
        requireMatch(res.ok && (await res.json()).hash === hash);
      },
    };
  }
  const base = await baseNetwork();
  requireMatch(
    isAddress(from) &&
      isAddress(to) &&
      to.toLowerCase() !== token &&
      BigInt(to) > 65535n,
  );
  const transfer = baseTransfer(asset, to, units);
  if (asset === "ETH") requireMatch(!(await base.getCode({ address: to })));
  const [balance, usd, nonce, fees, gasEstimate, simulation] =
    await Promise.all([
      base.getBalance({ address: from, blockTag: "pending" }),
      asset === "USDC"
        ? base.readContract({
            address: token,
            abi: erc20Abi,
            functionName: "balanceOf",
            args: [from],
          })
        : 0n,
      base.getTransactionCount({ address: from, blockTag: "pending" }),
      base.estimateFeesPerGas(),
      base.estimateGas({ ...transfer, account: from }),
      base.call({ ...transfer, account: from }),
    ]);
  if (asset === "USDC")
    requireMatch(simulation.data === toHex(1n, { size: 32 }));
  const gas = (gasEstimate * 12n) / 10n;
  const tx = {
    ...transfer,
    type: "eip1559" as const,
    chainId: 8453,
    nonce,
    gas,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
  };
  const l1 = await estimateL1Fee(base, { ...tx, account: from });
  const feeBudget = gas * tx.maxFeePerGas + l1;
  validate({
    ...request,
    availableNative: balance,
    availableMicros: usd,
    feeBudget,
  });
  const digest = hexToBytes(keccak256(serializeTransaction(tx))),
    fee = formatUnits(feeBudget, 18) + " ETH";
  return {
    request,
    expires,
    fee,
    async send(wallet, save) {
      start();
      const signature = await authorizeWithdrawal(
        wallet,
        network,
        from,
        digest,
      );
      requireMatch(
        signature[0] <= 1 &&
          (await base.getTransactionCount({
            address: from,
            blockTag: "pending",
          })) === nonce,
      );
      checkTime();
      const raw = serializeTransaction(tx, {
        r: toHex(signature.slice(1, 33)),
        s: toHex(signature.slice(33)),
        yParity: signature[0],
      });
      const hash = keccak256(raw);
      await save({ ...request, hash, fee, created: Date.now() });
      checkTime();
      requireMatch(
        (await base.sendRawTransaction({ serializedTransaction: raw })) ===
          hash,
      );
    },
  };
}
function baseTransfer(asset: Input["asset"], to: Hex, units: bigint) {
  return asset === "ETH"
    ? { to, value: units, data: "0x" as const }
    : {
        to: token as Hex,
        value: 0n,
        data: encodeFunctionData({
          abi: erc20Abi,
          functionName: "transfer",
          args: [to, units],
        }),
      };
}

export type Confirmation = {
  status: "Confirmed" | "Failed";
  paid: string;
  time: number;
};
export function explorer({ network, hash }: Withdrawal) {
  if (network === "Stellar Mainnet" && /^[a-f0-9]{64}$/.test(hash))
    return "https://stellar.expert/explorer/public/tx/" + hash;
  if (network === "Base Mainnet" && /^0x[a-f0-9]{64}$/.test(hash))
    return "https://basescan.org/tx/" + hash;
  throw Error("Invalid transaction ID.");
}
export async function confirmWithdrawal(
  record: Withdrawal,
  owner: string,
): Promise<Confirmation> {
  const { network, from, to, hash, asset, memo } = record;
  requireMatch(from === owner);
  explorer(record);
  const { chainUnits, units } = validateInput(record);
  if (network === "Stellar Mainnet") {
    await stellarNetwork();
    const tx = await read<{
      hash: string;
      successful: boolean;
      source_account: string;
      operation_count: number;
      fee_charged: string;
      created_at: string;
      memo_type: string;
      memo?: string;
      envelope_xdr: string;
    }>("/transactions/" + hash);
    const envelope = TransactionBuilder.fromXDR(
      tx.envelope_xdr,
      Networks.PUBLIC,
    );
    requireMatch(
      "memo" in envelope &&
        envelope.source === from &&
        toHex(envelope.hash()).slice(2) === hash &&
        tx.hash === hash &&
        tx.source_account === from &&
        tx.operation_count === 1 &&
        typeof tx.successful === "boolean" &&
        (memo
          ? tx.memo_type === (record.memoType ?? "text") &&
            tx.memo === memo &&
            envelope.memo.type === tx.memo_type &&
            (tx.memo_type !== "id" || String(envelope.memo.value) === memo)
          : tx.memo_type === "none"),
    );
    const op = envelope.operations[0];
    requireMatch(
      envelope.operations.length === 1 &&
        op.type === "payment" &&
        op.destination === to &&
        (!op.source || op.source === from) &&
        stroops(op.amount) === chainUnits &&
        (asset === "XLM"
          ? op.asset.isNative()
          : op.asset.getCode() === "USDC" && op.asset.getIssuer() === issuer),
    );
    const time = Date.parse(tx.created_at);
    requireMatch(Number.isFinite(time) && /^\d+$/.test(tx.fee_charged));
    return {
      status: tx.successful ? "Confirmed" : "Failed",
      paid: formatUnits(BigInt(tx.fee_charged), 7) + " XLM",
      time,
    };
  }
  const base = await baseNetwork();
  requireMatch(isAddress(to) && isAddress(from) && hash.startsWith("0x"));
  const id = hash as Hex;
  const [tx, r] = await Promise.all([
    base.getTransaction({ hash: id }),
    base.getTransactionReceipt({ hash: id }),
  ]);
  const expected = baseTransfer(asset, to, units);
  requireMatch(
    tx.type === "eip1559" &&
      tx.hash === id &&
      tx.chainId === 8453 &&
      tx.from.toLowerCase() === from.toLowerCase() &&
      tx.to?.toLowerCase() === expected.to.toLowerCase() &&
      tx.value === expected.value &&
      tx.input === expected.data &&
      r.transactionHash === id &&
      r.from.toLowerCase() === from.toLowerCase() &&
      r.to?.toLowerCase() === expected.to.toLowerCase() &&
      r.blockHash === tx.blockHash &&
      r.blockNumber === tx.blockNumber &&
      (r.status === "success" || r.status === "reverted"),
  );
  const [block, head] = await Promise.all([
    base.getBlock({ blockNumber: r.blockNumber }),
    base.getBlockNumber({ cacheTime: 0 }),
  ]);
  requireMatch(
    block.hash === r.blockHash &&
      block.transactions.includes(id) &&
      head >= r.blockNumber + 1n,
  );
  if (r.status === "success" && asset === "USDC") {
    const events = parseEventLogs({
      abi: erc20Abi,
      eventName: "Transfer",
      logs: r.logs.filter((l) => l.address.toLowerCase() === token),
    });
    const event = events[0];
    requireMatch(
      events.length === 1 &&
        !event.removed &&
        event.transactionHash === id &&
        event.args.from.toLowerCase() === from.toLowerCase() &&
        event.args.to.toLowerCase() === to.toLowerCase() &&
        event.args.value === units,
    );
  }
  if (r.status === "success" && asset === "ETH")
    requireMatch(
      !(await base.getCode({ address: to, blockNumber: r.blockNumber })),
    );
  requireMatch(typeof r.l1Fee === "bigint");
  const paid = r.gasUsed * r.effectiveGasPrice + r.l1Fee;
  return {
    status: r.status === "success" ? "Confirmed" : "Failed",
    time: Number(block.timestamp) * 1000,
    paid: formatUnits(paid, 18) + " ETH",
  };
}

// An index is only a discovery aid. Never render its claims as verified receipts.
type IndexedBase = {
  hash: string;
  from: { hash: string };
  to: { hash: string };
  value: string;
  raw_input: Hex;
  timestamp?: string;
};
export function baseCandidate(from: string, item: IndexedBase): Withdrawal {
  requireMatch(
    item.from.hash.toLowerCase() === from.toLowerCase() &&
      /^\d{1,78}$/.test(item.value),
  );
  const common = {
    from,
    network: "Base Mainnet" as const,
    hash: item.hash,
    memo: "",
    fee: "",
    created: 0,
  };
  if (item.raw_input === "0x")
    return {
      ...common,
      to: item.to.hash,
      asset: "ETH",
      amount: formatUnits(BigInt(item.value), 18),
    };
  requireMatch(
    item.to.hash.toLowerCase() === token &&
      item.value === "0" &&
      item.raw_input.length === 138,
  );
  const decoded = decodeFunctionData({ abi: erc20Abi, data: item.raw_input });
  requireMatch(decoded.functionName === "transfer");
  return {
    ...common,
    to: decoded.args[0],
    asset: "USDC",
    amount: formatUnits(decoded.args[1], 6),
  };
}
type IndexedStellar = {
  hash: string;
  source_account: string;
  created_at: string;
  memo_type: string;
  memo?: string;
  envelope_xdr: string;
};
function stellarCandidate(from: string, item: IndexedStellar): Withdrawal {
  requireMatch(item.source_account === from);
  const tx = TransactionBuilder.fromXDR(item.envelope_xdr, Networks.PUBLIC);
  const op = tx.operations[0];
  requireMatch(tx.operations.length === 1 && op.type === "payment");
  const amount = stroops(op.amount);
  return {
    from,
    network: "Stellar Mainnet",
    hash: item.hash,
    to: op.destination,
    asset: op.asset.isNative() ? "XLM" : "USDC",
    amount: formatUnits(amount, 7),
    memo: ["id", "text"].includes(item.memo_type) ? (item.memo ?? "") : "",
    memoType: item.memo_type === "id" ? "id" : undefined,
    created: Date.parse(item.created_at),
    fee: "",
  };
}
export async function recentWithdrawals(
  network: Network,
  from: string,
  signal: AbortSignal,
) {
  let candidates: (() => Withdrawal)[];
  if (network === "Stellar Mainnet") {
    requireMatch(StrKey.isValidEd25519PublicKey(from));
    const response = await fetch(
      horizon +
        "/accounts/" +
        from +
        "/transactions?order=desc&limit=25&include_failed=true",
      { cache: "no-store", signal },
    );
    if (response.status === 404) return [];
    requireMatch(response.ok);
    const data: { _embedded: { records: IndexedStellar[] } } =
      await response.json();
    candidates = data._embedded.records
      .slice(0, 25)
      .map((item) => () => stellarCandidate(from, item));
  } else {
    requireMatch(isAddress(from));
    const response = await fetch("/api/v1/history/base/" + from, {
      cache: "no-store",
      signal,
    });
    requireMatch(response.ok);
    const data: IndexedBase[] = await response.json();
    candidates = data
      .slice(0, 25)
      .map((item) => () => baseCandidate(from, item));
  }
  const rows: Withdrawal[] = [];
  const seen = new Set<string>();
  for (const build of candidates) {
    if (signal.aborted) break;
    try {
      const row = build();
      explorer(row);
      validateInput(row);
      if (seen.has(row.hash)) continue;
      seen.add(row.hash);
      const confirmation = await confirmWithdrawal(row, from);
      rows.push({ ...row, created: confirmation.time, fee: confirmation.paid });
    } catch {
      continue;
    }
    if (rows.length === 5) break;
  }
  return rows;
}

// Only the public hash goes to the discovery cache. The server resolves it independently.
export async function rememberBaseWithdrawal(row: Withdrawal) {
  if (row.network !== "Base Mainnet") return;
  explorer(row);
  const response = await fetch("/api/v1/history/base", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hash: row.hash }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw Error("History cache unavailable.");
}

async function fundingCapacity(owner: string, send: bigint) {
  const [account, ledger, fees] = await Promise.all([
    read<StellarAccount>("/accounts/" + owner),
    read<{
      _embedded: {
        records: {
          base_reserve_in_stroops: number;
          base_fee_in_stroops: number;
        }[];
      };
    }>("/ledgers?order=desc&limit=1"),
    read<{ fee_charged: { p90: string } }>("/fee_stats"),
  ]);
  const native = account.balances.find((l) => l.asset_type === "native"),
    usd = account.balances.find(usdc);
  requireMatch(
    account.id === owner &&
      native &&
      usd &&
      account.signers.some(
        (s) =>
          s.key === owner &&
          s.weight > 0 &&
          s.weight >= account.thresholds.med_threshold,
      ),
  );
  const latest = ledger._embedded.records[0];
  const reserve =
    BigInt(
      2 +
        account.subentry_count +
        account.num_sponsoring -
        account.num_sponsored,
    ) * BigInt(latest.base_reserve_in_stroops);
  const fee = BigInt(
    Math.max(latest.base_fee_in_stroops, Number(fees.fee_charged.p90)),
  );
  if (
    fee <= 0n ||
    reserve < 0n ||
    available(native) < reserve + (send > 0n ? send + 2n * fee : fee)
  )
    throw Error("Leave enough XLM for the reserve and both fees.");
  return { account, usd, fee };
}

export async function checkCashDestination(owner: string, expected: string) {
  requireMatch(StrKey.isValidEd25519PublicKey(owner));
  await stellarNetwork();
  const { usd } = await fundingCapacity(owner, 0n);
  if (
    stroops(usd.limit) -
      stroops(usd.balance) -
      stroops(usd.buying_liabilities) <
    stroops(expected)
  )
    throw Error("Insufficient Stellar USDC trustline capacity.");
}
// The conversion credits the same account. The bank payment is a separate,
// explicitly reviewed payment with the provider's exact amount and ID memo.
export async function reviewXlmConversion(owner: string, amount: string) {
  requireMatch(
    StrKey.isValidEd25519PublicKey(owner) &&
      /^\d{1,12}(\.\d{1,7})?$/.test(amount),
  );
  const send = stroops(amount);
  requireMatch(send > 0n);
  await stellarNetwork();
  const [{ account, usd, fee }, { output, path }] = await Promise.all([
    fundingCapacity(owner, send),
    xlmPath(amount),
  ]);
  const minimum = (output * 99n) / 1000n;
  requireMatch(
    minimum > 0n &&
      stroops(usd.limit) -
        stroops(usd.balance) -
        stroops(usd.buying_liabilities) >=
        output,
  );
  const tx = new TransactionBuilder(new Account(owner, account.sequence), {
    networkPassphrase: Networks.PUBLIC,
    fee: String(fee),
  })
    .addOperation(
      Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(),
        sendAmount: amount,
        destination: owner,
        destAsset: new Asset("USDC", issuer),
        destMin: formatUnits(minimum, 6),
        path: path.path.map((l) =>
          l.asset_type === "native"
            ? Asset.native()
            : new Asset(l.asset_code!, l.asset_issuer!),
        ),
      }),
    )
    .setTimeout(90)
    .build();
  const hash = toHex(tx.hash()).slice(2);
  let used = false;
  return {
    minimum: formatUnits(minimum, 6),
    expected: formatUnits(output / 10n, 6),
    fee: formatUnits(fee, 7) + " XLM",
    async send(wallet: Wallet, claim: (hash: string) => Promise<void>) {
      requireMatch(!used);
      used = true;
      const signature = await authorizeWithdrawal(
        wallet,
        "Stellar Mainnet",
        owner,
        tx.hash(),
      );
      tx.addSignature(owner, base64.encode(signature));
      requireMatch(Number(tx.timeBounds?.maxTime) * 1000 > Date.now() + 5000);
      await claim(hash);
      const response = await fetch(horizon + "/transactions", {
        method: "POST",
        body: new URLSearchParams({ tx: tx.toXDR() }),
        signal: AbortSignal.timeout(30000),
      });
      requireMatch(response.ok && (await response.json()).hash === hash);
    },
  };
}

export async function verifyStellarDelivery(
  owner: string,
  hash: string,
  minimum: string,
  exact?: string,
  xlm?: string,
) {
  requireMatch(
    /^[a-f0-9]{64}$/.test(hash) && StrKey.isValidEd25519PublicKey(owner),
  );
  await stellarNetwork();
  type Payment = {
    transaction_hash: string;
    transaction_successful: boolean;
    type: string;
    from: string;
    to: string;
    asset_code: string;
    asset_issuer: string;
    amount: string;
    source_asset_type: string;
    source_amount: string;
  };
  const result = await read<{
    _embedded: { records: Payment[] };
    _links?: unknown;
  }>("/transactions/" + hash + "/operations?limit=200");
  const matches = result._embedded.records.filter(
    (p) =>
      p.transaction_hash === hash &&
      p.transaction_successful === true &&
      p.to === owner &&
      p.asset_code === "USDC" &&
      p.asset_issuer === issuer &&
      [
        "payment",
        "path_payment_strict_send",
        "path_payment_strict_receive",
      ].includes(p.type),
  );
  const payment = matches[0];
  requireMatch(
    matches.length === 1 &&
      stroops(minimum) > 0n &&
      stroops(payment.amount) >= stroops(minimum),
  );
  if (exact) requireMatch(stroops(payment.amount) === stroops(exact));
  if (xlm)
    requireMatch(
      payment.type === "path_payment_strict_send" &&
        payment.from === owner &&
        payment.source_asset_type === "native" &&
        stroops(payment.source_amount) === stroops(xlm),
    );
  return formatUnits(stroops(payment.amount) / 10n, 6);
}

async function xlmPath(amount: string) {
  requireMatch(/^\d{1,12}(\.\d{1,7})?$/.test(amount));
  const send = stroops(amount);
  requireMatch(send > 0n);
  type Leg = { asset_type: string; asset_code?: string; asset_issuer?: string };
  type Path = {
    source_asset_type: string;
    source_amount: string;
    destination_asset_code: string;
    destination_asset_issuer: string;
    destination_amount: string;
    path: Leg[];
  };
  const paths = await read<{ _embedded: { records: Path[] } }>(
    "/paths/strict-send?source_asset_type=native&source_amount=" +
      amount +
      "&destination_assets=USDC%3A" +
      issuer,
  );
  const path = paths._embedded.records.find(
    (p) =>
      p.source_asset_type === "native" &&
      stroops(p.source_amount) === send &&
      p.destination_asset_code === "USDC" &&
      p.destination_asset_issuer === issuer &&
      p.path.length <= 5,
  );
  if (!path) throw Error("No XLM conversion available.");
  const output = stroops(path.destination_amount);

  return { path, output };
}
export async function estimateXlmUSDC(amount: string) {
  const { output } = await xlmPath(amount);
  return formatUnits(output / 10n, 6);
}
