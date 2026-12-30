import type { Receipt } from "@treyl/sdk";

export type Period = { start: string; end: string };
export function dayKey(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function shiftDay(key: string, amount: number) {
  const day = new Date(key + "T12:00:00");
  day.setDate(day.getDate() + amount);
  return dayKey(day);
}
export function activitySummary(
  rows: Receipt[],
  owner: string,
  range: Period,
  asset: "All" | Receipt["Asset"],
) {
  const totals = {
    Sent: { USDC: 0n, SUI: 0n },
    Received: { USDC: 0n, SUI: 0n },
  };
  const seen = new Set<string>();
  const days = new Set<string>();
  const matches: Receipt[] = [];
  for (const r of rows) {
    if (
      seen.has(r.Digest) ||
      (r.Sender !== owner && r.Recipient !== owner) ||
      (asset !== "All" && r.Asset !== asset) ||
      !Number.isFinite(Date.parse(r.Timestamp))
    )
      continue;
    seen.add(r.Digest);
    const key = dayKey(new Date(r.Timestamp));
    days.add(key);
    if (key < range.start || key > range.end) continue;
    totals[r.Sender === owner ? "Sent" : "Received"][r.Asset] += BigInt(
      r.Amount,
    );
    matches.push(r);
  }
  return {
    totals,
    days,
    matches: matches.sort(
      (a, b) => Date.parse(b.Timestamp) - Date.parse(a.Timestamp),
    ),
  };
}
