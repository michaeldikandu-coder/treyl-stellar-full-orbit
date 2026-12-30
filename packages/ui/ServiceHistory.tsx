"use client";
import { useEffect, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight } from "lucide-react";
import type { Receipt } from "@treyl/sdk";

export type ServiceRow = {
  ID: string;
  Kind: "orders" | "payouts" | "swap" | "request";
  Timestamp: string;
  State: string;
  Asset: string;
  Value: string;
  Hash: string;
  delivery?: string;
  output?: string;
};
const key = (owner: string) => "treyl.history.v1." + owner;
function read(owner: string): ServiceRow[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key(owner)) || "[]");
    return Array.isArray(rows)
      ? rows.filter(
          (r) =>
            r &&
            typeof r.ID === "string" &&
            typeof r.Value === "string" &&
            typeof r.State === "string" &&
            Number.isFinite(Date.parse(r.Timestamp)),
        )
      : [];
  } catch {
    return [];
  }
}
function save(owner: string, rows: ServiceRow[]) {
  try {
    localStorage.setItem(key(owner), JSON.stringify(rows));
  } catch {}
}
export function rememberSwap(owner: string, row: ServiceRow) {
  const rows = read(owner);
  const prev = rows.find((r) => r.ID === row.ID);
  save(owner, [
    { ...row, Timestamp: prev?.Timestamp ?? row.Timestamp },
    ...rows.filter((r) => r.ID !== row.ID),
  ]);
  window.dispatchEvent(new Event("treyl-history"));
}
export function useServiceHistory(
  owner: string,
  session: { token: string; expires: number },
  sheet: string,
  refresh: number,
  tab: string,
  stellar?: string,
) {
  const [data, set] = useState<{ owner: string; rows: ServiceRow[] }>();
  useEffect(() => {
    if (!owner) return;
    const local = () => set({ owner, rows: read(owner) });
    local();
    window.addEventListener("treyl-history", local);
    const controller = new AbortController();
    function merge(incoming: ServiceRow[]) {
      if (controller.signal.aborted || !incoming.length) return;
      const ids = new Set(incoming.map((r) => r.ID));
      const rows = [...incoming, ...read(owner).filter((r) => !ids.has(r.ID))];
      save(owner, rows);
      set({ owner, rows });
    }
    // Saved drafts are lookup hints only. Require the server's recipient and webhook state.
    async function requests() {
      if (!stellar || sheet) return;
      let drafts: { ID: string; To: string }[];
      try {
        drafts = JSON.parse(localStorage.getItem("treyl.live.v1") || "[]");
      } catch {
        return;
      }
      if (!Array.isArray(drafts)) return;
      for (const d of drafts) {
        if (controller.signal.aborted) return;
        if (d?.To !== stellar || !/^([a-f0-9]{64})$/.test(d.ID)) continue;
        try {
          const res = await fetch("/api/v1/klyro/bills/" + d.ID, {
            signal: controller.signal,
            cache: "no-store",
          });
          if (!res.ok) continue;
          const bill: {
            To: string;
            Shares: {
              Amount: string;
              Tx: string;
              Status: string;
              Opened: string;
            }[];
          } = await res.json();
          if (bill.To !== stellar) continue;
          merge(
            bill.Shares.flatMap((r, i) =>
              r.Tx &&
              Number.isFinite(Date.parse(r.Opened)) &&
              ["paid", "refund recorded"].includes(r.Status)
                ? [
                    {
                      ID: "request:" + d.ID + ":" + i,
                      Hash: r.Tx,
                      Timestamp: r.Opened,
                      Kind: "request" as const,
                      Asset: "USDC",
                      Value: r.Amount,
                      State:
                        r.Status === "paid" ? "Received" : "Refund recorded",
                    },
                  ]
                : [],
            ),
          );
        } catch {}
      }
    }
    void requests();
    let running = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    async function sync() {
      if (
        running ||
        controller.signal.aborted ||
        sheet ||
        !session.token ||
        session.expires <= Date.now()
      )
        return;
      running = true;
      try {
        const res = await fetch("/api/v1/bank/activity", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Treyl-Bank": session.token,
          },
          body: "{}",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) return;
        const incoming: ServiceRow[] = await res.json();
        if (controller.signal.aborted || !Array.isArray(incoming)) return;
        merge(incoming);
      } catch {
      } finally {
        running = false;
        clearTimeout(retry);
        if (
          !controller.signal.aborted &&
          read(owner).some(
            (r) =>
              (r.Kind === "orders" || r.Kind === "payouts") &&
              r.State === "Pending",
          )
        )
          retry = setTimeout(sync, 30000);
      }
    }
    void sync();
    window.addEventListener("focus", sync);
    return () => {
      controller.abort();
      clearTimeout(retry);
      window.removeEventListener("focus", sync);
      window.removeEventListener("treyl-history", local);
    };
  }, [owner, session, sheet, refresh, tab, stellar]);
  return data?.owner === owner ? data.rows : [];
}
export function timeline(rows: Receipt[], services: ServiceRow[]) {
  const hashes = new Set(
    services.flatMap((r) => [r.Hash, r.delivery]).filter(Boolean),
  );
  return [...rows.filter((r) => !hashes.has(r.Digest)), ...services].sort(
    (a, b) => Date.parse(b.Timestamp) - Date.parse(a.Timestamp),
  );
}
export function directionOf(row: Receipt | ServiceRow, owner: string) {
  return (
    "Kind" in row
      ? row.Kind === "orders" || row.Kind === "request"
      : row.Sender !== owner
  )
    ? "Received"
    : "Sent";
}
export function ServiceLine({
  row,
  hidden,
}: {
  row: ServiceRow;
  hidden: boolean;
}) {
  const swap = row.Kind === "swap",
    request = row.Kind === "request",
    add = row.Kind === "orders" || request;
  const Icon = swap ? ArrowLeftRight : add ? ArrowDownLeft : ArrowUpRight;
  const [whole, frac] = row.Value.split(".");
  const value =
    swap || request
      ? row.Value + " " + row.Asset
      : whole
        ? "₦" +
          whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
          (frac ? "." + frac : "")
        : "";
  return (
    <div className="line serviceLine">
      <Icon size={19} />
      <span>
        {swap ? "Swap" : request ? "Request" : add ? "Add money" : "Cash out"}
        <small>
          {new Date(row.Timestamp).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
          })}{" "}
          · {row.State}
        </small>
      </span>
      <b>
        {hidden ? "••••" : value}
        {!hidden && row.output && (
          <small>
            {row.Kind === "payouts" ? "" : "→ "}
            {row.output}
          </small>
        )}
      </b>
    </div>
  );
}
