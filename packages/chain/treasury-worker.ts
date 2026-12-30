// Standalone worker process only. No server key material or arbitrary signing requests.
import {
  Account,
  Keypair,
  Memo,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk/base";
import { createPublicKey } from "node:crypto";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

type Job = {
  source: string;
  destination: string;
  order: string;
  expires: number;
  sequence: string;
  fee: number;
};
export function payoutTransaction(job: Job, now: number) {
  const { source, destination, order, expires, sequence, fee } = job;
  if (
    !StrKey.isValidEd25519PublicKey(source) ||
    !StrKey.isValidEd25519PublicKey(destination) ||
    destination === source ||
    !/^[a-f0-9]{64}$/.test(order) ||
    !/^\d{1,19}$/.test(sequence) ||
    BigInt(sequence) >= 9223372036854775807n ||
    !Number.isSafeInteger(fee) ||
    fee < 100 ||
    fee > 100000 ||
    !Number.isSafeInteger(expires) ||
    expires <= now ||
    expires > now + 120
  )
    throw Error("Invalid activation");
  return new TransactionBuilder(new Account(source, sequence), {
    networkPassphrase: Networks.PUBLIC,
    fee: String(fee),
    timebounds: { minTime: 0, maxTime: expires },
  })
    .addOperation(
      Operation.createAccount({ destination, startingBalance: "1.5100000" }),
    )
    .addMemo(Memo.text(order.slice(0, 28)))
    .build();
}

async function request(
  url: string,
  headers: Record<string, string>,
  body?: string,
) {
  const res = await fetch(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(7000),
    method: body ? "POST" : "GET",
    body,
  });
  if (!res.ok) throw Error("Worker provider unavailable");
  return res.json();
}

export async function managedCreation(
  version: string,
  job: Job | { inspect: true },
) {
  if (
    !/^projects\/[a-z0-9-]+\/locations\/[a-z0-9-]+\/keyRings\/[\w-]+\/cryptoKeys\/[\w-]+\/cryptoKeyVersions\/[1-9]\d*$/.test(
      version,
    )
  )
    throw Error("Invalid key version");

  const token = await request(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    { "Metadata-Flavor": "Google" },
  );
  if (!token.access_token) throw Error("Worker identity missing");
  const headers = {
    Authorization: "Bearer " + token.access_token,
    "Content-Type": "application/json",
  };
  const kms = "https://cloudkms.googleapis.com/v1/" + version;
  const pub = await request(kms + "/publicKey", headers);
  const jwk = createPublicKey(pub.pem).export({ format: "jwk" });
  if (pub.algorithm !== "EC_SIGN_ED25519" || jwk.crv !== "Ed25519" || !jwk.x)
    throw Error("Wrong key");
  const source = StrKey.encodeEd25519PublicKey(Buffer.from(jwk.x, "base64url"));
  if ("inspect" in job) return { source };
  if (source !== job.source) throw Error("Wrong treasury");
  const tx = payoutTransaction(job, Math.floor(Date.now() / 1000));
  const hash = Buffer.from(tx.hash());
  const result = await request(
    kms + ":asymmetricSign",
    headers,
    JSON.stringify({ data: hash.toString("base64") }),
  );
  if (
    result.name !== version ||
    !Keypair.fromPublicKey(source).verify(
      hash,
      Buffer.from(result.signature, "base64"),
    )
  )
    throw Error("Wrong signature");
  tx.addSignature(source, result.signature);
  return { hash: hash.toString("hex"), envelope: tx.toXDR() };
}
async function run() {
  const job = JSON.parse(readFileSync(0, "utf8"));
  const result = await managedCreation(
    process.env.TREYL_KMS_VERSION ?? "",
    job,
  );
  process.stdout.write(JSON.stringify(result));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run().catch(() => {
    process.exitCode = 1;
  });
