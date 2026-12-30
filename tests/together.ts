import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { requestSuiFromFaucetV2 } from "@mysten/sui/faucet";
import { Transaction } from "@mysten/sui/transactions";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { usdc } from "../packages/chain/index.ts";
const baseUrl = "http://127.0.0.1:19200";
const client = new SuiGrpcClient({ network: "localnet", baseUrl });
const signer = Ed25519Keypair.generate();
const sender = signer.toSuiAddress(),
  recipient = Ed25519Keypair.generate().toSuiAddress();
await requestSuiFromFaucetV2({
  host: "http://127.0.0.1:19223",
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
const friends = [signer, Ed25519Keypair.generate(), Ed25519Keypair.generate()];
const mint = new Transaction();
for (const k of friends.slice(1))
  mint.moveCall({
    target: "0x2::coin::mint_and_transfer",
    typeArguments: [coin],
    arguments: [
      mint.object(cap),
      mint.pure.u64(20000000),
      mint.pure.address(k.toSuiAddress()),
    ],
  });
await execute(mint);
mkdirSync(".tools", { recursive: true });
const tmp = mkdtempSync(resolve(".tools/paytest-"));
mkdirSync(tmp + "/sources");
writeFileSync(tmp + "/Move.toml", readFileSync("contracts/sui/Move.toml"));
writeFileSync(
  tmp + "/sources/together.move",
  readFileSync("contracts/sui/sources/together.move", "utf8").replace(
    usdc.slice(2),
    coin.slice(2),
  ),
);
const pkg = await publish(tmp);
writeFileSync(
  tmp + "/chain.ts",
  readFileSync("packages/chain/index.ts", "utf8")
    .replace(usdc, coin)
    .replace('"mainnet"', '"localnet"')
    .replace("https://fullnode.mainnet.sui.io:443", baseUrl),
);
process.env.NEXT_PUBLIC_MAINNET_POOL_PACKAGE = pkg.id;
const sdk: typeof import("../packages/chain/index.ts") = await import(
  tmp + "/chain.ts"
);
async function run(
  op: import("../packages/chain/index.ts").Operation,
  key = signer,
) {
  const actor = key.toSuiAddress();
  const result = await execute(await sdk.groupTx(actor, op), key);
  return sdk.confirmedBill(result.digest, actor, op);
}
const create = (ms: number) =>
  run({
    kind: "create",
    target: 60000000n,
    suggested: 20000000n,
    recipient,
    deadline: Date.now() + ms,
  });
let bill = await create(600000);
for (const friend of friends) {
  bill = await run({ kind: "contribute", bill, amount: 20000000n }, friend);
  assert.equal(
    await sdk.balance(recipient),
    bill.shares.length === 3 ? 60000000n : 0n,
  );
}
assert(bill.receipt);
assert.equal(bill.funds, "0");
console.log("Settled", bill.digest);
let expired = await create(18000);
expired = await run({ kind: "contribute", bill: expired, amount: 10000000n });
assert.equal(await sdk.balance(sender), 0n);
await new Promise((done) =>
  setTimeout(done, Math.max(0, Number(expired.deadline) - Date.now() + 2500)),
);
expired = await run({ kind: "reclaim", bill: expired, index: 0 });
assert.equal(await sdk.balance(sender), 10000000n);
assert(expired.shares[0].refunded);
assert.equal(expired.funds, "0");
console.log(
  JSON.stringify({ network: "localnet", coin, package: pkg.id, bill, expired }),
);
