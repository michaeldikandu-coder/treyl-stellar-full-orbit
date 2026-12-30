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
async function execute(tx: Transaction) {
  tx.setSender(sender);
  const transaction = await tx.build({ client });
  const { signature } = await signer.signTransaction(transaction);
  const r = await client.core.executeTransaction({
    transaction,
    signatures: [signature],
    include: { effects: true },
  });
  assert(r.Transaction, JSON.stringify(r.FailedTransaction?.status));
  const { Transaction: result } = await client.core.waitForTransaction({
    digest: r.Transaction.digest,
    include: { effects: true },
  });
  assert(result);
  return result;
}
const { modules, dependencies } = JSON.parse(
  execFileSync(
    process.env.SUI_BIN || "sui",
    ["move", "build", "--dump-bytecode-as-base64", "--no-tree-shaking"],
    {
      cwd: "tests/fixture",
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
const coin = id + "::usdc::USDC";
mkdirSync(".tools", { recursive: true });
const path = mkdtempSync(resolve(".tools/transfer-")) + "/chain.ts";
writeFileSync(
  path,
  readFileSync("packages/chain/index.ts", "utf8")
    .replace(usdc, coin)
    .replace("'mainnet'", "'localnet'")
    .replace('"mainnet"', '"localnet"')
    .replace("https://fullnode.mainnet.sui.io:443", baseUrl),
);
const sdk: typeof import("../packages/chain/index.ts") = await import(path);
assert.equal(await sdk.balance(sender), 30000000n);
const p = { sender, recipient, amount: 20000000n };
await assert.rejects(sdk.transfer({ ...p, amount: 31000000n }));
const { digest } = await execute(await sdk.transfer(p));
await sdk.verify(digest, p);
await assert.rejects(sdk.verify(digest, { ...p, amount: 10000000n }));
const after = await sdk.balance(sender),
  received = await sdk.balance(recipient);
assert.equal(after, 10000000n);
assert.equal(received, p.amount);
console.log(
  JSON.stringify({
    network: "localnet",
    coin,
    sender,
    recipient,
    digest,
    senderBefore: "30000000",
    senderAfter: String(after),
    received: String(received),
  }),
);
