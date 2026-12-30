import { equalBytes } from "@noble/curves/utils.js";
import type { PasskeyKeypair } from "@mysten/sui/keypairs/passkey";
import { checkChain, mainnet as sui, mainUSDC } from "./cards.ts";
import { ed25519 } from "@noble/curves/ed25519.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base32nopad, base64urlnopad } from "@scure/base";

export const nativeNetworks = [
  "Sui Mainnet",
  "Stellar Mainnet",
  "Base Mainnet",
] as const;
export type NativeNetwork = (typeof nativeNetworks)[number];
export type NativeAccounts = Record<NativeNetwork, string>;
const scope = "Treyl/native-wallets/mainnet/v1";

// Stellar StrKey public account: version byte, Ed25519 public key, little-endian CRC16-XModem.
export function stellarAddress(publicKey: Uint8Array) {
  if (publicKey.length !== 32) throw Error("Invalid Stellar public key.");
  const payload = concatBytes(Uint8Array.of(6 << 3), publicKey);
  let crc = 0;
  for (const byte of payload) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++)
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return base32nopad.encode(
    concatBytes(payload, Uint8Array.of(crc & 255, crc >> 8)),
  );
}

export function baseAddress(publicKey: Uint8Array) {
  if (publicKey.length !== 65 || publicKey[0] !== 4)
    throw Error("Invalid Base public key.");
  const raw = bytesToHex(keccak_256(publicKey.subarray(1)).slice(-20));
  const checksum = bytesToHex(keccak_256(utf8ToBytes(raw)));
  return (
    "0x" +
    Array.from(raw, (c, i) =>
      parseInt(checksum[i], 16) >= 8 ? c.toUpperCase() : c,
    ).join("")
  );
}

// Only public addresses leave this function. Never fall back to public credential data.
export function deriveNativeAccounts(
  output: Uint8Array,
  owner: string,
): NativeAccounts {
  if (
    output.length !== 32 ||
    !output.some(Boolean) ||
    !/^0x[0-9a-f]{64}$/.test(owner)
  )
    throw Error("Invalid passkey material.");
  const { stellar, base } = deriveKeys(output, owner);
  try {
    const ed = ed25519.getPublicKey(stellar),
      evm = secp256k1.getPublicKey(base, false);
    const proof = utf8ToBytes(scope + "/ownership/" + owner);
    if (
      !ed25519.verify(ed25519.sign(proof, stellar), proof, ed) ||
      !secp256k1.verify(secp256k1.sign(proof, base), proof, evm)
    )
      throw Error("Account check failed.");
    return {
      "Sui Mainnet": owner,
      "Stellar Mainnet": stellarAddress(ed),
      "Base Mainnet": baseAddress(evm),
    };
  } finally {
    stellar.fill(0);
    base.fill(0);
  }
}

function deriveKeys(output: Uint8Array, owner: string) {
  if (output.length !== 32 || !output.some(Boolean))
    throw Error("Invalid passkey material.");
  const salt = sha256(utf8ToBytes(scope + "/" + owner));
  const stellar = hkdf(
    sha256,
    output,
    salt,
    utf8ToBytes("stellar/mainnet/ed25519"),
    32,
  );
  const base = hkdf(
    sha256,
    output,
    salt,
    utf8ToBytes("base/8453/secp256k1"),
    32,
  );
  return { stellar, base };
}

export async function authorizeWithdrawal(
  wallet: PasskeyKeypair,
  network: "Stellar Mainnet" | "Base Mainnet",
  sender: string,
  hash: Uint8Array,
) {
  const digest = new Uint8Array(hash);
  if (digest.length !== 32) throw Error("Invalid transaction.");
  return withPasskey(wallet, digest, (output) => {
    const { stellar, base } = deriveKeys(output, wallet.toSuiAddress());
    try {
      if (
        network === "Stellar Mainnet" &&
        stellarAddress(ed25519.getPublicKey(stellar)) === sender
      )
        return ed25519.sign(digest, stellar);
      if (
        network === "Base Mainnet" &&
        baseAddress(secp256k1.getPublicKey(base, false)) === sender
      )
        return secp256k1.sign(digest, base, {
          prehash: false,
          format: "recovered",
        });
      throw Error("Wallet mismatch.");
    } finally {
      stellar.fill(0);
      base.fill(0);
    }
  });
}

export async function unlockNativeAccounts(
  wallet: PasskeyKeypair,
): Promise<NativeAccounts> {
  return withPasskey(wallet, new Uint8Array(), (output) =>
    deriveNativeAccounts(output, wallet.toSuiAddress()),
  );
}

async function withPasskey<T>(
  wallet: PasskeyKeypair,
  intent: Uint8Array,
  use: (output: Uint8Array) => T,
): Promise<T> {
  const id = wallet.getCredentialId();
  if (!id?.length) throw Error("Sign in again with your original passkey.");
  const challenge = new Uint8Array(
    sha256(concatBytes(crypto.getRandomValues(new Uint8Array(32)), intent)),
  );
  const rpId = location.hostname;
  const result = await navigator.credentials.get({
    publicKey: {
      challenge,
      rpId,
      userVerification: "required",
      allowCredentials: [{ type: "public-key", id: new Uint8Array(id) }],
      extensions: {
        prf: { eval: { first: new Uint8Array(sha256(utf8ToBytes(scope))) } },
      },
    },
  });
  if (
    !(result instanceof PublicKeyCredential) ||
    !(result.response instanceof AuthenticatorAssertionResponse)
  )
    throw Error("Passkey required.");
  const response = result.response;
  const client = JSON.parse(new TextDecoder().decode(response.clientDataJSON));
  const auth = new Uint8Array(response.authenticatorData);
  if (
    !equalBytes(id, new Uint8Array(result.rawId)) ||
    client.type !== "webauthn.get" ||
    client.origin !== location.origin ||
    client.crossOrigin ||
    client.challenge !== base64urlnopad.encode(challenge) ||
    auth.length < 37 ||
    (auth[32] & 5) !== 5 ||
    !equalBytes(auth.slice(0, 32), sha256(utf8ToBytes(rpId))) ||
    !p256.verify(
      new Uint8Array(response.signature),
      concatBytes(auth, sha256(new Uint8Array(response.clientDataJSON))),
      wallet.getPublicKey().toRawBytes(),
      { format: "der", lowS: false },
    )
  )
    throw Error("Use the passkey for this wallet.");
  const first = result.getClientExtensionResults().prf?.results?.first;
  if (!first)
    throw Error(
      "This passkey doesn’t support PRF. Stellar and Base need a compatible passkey.",
    );
  const output = ArrayBuffer.isView(first)
    ? new Uint8Array(first.buffer, first.byteOffset, first.byteLength)
    : new Uint8Array(first);
  try {
    return use(output);
  } finally {
    output.fill(0);
  }
}

export type NativeBalance = {
  native: bigint;
  usdc: bigint | null;
  active: boolean;
};
export async function nativeBalance(
  network: NativeNetwork,
  owner: string,
  signal: AbortSignal,
): Promise<NativeBalance> {
  if (network === "Sui Mainnet") {
    await checkChain();
    const [coin, usd] = await Promise.all([
      sui.core.getBalance({ owner }),
      sui.core.getBalance({ owner, coinType: mainUSDC }),
    ]);
    return {
      native: BigInt(coin.balance.balance),
      usdc: BigInt(usd.balance.balance),
      active: true,
    };
  }
  const res = await fetch("/api/v1/mainnet/balance", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ network, address: owner }),
    signal,
    cache: "no-store",
  });
  if (!res.ok) throw Error("Network unavailable.");
  const data = await res.json();
  const integer = (v: unknown) => typeof v === "string" && /^\d{1,78}$/.test(v);
  if (
    data.network !== network ||
    data.address !== owner ||
    !integer(data.native) ||
    typeof data.active !== "boolean" ||
    !(
      integer(data.micros) ||
      (network === "Stellar Mainnet" && data.micros === null)
    )
  )
    throw Error("Balance unavailable.");
  return {
    native: BigInt(data.native),
    usdc: data.micros === null ? null : BigInt(data.micros),
    active: data.active,
  };
}
