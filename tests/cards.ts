import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { requestSuiFromFaucetV2 } from "@mysten/sui/faucet";
import { Transaction } from "@mysten/sui/transactions";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import {
  mainUSDC as usdc,
  genesis,
  type Command,
} from "../packages/chain/cards.ts";
const baseUrl = "http://127.0.0.1:19240";
const client = new SuiGrpcClient({ network: "localnet", baseUrl });
const virtual =
  process.env.TEST_PASSKEY === "1"
    ? await (await import("./card-passkey.ts")).virtualPublisher()
    : undefined;
try {
  const signer = virtual?.signer ?? Ed25519Keypair.generate();
  const sender = signer.toSuiAddress(),
    recipient = Ed25519Keypair.generate().toSuiAddress();
  await requestSuiFromFaucetV2({
    host: "http://127.0.0.1:19243",
    recipient: sender,
  });
  async function execute(tx: Transaction, key = signer) {
    tx.setSender(key.toSuiAddress());
    tx.setGasOwner(sender);
    const transaction = await tx.build({ client });
    const { signature } = await signer.signTransaction(transaction);
    const r = await client.core.executeTransaction({
      transaction,
      signatures:
        key === signer
          ? [signature]
          : [signature, (await key.signTransaction(transaction)).signature],
      include: { effects: true, objectTypes: true },
    });
    assert(r.Transaction, JSON.stringify(r.FailedTransaction?.status));
    const { Transaction: result } = await client.core.waitForTransaction({
      digest: r.Transaction.digest,
      include: { effects: true, objectTypes: true },
    });
    assert(result);
    return result;
  }
  async function publish(cwd: string) {
    const { modules, dependencies } = JSON.parse(
      execFileSync(
        process.env.SUI_BIN || "sui",
        ["move", "build", "--dump-bytecode-as-base64", "--no-tree-shaking"],
        {
          cwd,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        },
      ),
    );
    const pub = new Transaction();
    const [cap] = pub.publish({ modules, dependencies });
    pub.transferObjects([cap], sender);
    const pkg = await execute(pub);
    const id = pkg.effects.changedObjects.find(
      (o) => o.outputState === "PackageWrite",
    )?.objectId;
    assert(id);
    return { id, objects: pkg.objectTypes };
  }
  const token = await publish("tests/fixture");
  const coin = token.id + "::usdc::USDC";
  const cap = Object.keys(token.objects).find((id) =>
    token.objects[id].includes("::coin::TreasuryCap<"),
  );
  assert(cap);
  const merchant = Ed25519Keypair.generate();
  await requestSuiFromFaucetV2({
    host: "http://127.0.0.1:19243",
    recipient: merchant.toSuiAddress(),
  });
  const mint = new Transaction();
  mint.moveCall({
    target: "0x2::coin::mint_and_transfer",
    typeArguments: [coin],
    arguments: [
      mint.object(cap),
      mint.pure.u64(100000000),
      mint.pure.address(sender),
    ],
  });
  await execute(mint);
  const tmp = mkdtempSync(resolve(".tools/cardtest-"));
  mkdirSync(tmp + "/sources");
  writeFileSync(tmp + "/Move.toml", readFileSync("contracts/card/Move.toml"));
  writeFileSync(
    tmp + "/sources/card.move",
    readFileSync("contracts/card/sources/card.move", "utf8").replace(
      usdc.slice(2),
      coin.slice(2),
    ),
  );
  writeFileSync(
    tmp + "/card-package.json",
    execFileSync(
      process.env.SUI_BIN || "sui",
      ["move", "build", "--dump-bytecode-as-base64", "--no-tree-shaking"],
      { cwd: tmp },
    ),
  );
  const chain = (await client.core.getChainIdentifier()).chainIdentifier;
  writeFileSync(
    tmp + "/cards.ts",
    readFileSync("packages/chain/cards.ts", "utf8")
      .replace(usdc, coin)
      .replace(genesis, chain)
      .replace('"mainnet"', '"localnet"')
      .replace("https://fullnode.mainnet.sui.io:443", baseUrl),
  );
  process.env.NEXT_PUBLIC_MAINNET_GRPC = baseUrl;
  const lib: typeof import("../packages/chain/cards.ts") = await import(
    tmp + "/cards.ts"
  );
  let pkg = "";
  async function send(op: Command, key = signer) {
    const q = await lib.buildCard(key.toSuiAddress(), pkg, op);
    return lib.submitCard(q, key, () => {});
  }
  const published = await send({ kind: "publish" });
  pkg = await lib.deployment(published.digest);
  const limits = {
    per: 20000000n,
    daily: 50000000n,
    weekly: 80000000n,
    merchants: [merchant.toSuiAddress()],
  };
  await send({ kind: "create", single: false, limits });
  const owned = async () => (await lib.cards(sender, pkg))[0];
  const card = (await owned()).id;
  await send({ kind: "fund", card, amount: 100000000n });
  assert.equal((await owned()).funds, "100000000");
  const created = await send(
    { kind: "invoice", amount: 15000000n, expires: Date.now() + 3600000 },
    merchant,
  );
  const invoice = Object.keys(created.objectTypes).find((k) =>
    created.objectTypes[k].endsWith("::card::Invoice"),
  )!;
  const op = { kind: "pay", card, invoice } as const;
  await send({ kind: "set_frozen", card, freeze: true });
  await assert.rejects(() => send(op));
  await send({ kind: "set_frozen", card, freeze: false });
  const payment = await send(op);
  const result = await lib.checkout(pkg, invoice);
  assert.equal(result.proof?.payer, sender);
  assert.equal(result.digest, payment.digest);
  assert.equal((await owned()).funds, "85000000");
  assert.equal(
    (
      await client.core.getBalance({
        owner: merchant.toSuiAddress(),
        coinType: coin,
      })
    ).balance.balance,
    "15000000",
  );
  await assert.rejects(() => send(op));
  await send({ kind: "withdraw", card, amount: 85000000n });
  assert.equal((await owned()).funds, "0");
  console.log(
    JSON.stringify({
      network: "localnet",
      pkg,
      card,
      invoice,
      funded: 100,
      paid: 15,
      remaining: 85,
      withdrawn: 85,
      receipt: result,
    }),
  );
} finally {
  await virtual?.close();
}
