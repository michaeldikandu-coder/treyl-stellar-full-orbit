import {
  Asset,
  Account,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk/base";
import { formatUnits } from "viem";

// Testnet only. The wallet signs the exact payment, then an independent
// fee account signs the outer envelope. Neither key enters this module.
export function testnetPayout(q: {
  source: string;
  sequence: string;
  issuer: string;
  recipient: string;
  memo: string;
  micros: bigint;
  availableMicros: bigint;
  sponsor: string;
  expires: number;
}) {
  const {
    source,
    sequence,
    issuer,
    recipient,
    memo,
    micros,
    availableMicros,
    sponsor,
    expires,
  } = q;
  const now = Math.floor(Date.now() / 1000);
  if (
    micros <= 0n ||
    micros > availableMicros ||
    micros > 922337203685477580n ||
    new Set([source, issuer, recipient, sponsor]).size !== 4 ||
    !Number.isSafeInteger(expires) ||
    expires <= now + 5 ||
    !/^\d{1,20}$/.test(memo) ||
    BigInt(memo) > 18446744073709551615n
  )
    throw Error("Invalid payout");
  const user = Keypair.fromPublicKey(source),
    payer = Keypair.fromPublicKey(sponsor);
  const tx = new TransactionBuilder(new Account(source, sequence), {
    networkPassphrase: Networks.TESTNET,
    fee: "100",
  })
    .addMemo(Memo.id(memo))
    .addOperation(
      Operation.payment({
        destination: recipient,
        asset: new Asset("USDC", issuer),
        amount: formatUnits(micros, 6),
      }),
    )
    .setTimeout(Math.min(90, expires - now))
    .build();
  return {
    hash: tx.hash(),
    attachUserSignature(signature: Uint8Array) {
      if (
        tx.signatures.length ||
        !user.verify(tx.hash(), Buffer.from(signature))
      )
        throw Error("Invalid wallet signature");
      tx.addSignature(source, Buffer.from(signature).toString("base64"));
      const outer = TransactionBuilder.buildFeeBumpTransaction(
        sponsor,
        "100",
        tx,
        Networks.TESTNET,
      );
      return {
        request: outer.toXDR(),
        hash: outer.hash(),
        attachSponsorSignature(sig: Uint8Array) {
          if (
            outer.signatures.length ||
            !payer.verify(outer.hash(), Buffer.from(sig))
          )
            throw Error("Invalid sponsor signature");
          outer.addSignature(sponsor, Buffer.from(sig).toString("base64"));
          return outer.toXDR();
        },
      };
    },
  };
}
