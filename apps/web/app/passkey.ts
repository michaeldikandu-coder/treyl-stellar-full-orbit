import {
  BrowserPasskeyProvider,
  PasskeyKeypair,
  findCommonPublicKey,
} from "@mysten/sui/keypairs/passkey";

function provider(label = "Treyl wallet") {
  if (!window.isSecureContext || !window.PublicKeyCredential)
    throw Error(
      "Open Treyl in a browser that supports passkeys over HTTPS or localhost.",
    );
  return new BrowserPasskeyProvider("Treyl", {
    user: { name: label, displayName: label },
    extensions: { prf: {} },
    authenticatorSelection: {
      authenticatorAttachment: undefined,
      residentKey: "required",
      userVerification: "required",
    },
  });
}

// Cache only the public key. The authenticator holds the signing credential.
const sessionKey = "treyl.activePasskey.v1";

function forgetSession() {
  try {
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem("treyl.activationAlerts.v1");
  } catch {
    /* Storage unavailable. */
  }
}

export function signOut(wallet: PasskeyKeypair, forget = false) {
  const address = wallet.toSuiAddress();
  if (forget) {
    const id = wallet.getCredentialId();
    if (id)
      localStorage.removeItem(
        "treyl.public." + btoa(String.fromCharCode(...id)),
      );
    for (const prefix of [
      "treyl.name.",
      "treyl.tracked.v1.",
      "treyl.balanceAddresses.v1.",
      "treyl:mainnet:bill-draft:",
    ]) {
      localStorage.removeItem(prefix + address);
    }
  }
  forgetSession();
  if (typeof BroadcastChannel !== "undefined") {
    const channel = new BroadcastChannel("treyl.signout");
    channel.postMessage(address);
    channel.close();
  }
}

export function listenForSignOut(address: string, clear: () => void) {
  if (!address || typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel("treyl.signout");
  channel.onmessage = ({ data }) => {
    if (data === address) {
      forgetSession();
      clear();
    }
  };
  return () => channel.close();
}

export function restoreSession() {
  try {
    const raw = sessionStorage.getItem(sessionKey);
    if (!raw) return;
    const { credential, address } = JSON.parse(raw);
    if (
      typeof credential !== "string" ||
      !credential ||
      credential.length > 2048
    )
      return;
    const encoded = localStorage.getItem("treyl.public." + credential);
    if (!encoded) return;
    const decode = (v: string) =>
      Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
    const signer = new PasskeyKeypair(
      decode(encoded),
      provider(),
      decode(credential),
    );
    if (signer.toSuiAddress() === address) return signer;
  } catch {
    /* A missing or damaged cache requires an explicit unlock. */
  }
  forgetSession();
}

function remember(wallet: PasskeyKeypair) {
  forgetSession();
  const id = wallet.getCredentialId();
  if (id)
    try {
      localStorage.setItem(
        "treyl.public." + btoa(String.fromCharCode(...id)),
        wallet.getPublicKey().toBase64(),
      );
      sessionStorage.setItem(
        sessionKey,
        JSON.stringify({
          credential: btoa(String.fromCharCode(...id)),
          address: wallet.toSuiAddress(),
        }),
      );
    } catch {
      /* The same passkey can still open the wallet without this cache. */
    }
  return wallet;
}

export function hasSavedWallet() {
  try {
    return Object.keys(localStorage).some(
      (key) => key.startsWith("treyl.public.") && !!localStorage.getItem(key),
    );
  } catch {
    // Storage is unavailable. Sign-in still works without the cache.
    return true;
  }
}

export async function openPasskey(create: boolean, expected?: string) {
  if (create) {
    const register = async () => {
      if (expected || hasSavedWallet())
        throw Error("Use your existing wallet passkey to sign in.");
      const label = "Treyl wallet · " + crypto.randomUUID().slice(0, 8);
      return remember(await PasskeyKeypair.getPasskeyInstance(provider(label)));
    };
    // Recheck after another tab finishes enrollment.
    return navigator.locks
      ? navigator.locks.request("treyl.wallet.create", register)
      : register();
  }
  if (expected && !/^0x[0-9a-f]{64}$/i.test(expected))
    throw Error("Enter the full public wallet address starting with 0x.");
  const device = provider();
  let id: Uint8Array | undefined;
  const selected = {
    create: () => device.create(),
    async get(challenge: Uint8Array) {
      const result = await device.get(challenge, id);
      id = new Uint8Array(result.rawId);
      return result;
    },
  };
  const prompt = () =>
    PasskeyKeypair.signAndRecover(
      selected,
      crypto.getRandomValues(new Uint8Array(32)),
    );
  const first = await prompt();
  if (!id) throw Error("No passkey selected.");
  let cached: string | null = null;
  try {
    cached = localStorage.getItem(
      "treyl.public." + btoa(String.fromCharCode(...id)),
    );
  } catch {}
  const key =
    first.find((pk) => pk.toBase64() === cached) ??
    findCommonPublicKey(first, await prompt());
  const wallet = new PasskeyKeypair(key.toRawBytes(), device, id);
  if (expected && wallet.toSuiAddress() !== expected.toLowerCase())
    throw Error(
      "Different wallet. Choose the original passkey for this site. No wallet was opened.",
    );
  return remember(wallet);
}

// Check a known public address without consulting the cache or switching wallets.
export async function checkBackup(expected: string) {
  if (!/^0x[0-9a-f]{64}$/.test(expected))
    throw Error("Enter the full Sui address.");
  const device = provider();
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const assertion = await device.get(challenge);
  const keys = await PasskeyKeypair.signAndRecover(
    {
      create: () => device.create(),
      get: async () => assertion,
    },
    challenge,
  );
  const client = JSON.parse(
    new TextDecoder().decode(assertion.response.clientDataJSON),
  );
  const data = new Uint8Array(assertion.response.authenticatorData);
  const rp = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(location.hostname),
    ),
  );
  const flags = data[32];
  const encoded = btoa(String.fromCharCode(...challenge))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
  if (
    client.type !== "webauthn.get" ||
    client.origin !== location.origin ||
    client.crossOrigin ||
    client.challenge !== encoded ||
    data.length < 37 ||
    !rp.every((v, i) => data[i] === v) ||
    (flags & 5) !== 5 ||
    (flags & 24) === 16
  )
    throw Error("Could not verify the passkey response.");
  if (!keys.some((k) => k.toSuiAddress() === expected))
    throw Error(
      "Different wallet. Select the original Treyl passkey and try again.",
    );
  return flags & 16 ? "backed" : flags & 8 ? "eligible" : "device";
}

// A bank challenge is never a Sui transaction or a payment approval.
export async function bankProof(nonce: string, wallet: PasskeyKeypair) {
  if (!/^[a-f0-9]{64}$/.test(nonce)) throw Error("Invalid bank challenge.");
  const id = wallet.getCredentialId();
  if (!id) throw Error("Sign in with your wallet passkey again.");
  const assertion = await provider().get(new TextEncoder().encode(nonce), id);
  const encode = (value: ArrayBuffer) =>
    btoa(String.fromCharCode(...new Uint8Array(value)));
  return {
    client: encode(assertion.response.clientDataJSON),
    auth: encode(assertion.response.authenticatorData),
    signature: encode(assertion.response.signature),
  };
}
