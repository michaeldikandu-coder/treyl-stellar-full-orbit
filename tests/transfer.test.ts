import test from "node:test";
import assert from "node:assert/strict";
import {
  units,
  dollars,
  check,
  usdc,
  transfer,
  gaslessUSDC,
  stableTypes,
  parseScanLink,
  requestPath,
  splitShares,
  client,
} from "../packages/chain/index.ts";
test("exact micro dollars", () => {
  assert.equal(dollars(units("20.000001")), "20.000001");
  for (const n of ["0", "-1", "1e3", "2.0000001", "18446744073710"])
    assert.throws(() => units(n));
});
test("reject mismatched effects", () => {
  const sender = "0x" + "a".repeat(64);
  const recipient = "0x" + "b".repeat(64);
  const p = { sender, recipient, amount: 20n };
  const r = {
    sender,
    status: { success: true },
    balanceChanges: [
      { coinType: usdc, amount: "20", address: recipient },
      { coinType: usdc, amount: "-20", address: sender },
    ],
  };
  check(p, r);
  for (const bad of [
    { sender: "0x" + "c".repeat(64) },
    { recipient: "0x" + "c".repeat(64) },
    { amount: 21n },
  ])
    assert.throws(() => check({ ...p, ...bad }, r));
  assert.throws(() => check(p, { ...r, status: { success: false } }));
  assert.throws(() => check(p, { ...r, balanceChanges: [] }));
});
test("invalid addresses fail before RPC", async () => {
  await assert.rejects(transfer({ sender: "x", recipient: "y", amount: 1n }));
});

test("reject invalid claims even when balance changes match", () => {
  const sender = "0x" + "a".repeat(64);
  const other = "0x" + "b".repeat(64);
  for (const [recipient, amount] of [
    [other, -20n],
    [other, 0n],
    [other, 1n << 64n],
    [sender, 20n],
  ] as const) {
    assert.throws(() =>
      check(
        { sender, recipient, amount },
        {
          sender,
          status: { success: true },
          balanceChanges: [
            { address: sender, coinType: usdc, amount: String(-amount) },
            { address: recipient, coinType: usdc, amount: String(amount) },
          ],
        },
      ),
    );
  }
});

test("scans accept one unambiguous payment request", () => {
  const origin = "https://treyl.example";
  const pay = "network=mainnet&pay=0x" + "1".repeat(64);
  const parse = (query: string) => parseScanLink(origin + "/?" + query, origin);
  assert.equal(
    parse(pay + "&amount=0.000001"),
    "/?" + pay + "&amount=0.000001",
  );
  assert.throws(() => parse(pay.replace("mainnet", "testnet")));
  assert.throws(() => parse(pay.replace("network=mainnet&", "")));
  assert.throws(() => parse(pay + "&network=mainnet"));
  for (const suffix of [
    "pay=0x" + "2".repeat(64),
    "amount=",
    "amount=1&amount=2",
    "bill=",
    "checkout=0x" + "3".repeat(64) + "&publication=" + "A".repeat(44),
  ])
    assert.throws(() => parse(pay + "&" + suffix));
});

test("mainnet USDC share links preserve every micro-unit", () => {
  assert.equal(client.network, "mainnet");
  assert.equal(
    usdc,
    "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC",
  );
  const origin = "https://treyl.example";
  const groups = splitShares(units("3000.000001"), 3);
  assert.equal(
    groups.reduce((sum, g) => sum + g.amount * BigInt(g.count), 0n),
    3000000001n,
  );
  for (const g of groups) {
    const path = requestPath("0x" + "1".repeat(64), g.amount);
    assert.equal(parseScanLink(origin + path, origin), path);
  }
  assert.throws(() => splitShares(1n, 2));
});

import { suiValue, validPublicAddress } from "../packages/chain/portfolio.ts";
test("SUI is valued separately in whole micro-USDC", () => {
  assert.equal(suiValue(1000000000n, 589310n), 589310n);
  assert.equal(suiValue(820560701n, 589310n), 483564n);
  assert.throws(() => suiValue(1n, 0n));
  assert.equal(validPublicAddress("Base", "0x" + "a".repeat(64)), false);
  assert.equal(validPublicAddress("Stellar", "S" + "A".repeat(55)), false);
});

import { mist, formatSui, checkSui, reviewSui } from "../packages/chain/sui.ts";
test("SUI uses exact MIST and rejects invalid amounts and recipients", async () => {
  for (const text of ["0.000000001", "1.123456789", "18446744073.709551615"])
    assert.equal(formatSui(mist(text)), text);
  for (const text of [
    "0",
    "1.0000000001",
    "-1",
    "1e2",
    "18446744073.709551616",
  ])
    assert.throws(() => mist(text));
  const sender = "0x" + "1".repeat(64);
  await assert.rejects(
    reviewSui({ sender, recipient: sender, amount: 1n }),
    /another full/,
  );
});
test("native SUI requires the exact recipient credit and sender debit including net gas", () => {
  const sender = "0x" + "1".repeat(64),
    recipient = "0x" + "2".repeat(64);
  const p = { sender, recipient, amount: 1000n, fee: 100n };
  const result = {
    sender,
    status: { success: true },
    effects: {
      status: { success: true },
      gasUsed: {
        computationCost: "40",
        storageCost: "50",
        storageRebate: "10",
      },
    },
    balanceChanges: [
      { address: sender, coinType: "0x2::sui::SUI", amount: "-1080" },
      { address: recipient, coinType: "0x2::sui::SUI", amount: "1000" },
    ],
  };
  checkSui(p, result);
  for (const change of [
    { fee: 79n },
    { amount: 999n },
    { recipient: "0x" + "3".repeat(64) },
  ])
    assert.throws(() => checkSui({ ...p, ...change }, result));
  assert.throws(() => checkSui(p, { ...result, sender: recipient }));
  assert.throws(() =>
    checkSui(p, {
      ...result,
      effects: { ...result.effects, status: { success: false } },
    }),
  );
  for (const change of [
    { amount: "-1000" },
    { coinType: usdc },
    { address: recipient },
  ])
    assert.throws(() =>
      checkSui(p, {
        ...result,
        balanceChanges: [
          { ...result.balanceChanges[0], ...change },
          result.balanceChanges[1],
        ],
      }),
    );
});

import { mainnet } from "../packages/chain/cards.ts";
test("SUI review rejects another chain before reading or preparing payment", async (t) => {
  assert.equal(mainnet.network, "mainnet");
  const chain = t.mock.method(mainnet.core, "getChainIdentifier", async () => ({
    chainIdentifier: "unexpected",
  }));
  const read = t.mock.method(mainnet.core, "getBalance", async () => {
    throw Error("Unexpected balance lookup");
  });
  await assert.rejects(
    reviewSui({
      sender: "0x" + "1".repeat(64),
      recipient: "0x" + "2".repeat(64),
      amount: 1n,
    }),
    /Wrong Sui network/,
  );
  assert.equal(chain.mock.callCount(), 1);
  assert.equal(read.mock.callCount(), 0);
});

import { checkDelivery } from "../packages/chain/sui.ts";
test("swap delivery requires an exact native USDC credit to this wallet", () => {
  const owner = "0x" + "1".repeat(64);
  const credit = { address: owner, amount: "243793", coinType: usdc };
  checkDelivery(owner, 243793n, [credit]);
  for (const bad of [
    { address: "0x" + "2".repeat(64) },
    { amount: "243792" },
    { coinType: "0x2::sui::SUI" },
  ]) {
    assert.throws(() => checkDelivery(owner, 243793n, [{ ...credit, ...bad }]));
  }
  assert.throws(() => checkDelivery(owner, 243793n, [credit, credit]));
});

import { activitySummary, shiftDay } from "../packages/ui/activityDates.ts";
test("calendar uses local days, inclusive dates and exact per-asset totals", () => {
  assert.equal(shiftDay("2024-03-01", -1), "2024-02-29");
  assert.equal(shiftDay("2026-01-01", -1), "2025-12-31");
  const a = {
    Sender: "me",
    Recipient: "you",
    Digest: "a",
    Timestamp: new Date(2026, 0, 2, 0, 0).toISOString(),
    Asset: "SUI" as const,
    Amount: "9007199254740993",
  };
  const b = {
    ...a,
    Sender: "you",
    Recipient: "me",
    Digest: "b",
    Timestamp: new Date(2026, 0, 3, 23, 59).toISOString(),
    Asset: "USDC" as const,
    Amount: "1000001",
  };
  const rows = [
    a,
    b,
    a,
    { ...a, Digest: "c", Timestamp: new Date(2026, 0, 4).toISOString() },
    { ...a, Digest: "d", Sender: "other" },
  ];
  const period = { start: "2026-01-02", end: "2026-01-03" };
  const result = activitySummary(rows, "me", period, "All");
  assert.deepEqual(result.matches, [b, a]);
  assert.equal(result.totals.Sent.SUI, 9007199254740993n);
  assert.equal(result.totals.Received.USDC, 1000001n);
  assert.deepEqual(activitySummary(rows, "me", period, "USDC").matches, [b]);
});

import {
  deriveNativeAccounts,
  baseAddress,
  stellarAddress,
} from "../packages/chain/native.ts";
import { secp256k1 } from "@noble/curves/secp256k1.js";

test("native account address encoding and passkey separation", () => {
  assert.equal(
    stellarAddress(new Uint8Array(32)),
    "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  );
  const fixture = new Uint8Array(32);
  fixture[31] = 1;
  assert.equal(
    baseAddress(secp256k1.getPublicKey(fixture, false)),
    "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf",
  );
  const owner = "0x" + "a".repeat(64);
  const result = deriveNativeAccounts(fixture, owner);
  assert.deepEqual(result, deriveNativeAccounts(fixture, owner));
  assert.equal(result["Sui Mainnet"], owner);
  for (const network of ["Base Mainnet", "Stellar Mainnet"] as const) {
    assert.notEqual(
      result[network],
      deriveNativeAccounts(new Uint8Array(32).fill(8), owner)[network],
    );
    assert.notEqual(
      result[network],
      deriveNativeAccounts(fixture, "0x" + "b".repeat(64))[network],
    );
  }
  assert.throws(() => deriveNativeAccounts(new Uint8Array(32), owner));
});

import { reviewWithdrawalDraft } from "../packages/chain/withdraw.ts";
test("mainnet withdrawal review checks precision, fees, network and recipient", () => {
  const draft = {
    network: "Base Mainnet",
    asset: "USDC",
    from: "0x" + "1".repeat(40),
    to: "0x" + "2".repeat(40),
    amount: "1.234567",
    availableNative: 10n,
    availableMicros: 1234567n,
    feeBudget: 10n,
  } as const;
  assert.equal(reviewWithdrawalDraft(draft).units, 1234567n);
  for (const change of [
    { amount: "1.2345671" },
    { amount: "1.234568" },
    { amount: "0" },
    { to: draft.from },
    { feeBudget: 11n },
    { asset: "XLM" as const },
    { network: "Base Sepolia" as never },
  ])
    assert.throws(() => reviewWithdrawalDraft({ ...draft, ...change }));
  assert.throws(() =>
    reviewWithdrawalDraft({
      ...draft,
      asset: "ETH",
      amount: "0.000000000000000001",
    }),
  );
  const stellar = {
    ...draft,
    network: "Stellar Mainnet" as const,
    from: stellarAddress(new Uint8Array(32).fill(1)),
    to: stellarAddress(new Uint8Array(32).fill(2)),
  };
  assert.equal(reviewWithdrawalDraft(stellar).chainUnits, 12345670n);
  assert.equal(
    reviewWithdrawalDraft({
      ...stellar,
      asset: "XLM",
      amount: "0.0000001",
      availableNative: 11n,
    }).units,
    1n,
  );
  assert.throws(() =>
    reviewWithdrawalDraft({ ...stellar, to: stellar.to.slice(0, -1) + "!" }),
  );
});

import {
  Account,
  Asset,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk/base";
import {
  recentWithdrawals,
  baseCandidate,
  confirmWithdrawal,
  prepareWithdrawal,
  type Withdrawal,
} from "../packages/chain/withdraw.ts";
test("Stellar confirmation checks the exact envelope, wallet and outcome", async (t) => {
  const from = stellarAddress(new Uint8Array(32).fill(1));
  const to = stellarAddress(new Uint8Array(32).fill(2));
  const tx = new TransactionBuilder(new Account(from, "101"), {
    networkPassphrase: Networks.PUBLIC,
    fee: "100",
  })
    .addOperation(
      Operation.payment({
        destination: to,
        amount: "1.25",
        asset: Asset.native(),
      }),
    )
    .setTimeout(120)
    .build();
  const hash = Buffer.from(tx.hash()).toString("hex");
  const record: Withdrawal = {
    network: "Stellar Mainnet",
    from,
    to,
    amount: "1.25",
    asset: "XLM",
    memo: "",
    hash,
    created: 0,
    fee: "ignored",
  };
  let success = true;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    assert(url.startsWith("https://horizon.stellar.org/"));
    if (url.includes("/accounts/")) {
      const item = {
        hash,
        source_account: from,
        created_at: new Date().toISOString(),
        memo_type: "none",
        envelope_xdr: tx.toXDR(),
      };
      return Response.json({
        _embedded: { records: [{ ...item, hash: "1".repeat(64) }, item, item] },
      });
    }
    return Response.json(
      url.endsWith("/")
        ? { network_passphrase: Networks.PUBLIC }
        : {
            hash,
            successful: success,
            source_account: from,
            operation_count: 1,
            fee_charged: "100",
            created_at: new Date().toISOString(),
            memo_type: "none",
            envelope_xdr: tx.toXDR(),
          },
    );
  });
  assert.equal((await confirmWithdrawal(record, from)).status, "Confirmed");
  const found = await recentWithdrawals(
    record.network,
    from,
    new AbortController().signal,
  );
  assert.deepEqual(
    found.map((row) => [row.hash, row.amount]),
    [[hash, "1.25"]],
  );
  for (const change of [
    { amount: "1.2500001" },
    { asset: "USDC" as const },
    { to: stellarAddress(new Uint8Array(32).fill(3)) },
    { hash: "0".repeat(64) },
    { memo: "other" },
  ])
    await assert.rejects(confirmWithdrawal({ ...record, ...change }, from));
  await assert.rejects(confirmWithdrawal(record, to));
  success = false;
  assert.equal((await confirmWithdrawal(record, from)).status, "Failed");
  await assert.rejects(prepareWithdrawal({ ...record, memo: "é".repeat(15) }));
});

import { Transaction } from "@mysten/sui/transactions";
import {
  reviewActivation,
  type ActivationConfig,
} from "../packages/chain/activation.ts";
import { genesis } from "../packages/chain/cards.ts";
test("activation sends only after treasury reservation and never repeats a signed payment", async (t) => {
  const owner = "0x" + "1".repeat(64);
  const destination = stellarAddress(new Uint8Array(32).fill(2));
  const config: ActivationConfig = {
    enabled: true,
    sui: "0x" + "3".repeat(64),
    stellar: stellarAddress(new Uint8Array(32).fill(1)),
    xlm: "1.5100000",
    micros: "225001",
  };
  const wallet = {
    toSuiAddress: () => owner,
    signTransaction: async (bytes: Uint8Array) => ({
      bytes: Buffer.from(bytes).toString("base64"),
      signature: "fixture",
    }),
  } as unknown as Parameters<typeof reviewActivation>[0];
  const digest = "2".repeat(44);
  let reserve = false,
    commit = false,
    saved = false;
  t.mock.method(client.core, "getChainIdentifier", async () => ({
    chainIdentifier: genesis,
  }));
  t.mock.method(client.core, "listCoins", async () => ({
    objects: [{ objectId: "0x" + "4".repeat(64), balance: "225001" }],
  }));
  t.mock.method(
    Transaction.prototype,
    "build",
    async function (this: Transaction) {
      assert.equal(this.getData().sender, owner);
      this.setGasBudget(2500000);
      return new Uint8Array([1, 2, 3]);
    },
  );
  t.mock.method(Transaction.prototype, "getDigest", async () => digest);
  t.mock.method(globalThis, "fetch", async (url: string, req: RequestInit) => {
    const payload = JSON.parse(String(req.body));
    if (url === "/api/v1/activation/commit") {
      assert.equal(payload.id, "e".repeat(64));
      assert.equal(payload.digest, digest);
      return commit
        ? Response.json(payload.id)
        : new Response(null, { status: 409 });
    }
    assert.equal(url, "/api/v1/activation/hold");
    assert.equal(payload.destination, destination);
    assert.equal(payload.micros, "225001");
    assert.equal(payload.recipient, config.sui);
    assert.equal(payload.digest, digest);
    return reserve
      ? Response.json("e".repeat(64))
      : new Response(null, { status: 409 });
  });
  const execute = t.mock.method(client.core, "executeTransaction", async () => {
    assert(saved);
    return { Transaction: { digest } };
  });
  const make = () =>
    reviewActivation(wallet, destination, config, "c".repeat(64), (row) => {
      assert.equal(row.State, "checking");
      saved = true;
    });
  const refused = await make();
  await assert.rejects(refused.send(), /unavailable/);
  assert.equal(execute.mock.callCount(), 0);
  reserve = true;
  const expired = await make();
  await assert.rejects(expired.send(), /unavailable/);
  assert.equal(execute.mock.callCount(), 0);
  commit = true;
  const request = await make();
  assert.equal(request.fee, "0.0025 SUI");
  await request.send();
  await assert.rejects(request.send());
  assert.equal(execute.mock.callCount(), 1);
});

import { payoutTransaction } from "../packages/chain/treasury-worker.ts";
test("automated Stellar payouts allow only one capped account creation on mainnet", () => {
  const job = {
    source: stellarAddress(new Uint8Array(32).fill(1)),
    destination: stellarAddress(new Uint8Array(32).fill(2)),
    order: "a".repeat(64),
    expires: 110,
    sequence: "105",
    fee: 100,
  };
  const tx = payoutTransaction(job, 1);
  assert.equal(tx.networkPassphrase, Networks.PUBLIC);
  assert.equal(tx.source, job.source);
  assert.equal(tx.sequence, "106");
  assert.equal(tx.fee, "100");
  assert.equal(tx.timeBounds?.maxTime, "110");
  assert.equal(
    Buffer.from(tx.memo.value as Uint8Array).toString(),
    job.order.slice(0, 28),
  );
  assert.equal(tx.operations.length, 1);
  const op = tx.operations[0];
  assert.equal(op.type, "createAccount");
  if (op.type === "createAccount") {
    assert.equal(op.destination, job.destination);
    assert.equal(op.startingBalance, "1.5100000");
  }
  for (const change of [
    { fee: 100001 },
    { fee: -10 },
    { destination: job.source },
    { order: "bad" },
    { expires: 1 },
    { expires: 122 },
    { sequence: "-1" },
  ]) {
    assert.throws(() => payoutTransaction({ ...job, ...change }, 1));
  }
});

import { generateKeyPairSync, sign as mockSign } from "node:crypto";
import { managedCreation } from "../packages/chain/treasury-worker.ts";
test("worker verifies managed signatures and refuses a different source", async (t) => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const version =
    "projects/test/locations/global/keyRings/test/cryptoKeys/payout/cryptoKeyVersions/1";
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("http://metadata.google.internal/"))
      return Response.json({ access_token: "fixture" });
    if (url.endsWith("/publicKey"))
      return Response.json({ pem, algorithm: "EC_SIGN_ED25519" });
    assert.equal(
      url,
      "https://cloudkms.googleapis.com/v1/" + version + ":asymmetricSign",
    );
    const hash = Buffer.from(JSON.parse(String(init.body)).data, "base64");
    assert.equal(hash.length, 32);
    calls++;
    return Response.json({
      name: version,
      signature: (calls === 1
        ? mockSign(null, hash, privateKey)
        : Buffer.alloc(64)
      ).toString("base64"),
    });
  });
  const { source } = await managedCreation(version, { inspect: true });
  assert(source);
  const job = {
    source,
    destination: stellarAddress(new Uint8Array(32).fill(2)),
    order: "b".repeat(64),
    sequence: "14",
    fee: 100,
    expires: Math.floor(Date.now() / 1000) + 100,
  };
  await assert.rejects(
    managedCreation(version, { ...job, source: job.destination }),
  );
  assert.equal(calls, 0);
  const signed = await managedCreation(version, job);
  assert(signed.envelope);
  const tx = TransactionBuilder.fromXDR(signed.envelope, Networks.PUBLIC);
  assert.equal(Buffer.from(tx.hash()).toString("hex"), signed.hash);
  assert.equal(tx.signatures.length, 1);
  await assert.rejects(managedCreation(version, job));
});

import {
  cachedMarketRate,
  marketRate,
  maxQuoteMs,
} from "../packages/chain/portfolio.ts";
test("wallet price cache stays scoped to the asset and original trade time", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key),
      setItem: (key: string, v: string) => store.set(key, v),
    },
  });
  try {
    const q = {
      asOf: Date.now() - 1000,
      micros: "115245",
      cached: false,
      source: "CoinGecko",
    };
    t.mock.method(globalThis, "fetch", async () => Response.json(q));
    const rate = await marketRate(new AbortController().signal, "XLM");
    assert.equal(rate.price, 115245n);
    assert.deepEqual(cachedMarketRate("XLM"), { ...rate, cached: true });
    assert.equal(cachedMarketRate("ETH"), undefined);
    for (const invalid of [
      { asOf: Date.now() - maxQuoteMs },
      { asOf: Date.now() + 120000 },
      { source: "DeepBook" },
      { micros: "-1" },
    ]) {
      store.set("treyl.market.v1.XLM", JSON.stringify({ ...q, ...invalid }));
      assert.equal(cachedMarketRate("XLM"), undefined);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("Base discovery keeps atomic units and rejects other senders", () => {
  const owner = "0x" + "1".repeat(40);
  const item = {
    from: { hash: owner },
    to: { hash: "0x" + "2".repeat(40) },
    raw_input: "0x" as const,
    value: "123456789123456789",
    timestamp: new Date().toISOString(),
    hash: "0x" + "f".repeat(64),
  };
  assert.equal(baseCandidate(owner, item).amount, "0.123456789123456789");
  assert.throws(() => baseCandidate(item.to.hash, item));
});

import { Memo, Asset as StellarAsset } from "@stellar/stellar-sdk/base";
test("cash out binds the exact USDC issuer, amount and uint64 memo to the envelope", async (t) => {
  const from = stellarAddress(new Uint8Array(32).fill(1)),
    to = stellarAddress(new Uint8Array(32).fill(2));
  const memo = "10000000000000008";
  const tx = new TransactionBuilder(new Account(from, "42"), {
    networkPassphrase: Networks.PUBLIC,
    fee: "100",
  })
    .addOperation(
      Operation.payment({
        destination: to,
        amount: "0.69345",
        asset: new StellarAsset(
          "USDC",
          "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
        ),
      }),
    )
    .addMemo(Memo.id(memo))
    .setTimeout(120)
    .build();
  const hash = Buffer.from(tx.hash()).toString("hex");
  const row: Withdrawal = {
    network: "Stellar Mainnet",
    from,
    to,
    amount: "0.69345",
    asset: "USDC",
    memo,
    memoType: "id",
    hash,
    created: 0,
    fee: "",
  };
  let reported = memo;
  t.mock.method(globalThis, "fetch", async (url: string) =>
    Response.json(
      url.endsWith("/")
        ? { network_passphrase: Networks.PUBLIC }
        : {
            hash,
            successful: true,
            source_account: from,
            operation_count: 1,
            fee_charged: "100",
            created_at: new Date().toISOString(),
            memo_type: "id",
            memo: reported,
            envelope_xdr: tx.toXDR(),
          },
    ),
  );
  assert.equal((await confirmWithdrawal(row, from)).status, "Confirmed");
  await assert.rejects(
    confirmWithdrawal({ ...row, memoType: undefined }, from),
  );
  await assert.rejects(confirmWithdrawal({ ...row, amount: "0.693451" }, from));
  reported = "10000000000000009";
  await assert.rejects(confirmWithdrawal({ ...row, memo: reported }, from));
  await assert.rejects(
    prepareWithdrawal({ ...row, memo: "18446744073709551616" }),
  );
  await assert.rejects(prepareWithdrawal(row, Date.now() - 1));
});

import { completeBalance, portfolioRead } from "../packages/chain/portfolio.ts";
test("overview never treats a missing asset as zero", () => {
  assert.equal(completeBalance([0n, 0n]), 0n);
  assert.equal(completeBalance([0n, 1000001n, 2500000n, 1000001n]), 4500002n);
  assert.equal(completeBalance([0n, null, 2500000n]), undefined);
  assert.equal(completeBalance([0n, undefined]), undefined);
});
test("portfolio retries a temporary failure without retrying cancelled reads", async () => {
  const controller = new AbortController();
  let calls = 0;
  const read = async () => {
    if (++calls === 1) throw Error("offline");
    return 0n;
  };
  assert.equal(await portfolioRead(controller.signal, read), 0n);
  controller.abort();
  await assert.rejects(portfolioRead(controller.signal, read));
  assert.equal(calls, 2);
});

import {
  fitsCashBudget,
  parseSource,
  sources,
  checkConversion,
  type Pending,
} from "../packages/chain/cash-conversion.ts";
import {
  verifyStellarDelivery,
  checkCashDestination,
} from "../packages/chain/withdraw.ts";
test("bank funding handles all six sources at their own precision", () => {
  assert.deepEqual(
    sources.map((s) => s.chain + ":" + s.asset),
    [
      "stellar:USDC",
      "sui:SUI",
      "sui:USDC",
      "stellar:XLM",
      "base:ETH",
      "base:USDC",
    ],
  );
  for (const s of sources) {
    const smallest = "0." + "0".repeat(s.decimals - 1) + "1";
    assert.equal(parseSource(s, smallest), 1n);
    for (const bad of ["0", "-1", "1e6", smallest + "1"])
      assert.throws(() => parseSource(s, bad));
  }
});
test("conversion independently checks Stellar delivery and the source debit", async (t) => {
  const owner = stellarAddress(new Uint8Array(32).fill(2)),
    hash = "a".repeat(64);
  const result = {
    to: owner,
    from: owner,
    transaction_hash: hash,
    transaction_successful: true,
    asset_code: "USDC",
    asset_issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    amount: "0.9920000",
    type: "path_payment_strict_send",
    source_asset_type: "native",
    source_amount: "2.0000000",
  };
  t.mock.method(globalThis, "fetch", async (url: string) =>
    Response.json(
      url.endsWith("/")
        ? { network_passphrase: Networks.PUBLIC }
        : { _embedded: { records: [result] } },
    ),
  );
  const check = () =>
    verifyStellarDelivery(owner, hash, "0.99", undefined, "2");
  assert.equal(await check(), "0.992");
  await assert.rejects(verifyStellarDelivery(owner, hash, "0.99", "0.993"));
  for (const change of [
    { amount: "0.98" },
    { source_amount: "2.1" },
    { transaction_successful: false },
    { asset_issuer: owner },
    { to: "wrong" },
    { transaction_hash: "wrong" },
  ]) {
    const original = { ...result };
    Object.assign(result, change);
    await assert.rejects(check());
    Object.assign(result, original);
  }
});
test("pending conversions cannot use unrelated wallets or provider deposit hashes", async () => {
  const a = {
    "Stellar Mainnet": stellarAddress(new Uint8Array(32).fill(5)),
    "Base Mainnet": "0x" + "a".repeat(40),
    "Sui Mainnet": "0x" + "b".repeat(64),
  };
  const row: Pending = {
    intent: {
      chain: "base",
      asset: "ETH",
      amount: "0.01",
      nonce: "a".repeat(64),
      source: a["Base Mainnet"],
      stellar: a["Stellar Mainnet"],
      id: "swp_abcd123456",
    },
    hash: "0x" + "1".repeat(64),
    deposit: "0x" + "2".repeat(40),
    minimum: "10",
    fee: "0.001 ETH",
  };
  const order = {
    id: row.intent.id!,
    deposit: row.deposit,
    minimum: "10",
    status: "processing",
    received: "11",
    expected: "11",
    delivery: "b".repeat(64),
    payment: "0x" + "3".repeat(64),
    expires: "",
  };
  assert.equal(await checkConversion(row, a, async () => order), null);
  await assert.rejects(
    checkConversion(
      row,
      { ...a, "Stellar Mainnet": "other" },
      async () => order,
    ),
  );
  await assert.rejects(
    checkConversion(row, a, async () => ({ ...order, status: "completed" })),
  );
});
test("cross-network funding requires enough XLM for the payout and USDC trustline capacity", async (t) => {
  const owner = stellarAddress(new Uint8Array(32).fill(3));
  const line = {
    asset_code: "USDC",
    asset_issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    is_authorized: true,
    limit: "10",
    balance: "1",
    buying_liabilities: "0",
  };
  const native = {
    asset_type: "native",
    balance: "1.51",
    selling_liabilities: "0",
  };
  t.mock.method(globalThis, "fetch", async (url: string) =>
    Response.json(
      url.endsWith("/")
        ? { network_passphrase: Networks.PUBLIC }
        : url.includes("ledgers")
          ? {
              _embedded: {
                records: [
                  {
                    base_reserve_in_stroops: 5000000,
                    base_fee_in_stroops: 100,
                  },
                ],
              },
            }
          : url.includes("fee_stats")
            ? { fee_charged: { p90: "100" } }
            : {
                id: owner,
                signers: [{ key: owner, weight: 1 }],
                thresholds: { med_threshold: 1 },
                subentry_count: 1,
                num_sponsored: 0,
                num_sponsoring: 0,
                balances: [line, native],
              },
    ),
  );
  await checkCashDestination(owner, "9");
  await assert.rejects(checkCashDestination(owner, "10"));
  native.balance = "1.5";
  await assert.rejects(checkCashDestination(owner, "1"));
});

test("cash-out includes the bank fee inside the converted USDC limit", () => {
  assert.ok(fitsCashBudget("1.0000000", "1"));
  assert.ok(!fitsCashBudget("1.000001", "1.0000009"));
  assert.ok(!fitsCashBudget("0.1234567", "1"));
  assert.ok(!fitsCashBudget("1", "0.9999999"));
});
test("one USDC cash deposit uses zero SUI and the exact recipient", async () => {
  const payment = {
    sender: "0x" + "1".repeat(64),
    recipient: "0x" + "2".repeat(64),
    amount: units("1"),
  };
  assert.throws(() => gaslessUSDC({ ...payment, amount: 9999n }, 100n));
  const tx = gaslessUSDC(payment, 100n);
  const validity = tx.getData().expiration?.ValidDuring;
  assert.equal(validity?.minEpoch, "100");
  assert.equal(validity?.maxEpoch, "101");
  assert.equal(validity?.chain, "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S");
  await tx.build({
    onlyTransactionKind: true,
    assumeSufficientAddressBalances: true,
  });
  const { gasData, commands, inputs } = tx.getData();
  assert.deepEqual(gasData.payment, []);
  assert.equal(gasData.price, "0");
  assert.equal(gasData.budget, "0");
  const call = commands.at(-1)?.MoveCall;
  assert.equal(call?.module, "balance");
  assert.equal(call?.function, "send_funds");
  assert.deepEqual(call?.typeArguments, [usdc]);
  assert.ok(JSON.stringify(inputs).includes("1000000"));
  assert.ok(
    JSON.stringify(inputs).includes(
      Buffer.from(payment.recipient.slice(2), "hex").toString("base64"),
    ),
  );
});

test("reverse swaps and stablecoin pairs require the selected credit", () => {
  const owner = "0x" + "3".repeat(64);
  const change = {
    address: owner,
    coinType: "0x2::sui::SUI",
    amount: "100000001",
  };
  checkDelivery(owner, 100000001n, [change], "SUI");
  assert.throws(() => checkDelivery(owner, 100000001n, [change], "AUSD"));
  const stable = { ...change, coinType: stableTypes.AUSD, amount: "1000000" };
  checkDelivery(owner, 1000000n, [stable], "AUSD");
  assert.throws(() => checkDelivery(owner, 1000000n, [stable], "USDC"));
  assert.throws(() => checkDelivery(owner, 1000001n, [stable], "AUSD"));
});

import { totalUSDC } from "../packages/chain/portfolio.ts";
test("USDC totals only known balances in micros", () => {
  assert.equal(totalUSDC(1000001n, { active: true, usdc: 2n }, 3n), 1000006n);
  assert.equal(totalUSDC(1n, { active: false, usdc: null }, 0n), 1n);
  assert.equal(totalUSDC(1n, { active: true, usdc: null }, 0n), 1n);
  assert.equal(totalUSDC(1n, null, 2n), null);
  assert.equal(totalUSDC(1n, undefined, 2n), undefined);
});
import { testnetPayout } from "../packages/chain/testnet-payout.ts";
import { Keypair, FeeBumpTransaction } from "@stellar/stellar-sdk/base";
test("testnet payout charges the sponsor and preserves the signed payment", () => {
  const user = Keypair.random(),
    payer = Keypair.random();
  const q = {
    source: user.publicKey(),
    sponsor: payer.publicKey(),
    issuer: Keypair.random().publicKey(),
    recipient: Keypair.random().publicKey(),
    sequence: "20",
    memo: "10000000000000008",
    micros: 1000000n,
    availableMicros: 1000000n,
    expires: Math.floor(Date.now() / 1000) + 120,
  };
  assert.throws(() => testnetPayout({ ...q, micros: 1000001n }));
  assert.throws(() => testnetPayout({ ...q, sponsor: q.source }));
  const inner = testnetPayout(q);
  assert.throws(() => inner.attachUserSignature(payer.sign(inner.hash)));
  const outer = inner.attachUserSignature(user.sign(inner.hash));
  assert.throws(() => outer.attachSponsorSignature(user.sign(outer.hash)));
  const tx = TransactionBuilder.fromXDR(
    outer.attachSponsorSignature(payer.sign(outer.hash)),
    Networks.TESTNET,
  );
  assert(tx instanceof FeeBumpTransaction);
  assert.equal(tx.feeSource, q.sponsor);
  assert.equal(tx.fee, "200");
  assert.deepEqual(tx.innerTransaction.hash(), inner.hash);
  assert.equal(String(tx.innerTransaction.memo.value), q.memo);
  const op = tx.innerTransaction.operations[0];
  assert(
    op.type === "payment" &&
      op.destination === q.recipient &&
      op.amount === "1.0000000" &&
      op.asset.getIssuer() === q.issuer,
  );
});
import { estimateNaira } from "../packages/chain/cash-conversion.ts";
test("indicative naira rounds down without changing the payout budget", () => {
  assert.equal(estimateNaira("1.1", 1500), 1650);
  assert.equal(estimateNaira("0.666666", 1500), 999);
  assert.throws(() => estimateNaira("1.0000001", 1500));
  assert.throws(() => estimateNaira("1", NaN));
});

import { depositNaira } from "../packages/chain/cash-conversion.ts";
test("add money converts USDC targets to whole naira with collection fees", () => {
  assert.equal(depositNaira("1", 1519.78, 0), 1520);
  assert.equal(depositNaira("10", 1500, 50), 15076);
  assert.equal(depositNaira("1.000001", 1500, 0), 1501);
  assert.equal(depositNaira("1", 1500, 10000), 0);
  assert.equal(depositNaira("1e2", 1500, 0), 0);
});

import { matchesCashBudget, preparePayout } from "../packages/chain/payout.ts";
test("wallet payout binds a single signing attempt to the exact deposit and claim", async () => {
  const owner = "0x" + "a".repeat(64),
    wallet = { toSuiAddress: () => owner } as Parameters<
      Awaited<ReturnType<typeof preparePayout>>["send"]
    >[0];
  const base = "0x" + "a".repeat(40);
  const accounts = {
    "Sui Mainnet": owner,
    "Base Mainnet": base,
    "Stellar Mainnet": "source",
  };
  const d = {
    WalletFunding: true,
    Address: "0x" + "b".repeat(64),
    Amount: "1.6884000",
    Chain: "sui",
    Asset: "USDC",
    Memo: "",
    RefundTo: owner,
    ExpiresAt: new Date(Date.now() + 90000).toISOString(),
  };
  const source = {
    asset: "USDC",
    chain: "sui",
    amount: "1.6884",
    refundTo: owner,
  };
  assert(matchesCashBudget(source, d));
  for (const patch of [
    { Amount: "1.6884001" },
    { Amount: "1.6883" },
    { RefundTo: d.Address },
    { Chain: "base" },
    { Asset: "SUI" },
  ])
    assert(!matchesCashBudget(source, { ...d, ...patch }));
  const stellar = { chain: "stellar", asset: "USDC", amount: "1.69" };
  assert(
    matchesCashBudget(stellar, { ...d, Chain: "stellar", RefundTo: undefined }),
  );
  assert(
    !matchesCashBudget(stellar, {
      ...d,
      Chain: "stellar",
      RefundTo: undefined,
      Amount: "1.68",
    }),
  );
  const events: string[] = [];
  const services: NonNullable<Parameters<typeof preparePayout>[3]> = {
    async fundSwap(asset, p, w, claim) {
      assert.equal(asset, "USDC");
      assert.equal(p.amount, 1688400n);
      assert.equal(p.recipient, d.Address);
      assert.equal(w, wallet);
      events.push("signed");
      await claim("digest", 0n);
      events.push("sent");
    },
    async reviewSui(p) {
      assert.equal(p.amount, 1688400000n);
      return { ...p, bytes: new Uint8Array(), digest: "digest", fee: 10000n };
    },
    async sendSui(q, w, claim) {
      events.push("signed");
      await claim();
      events.push("sent");
      return {
        Asset: "SUI",
        Sender: q.sender,
        Recipient: q.recipient,
        Amount: q.amount.toString(),
        Digest: q.digest,
        Timestamp: "",
      };
    },
    async prepareWithdrawal(request, deadline) {
      assert.equal(deadline, Date.parse(d.ExpiresAt) - 5000);
      assert.equal(request.amount, "1.6884");
      if (request.asset === "USDC" && request.network.startsWith("Stellar")) {
        assert.equal(request.memoType, "id");
        assert.equal(request.memo, "10000000000000010");
      }
      return {
        request,
        expires: deadline!,
        fee: "mock",
        send: async (w, claim) => {
          events.push("signed");
          await claim({ ...request, hash: "digest", created: 1, fee: "mock" });
          events.push("sent");
        },
      };
    },
  };
  for (const [chain, asset] of [
    ["sui", "USDC"],
    ["sui", "SUI"],
    ["base", "ETH"],
    ["base", "USDC"],
    ["stellar", "XLM"],
    ["stellar", "USDC"],
  ]) {
    const from = chain === "sui" ? owner : chain === "base" ? base : "source";
    const direct = chain === "stellar" && asset === "USDC";
    const review = await preparePayout(
      {
        ...d,
        Chain: chain,
        Asset: asset,
        RefundTo: direct ? undefined : from,
        Memo: direct ? "10000000000000010" : "",
      },
      owner,
      accounts,
      services,
    );
    events.length = 0;
    await review.send(wallet, async (hash, sender) => {
      assert.equal(hash, "digest");
      assert.equal(sender, from);
      events.push("claim");
    });
    assert.deepEqual(events, ["signed", "claim", "sent"]);
    await assert.rejects(review.send(wallet, async () => {}));
  }
  for (const patch of [
    { FundingHash: "used" },
    { WalletFunding: false },
    { ExpiresAt: "invalid" },
    { RefundTo: d.Address },
    { Amount: "1.0000001" },
    { Memo: "unexpected" },
  ]) {
    await assert.rejects(
      preparePayout({ ...d, ...patch }, owner, accounts, services),
    );
  }
  events.length = 0;
  const blocked = await preparePayout(d, owner, accounts, services);
  await assert.rejects(
    blocked.send(wallet, async () => {
      throw Error("already claimed");
    }),
  );
  assert.deepEqual(events, ["signed"]);
});
