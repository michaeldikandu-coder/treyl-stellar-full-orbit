import {
  Account,
  Asset,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
  StrKey,
} from "@stellar/stellar-sdk/base";
import { base64 } from "@scure/base";
import { bytesToHex } from "@noble/hashes/utils.js";
import { client, transfer, address, dollars } from "./index.ts";
import { checkChain } from "./cards.ts";
import { authorizeWithdrawal } from "./native.ts";
import { formatUnits } from "viem";

type Signer = Parameters<typeof authorizeWithdrawal>[0];
export type SetupReview = { fee: string; send: () => Promise<void> };
export type ActivationConfig = {
  enabled: true;
  automatic?: boolean;
  sui: string;
  stellar: string;
  micros: string;
  xlm: string;
};
export type Order = {
  ID: string;
  Owner: string;
  Recipient: string;
  Destination: string;
  Funder: string;
  Micros: string;
  Digest: string;
  State: "checking" | "paid" | "complete" | "failed";
};
export const activationAmount = "1.5100000";
const horizon = "https://horizon.stellar.org";
const issuer = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const token = /^[a-f0-9]{64}$/;
function ensure(value: unknown): asserts value {
  if (!value) throw Error("Couldn’t verify activation.");
}
export async function activationConfig(): Promise<ActivationConfig | null> {
  const response = await fetch("/api/v1/activation", {
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  ensure(response.ok);
  const cfg = await response.json();
  if (cfg.enabled === false) return null;
  ensure(
    cfg.enabled === true &&
      (cfg.automatic === undefined || typeof cfg.automatic === "boolean") &&
      address(cfg.sui) &&
      StrKey.isValidEd25519PublicKey(cfg.stellar) &&
      cfg.xlm === activationAmount &&
      /^[1-9]\d{0,18}$/.test(cfg.micros),
  );
  return cfg;
}
async function post<T>(step: string, data: object): Promise<T> {
  const res = await fetch("/api/v1/activation/" + step, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (res.status === 401) throw Error("Session expired. Reopen activation.");
  if (res.status === 409)
    throw Error(
      "Activation unavailable or already requested. No new payment sent.",
    );
  ensure(res.ok);
  return res.json();
}
export async function access(
  wallet: Signer,
  proof: (n: string) => Promise<object>,
) {
  const pub = wallet.getPublicKey().toBase64();
  const nonce = await post<string>("challenge", { public: pub });
  ensure(token.test(nonce));
  const session = await post<string>("login", {
    public: pub,
    nonce,
    proof: await proof(nonce),
  });
  ensure(token.test(session));
  return session;
}
export async function orders(session: string, admin: boolean, review = false) {
  const rows = await post<Order[]>(
    admin ? (review ? "review" : "queue") : "status",
    { session },
  );
  ensure(Array.isArray(rows));
  for (const row of rows)
    ensure(
      token.test(row.ID) &&
        address(row.Owner) &&
        address(row.Recipient) &&
        StrKey.isValidEd25519PublicKey(row.Destination) &&
        StrKey.isValidEd25519PublicKey(row.Funder) &&
        /^[1-9]\d{0,18}$/.test(row.Micros) &&
        /^[1-9A-HJ-NP-Za-km-z]{43,44}$/.test(row.Digest) &&
        ["checking", "paid", "failed", "complete"].includes(row.State),
    );
  return rows;
}
export async function reviewActivation(
  wallet: Signer,
  destination: string,
  config: ActivationConfig,
  session: string,
  onReserved: (order: Order) => void,
): Promise<SetupReview> {
  const sender = wallet.toSuiAddress();
  const { micros, sui: recipient, stellar: funder } = config;
  ensure(
    StrKey.isValidEd25519PublicKey(destination) &&
      destination !== funder &&
      sender !== recipient,
  );
  await checkChain(client);
  const tx = await transfer({ sender, recipient, amount: BigInt(micros) });
  const bytes = await tx.build({ client });
  const digest = await tx.getDigest();
  const fee = tx.getData().gasData.budget;
  ensure(fee);
  let used = false;
  return {
    fee: formatUnits(BigInt(fee), 9) + " SUI",
    async send() {
      ensure(!used);
      used = true;
      const id = await post<string>("hold", {
        session,
        destination,
        digest,
        micros,
        recipient,
        funder,
      });
      ensure(token.test(id));
      const signed = await wallet.signTransaction(bytes);
      ensure(signed.bytes === base64.encode(bytes));
      ensure((await post<string>("commit", { session, id, digest })) === id);
      onReserved({
        ID: id,
        Owner: sender,
        Recipient: recipient,
        Destination: destination,
        Funder: funder,
        Micros: micros,
        Digest: digest,
        State: "checking",
      });
      const result = await client.core.executeTransaction({
        transaction: bytes,
        signatures: [signed.signature],
      });
      ensure(result.Transaction?.digest === digest);
    },
  };
}
export function price(micros: string) {
  return dollars(BigInt(micros)) + " USDC";
}
export async function reviewStellarSetup(
  wallet: Signer,
  source: string,
  order?: Order,
): Promise<SetupReview> {
  ensure(StrKey.isValidEd25519PublicKey(source));
  if (order)
    ensure(
      order.State === "paid" &&
        order.Funder === source &&
        order.Recipient === wallet.toSuiAddress() &&
        order.Destination !== source &&
        StrKey.isValidEd25519PublicKey(order.Destination) &&
        token.test(order.ID),
    );
  const destination = order?.Destination;
  async function read(path: string) {
    const res = await fetch(horizon + path, {
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });
    ensure(res.ok);
    return res.json();
  }
  const [info, account, stats, ledger] = await Promise.all([
    read("/"),
    read("/accounts/" + source),
    read("/fee_stats"),
    read("/ledgers?order=desc&limit=1"),
  ]);
  ensure(info.network_passphrase === Networks.PUBLIC && account.id === source);
  if (destination) {
    const res = await fetch(horizon + "/accounts/" + destination, {
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });
    ensure(res.status === 404);
  }
  const latest = ledger._embedded.records[0];
  const fee = BigInt(
    Math.max(Number(stats.fee_charged.p90), latest.base_fee_in_stroops),
  );
  ensure(
    fee > 0n &&
      fee <= 100000n &&
      BigInt(latest.base_reserve_in_stroops) === 5000000n,
  );
  const required = account.thresholds.med_threshold;
  ensure(
    account.signers.some(
      (s: { key: string; weight: number }) =>
        s.key === source && s.weight > 0 && s.weight >= required,
    ),
  );
  type Line = {
    asset_type: string;
    asset_code?: string;
    asset_issuer?: string;
    balance: string;
    selling_liabilities: string;
  };
  const xlm = account.balances.find(
    (line: Line) => line.asset_type === "native",
  );
  const issued = (line: Line) =>
    line.asset_code === "USDC" && line.asset_issuer === issuer;
  if (!order) ensure(!account.balances.some(issued));
  const units = (v: string) => {
    ensure(/^\d+(\.\d{1,7})?$/.test(v));
    const [whole, frac = ""] = v.split(".");
    return BigInt(whole + frac.padEnd(7, "0"));
  };
  const reserve =
    BigInt(
      2 +
        account.subentry_count +
        account.num_sponsoring -
        account.num_sponsored,
    ) * 5000000n;
  ensure(reserve >= 0n);
  if (
    units(xlm.balance) - units(xlm.selling_liabilities) <
    reserve + fee + (order ? 15100000n : 5000000n)
  )
    throw Error("Not enough available XLM for the reserve and fee.");
  const end = Math.floor(Date.now() / 1000) + 120;
  const builder = new TransactionBuilder(
    new Account(source, account.sequence),
    {
      fee: String(fee),
      networkPassphrase: Networks.PUBLIC,
      timebounds: { minTime: 0, maxTime: end },
    },
  );
  if (order) {
    builder
      .addOperation(
        Operation.createAccount({
          destination: order.Destination,
          startingBalance: activationAmount,
        }),
      )
      .addMemo(Memo.text(order.ID.slice(0, 28)));
  } else {
    builder.addOperation(
      Operation.changeTrust({ asset: new Asset("USDC", issuer) }),
    );
  }
  const tx = builder.build(),
    digest = tx.hash(),
    hash = bytesToHex(digest);
  let used = false;
  return {
    fee: formatUnits(fee, 7) + " XLM",
    async send() {
      ensure(!used && Date.now() < end * 1000);
      used = true;
      const sig = await authorizeWithdrawal(
        wallet,
        "Stellar Mainnet",
        source,
        digest,
      );
      ensure(Date.now() < end * 1000);
      tx.addSignature(source, base64.encode(sig));
      const res = await fetch(horizon + "/transactions", {
        method: "POST",
        body: new URLSearchParams({ tx: tx.toXDR() }),
        signal: AbortSignal.timeout(30000),
      });
      ensure(res.ok && (await res.json()).hash === hash);
      const final = await read("/transactions/" + hash);
      ensure(
        final.hash === hash &&
          final.successful === true &&
          final.source_account === source &&
          final.operation_count === 1 &&
          bytesToHex(
            TransactionBuilder.fromXDR(
              final.envelope_xdr,
              Networks.PUBLIC,
            ).hash(),
          ) === hash,
      );
      const result = await read("/accounts/" + (destination ?? source));
      ensure(result.id === (destination ?? source));
      if (!order)
        ensure(
          result.balances.some(
            (line: Line & { is_authorized: boolean }) =>
              issued(line) && line.is_authorized,
          ),
        );
    },
  };
}

export async function watchActivations(session: string) {
  const key = await post<string>("watch", { session });
  ensure(token.test(key));
  return key;
}
export async function pendingActivations(session: string) {
  const n = await post<number>("pending", { session });
  ensure(Number.isSafeInteger(n) && n >= 0);
  return n;
}
