export type Receipt = {
  Asset: "SUI" | "USDC";
  Sender: string;
  Recipient: string;
  Digest: string;
  Amount: string;
  Timestamp: string;
};
export async function receipt(digest: string): Promise<Receipt> {
  const r = await fetch(
    "/api/v1/receipts/" + encodeURIComponent(digest) + "?includeSui=true",
    {
      cache: "no-store",
    },
  );
  if (!r.ok)
    throw Error(
      r.status === 404
        ? "No confirmed direct SUI or USDC transfer found yet."
        : "Check the digest or try again later.",
    );
  return r.json();
}

export type HistoryPage = {
  rows: Receipt[];
  before: string | null;
  oldest: string | null;
};
export async function historyPage(
  address: string,
  before?: string,
  signal?: AbortSignal,
): Promise<HistoryPage> {
  const query = new URLSearchParams({ includeSui: "true" });
  if (before) query.set("before", before);
  const r = await fetch(
    "/api/v1/activity/" + encodeURIComponent(address) + "?" + query,
    {
      signal,
      cache: "no-store",
    },
  );
  if (!r.ok) throw Error("Activity unavailable");
  const next = r.headers.get("X-Activity-Before");
  if (next && next === before) throw Error("History cursor repeated");
  return {
    rows: await r.json(),
    before: next,
    oldest: r.headers.get("X-Activity-Oldest"),
  };
}
export async function recent(address: string) {
  return (await historyPage(address)).rows;
}

// Pass the merchant's stored order values, never the payer's amount or destination.
export async function verifyCardPayment(
  apiOrigin: string,
  receiptId: string,
  expected: {
    packageId: string;
    merchant: string;
    invoice: string;
    microUSDC: bigint;
  },
) {
  if (!/^0x[a-f0-9]{64}$/.test(receiptId) || expected.microUSDC <= 0n)
    throw Error("Invalid payment reference.");
  const endpoint = new URL("/api/v1/cards/receipts/" + receiptId, apiOrigin);
  if (
    endpoint.protocol !== "https:" &&
    !(
      endpoint.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(endpoint.hostname)
    )
  )
    throw Error("Use a trusted HTTPS endpoint.");
  const response = await fetch(endpoint, {
    cache: "no-store",
    redirect: "error",
  });
  if (!response.ok) throw Error("Receipt unavailable or unconfirmed.");
  const { receipt, digest, chain, asset, package: pkg } = await response.json();
  if (
    chain !== "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S" ||
    asset !==
      "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC" ||
    pkg !== expected.packageId ||
    !receipt ||
    receipt.ID !== receiptId ||
    receipt.Merchant !== expected.merchant ||
    receipt.Invoice !== expected.invoice ||
    receipt.Amount !== expected.microUSDC.toString() ||
    typeof digest !== "string" ||
    !digest
  )
    throw Error("Receipt does not match this order.");
  return { digest, invoice: expected.invoice, receiptId };
}
