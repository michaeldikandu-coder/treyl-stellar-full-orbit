"use client";
import { NetworkPay } from "./NetworkPay";
import { useState, useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";
import { ArrowUpRight, ChevronRight, Copy, QrCode } from "lucide-react";

type Draft = { ID: string; To: string; People: number; Cents: number };
type Share = {
  Amount: string;
  URL: string;
  Status: string;
  Tx: string;
  Fee: string;
};
type Bill = { To: string; Shares: Share[] };
const endpoint = "/api/v1/klyro/bills";
const store = "treyl.live.v1";
const short = (s: string) => s.slice(0, 6) + "…" + s.slice(-6);
function load(): Draft[] {
  try {
    return JSON.parse(localStorage.getItem(store) || "[]");
  } catch {
    return [];
  }
}
function usd(n: number) {
  return "$" + Math.floor(n / 100) + "." + String(n % 100).padStart(2, "0");
}
export function Live({ group = false }: { group?: boolean }) {
  const [history, setHistory] = useState<Draft[]>([]),
    [selected, set] = useState<Draft>(),
    [bill, show] = useState<Bill>(),
    [review, confirm] = useState<Draft>(),
    [people, count] = useState(group ? 3 : 1),
    [amount, total] = useState(""),
    [to, address] = useState(""),
    [msg, tell] = useState(""),
    [busy, wait] = useState(false),
    [qr, expand] = useState(-1),
    [retry, refresh] = useState(0);
  const [enabled, enable] = useState(false);
  useEffect(() => {
    setHistory(load());
    fetch("/api/v1/klyro/status", { cache: "no-store" })
      .then((r) => r.json())
      .then((x) => enable(x.enabled === true && x.origin === location.origin))
      .catch(() => enable(false));
  }, []);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    async function read() {
      try {
        const res = await fetch(endpoint + "/" + selected!.ID, {
          cache: "no-store",
        });
        if (!res.ok) throw Error();
        const data: Bill = await res.json();
        if (active) {
          show(data);
          tell("");
        }
      } catch {
        if (active)
          tell(
            "Unable to verify this request. Check your connection and retry.",
          );
      }
    }
    read();
    const timer = setInterval(read, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [selected, retry]);
  function prepare() {
    const [whole, frac = ""] = amount.split(".");
    const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
    if (!/^G[A-Z2-7]{55}$/.test(to))
      return tell("Use the recipient’s 56-character Stellar G address.");
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(amount) || cents < people)
      return tell(
        "Enter at least one cent per payer with up to two decimal places.",
      );
    const ID = Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
      x.toString(16).padStart(2, "0"),
    ).join("");
    tell("");
    confirm({ To: to, People: people, Cents: cents, ID });
  }
  async function submit(d: Draft) {
    wait(true);
    tell("");
    try {
      const next = [d, ...load().filter((x) => x.ID !== d.ID)];
      localStorage.setItem(store, JSON.stringify(next));
      setHistory(next);
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(d),
      });
      if (!res.ok) {
        tell(
          res.status === 503
            ? "Live checkout unavailable. Check the server configuration before retrying."
            : "Could not finish. Retry this same request to avoid duplicates.",
        );
        return;
      }
      confirm(undefined);
      set(d);
      refresh((x) => x + 1);
    } catch {
      tell("Unable to finish. Retry this same request.");
    } finally {
      wait(false);
    }
  }
  return (
    <section className="live panel">
      <div className="row">
        <h3>{group ? "Pay Together" : "Payments"}</h3>
      </div>
      <p>
        Real USDC goes straight to the recipient. Each sender pays a 0.5% fee.
        Each share settles immediately, even if others never pay.
      </p>
      {!enabled && (
        <small>Preview only · Live checkout is disabled on this server.</small>
      )}
      {!group && !selected && !review && <NetworkPay />}
      {selected ? (
        <>
          <button
            disabled={busy}
            onClick={() => {
              set(undefined);
              show(undefined);
              tell("");
              expand(-1);
            }}
          >
            ← All requests
          </button>
          <b>
            {usd(selected.Cents)} ·{" "}
            {bill?.Shares.filter((x) => x.Status === "paid").length ?? 0} of{" "}
            {selected.People} paid
          </b>
          <small className="wrap">{selected.To}</small>
          {bill?.Shares.map((s, i) => (
            <div key={i} className="share">
              <div className="row">
                <b>
                  #{i + 1} · ${s.Amount}
                </b>
                <span>{s.Status}</span>
              </div>
              {s.Status === "open" && (
                <>
                  <div className="row">
                    <a href={s.URL} target="_blank" rel="noopener noreferrer">
                      Continue to checkout ↗
                    </a>
                    <button
                      aria-label="Copy payment link"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(s.URL);
                          tell("Link copied");
                        } catch {
                          tell("Copy the checkout link manually.");
                        }
                      }}
                    >
                      <Copy size={18} />
                    </button>
                    <button
                      aria-label="Show QR"
                      onClick={() => expand(qr === i ? -1 : i)}
                    >
                      <QrCode />
                    </button>
                  </div>
                  {qr === i && (
                    <QRCodeSVG value={s.URL} size={170} marginSize={4} />
                  )}
                </>
              )}
              {s.Tx && (
                <small className="wrap">
                  Fee ${s.Fee} · Stellar transaction {s.Tx}
                </small>
              )}
            </div>
          ))}
          {(!bill || bill.Shares.some((s) => s.Status === "creating")) && (
            <button
              disabled={busy || !enabled}
              onClick={() => submit(selected)}
            >
              Retry same request
            </button>
          )}
        </>
      ) : review ? (
        <>
          <b>Recipient receives {usd(review.Cents)} USDC</b>
          <p className="wrap">{review.To}</p>
          {Array.from({ length: review.People }, (_, i) => (
            <small key={i}>
              Payer {i + 1} ·{" "}
              {usd(
                Math.floor(review.Cents / review.People) +
                  (i < review.Cents % review.People ? 1 : 0),
              )}{" "}
              plus fee
            </small>
          ))}
          <p>
            Verify the address independently. Links expire after 24 hours.
            Creating links does not transfer money.
          </p>
          <button
            className="pill"
            disabled={busy || !enabled}
            onClick={() => submit(review)}
          >
            Create live {people === 1 ? "request" : "requests"}
          </button>
          <button
            disabled={busy}
            onClick={() => {
              confirm(undefined);
              tell("");
            }}
          >
            Edit
          </button>
        </>
      ) : (
        <>
          <label>
            Recipient’s Stellar address
            <input
              value={to}
              placeholder="G…"
              onChange={(e) => address(e.target.value.trim())}
            />
          </label>
          <div className="pair">
            <label>
              Total USDC
              <input
                inputMode="decimal"
                value={amount}
                placeholder="0.00"
                onChange={(e) => total(e.target.value)}
              />
            </label>
            <label>
              Payers
              <select
                value={people}
                onChange={(e) => count(Number(e.target.value))}
              >
                {Array.from({ length: 10 }, (_, i) => (
                  <option key={i}>{i + 1}</option>
                ))}
              </select>
            </label>
          </div>
          <button className="pill" onClick={prepare}>
            Review {people === 1 ? "payment" : "split"}{" "}
            <ArrowUpRight size={18} />
          </button>
          <small>
            Pay yourself or share each link with one payer. Request history
            stays on this device.
          </small>
          {history.map((d) => (
            <button
              key={d.ID}
              className="line"
              onClick={() => {
                tell("");
                set(d);
              }}
            >
              {short(d.To)} · {usd(d.Cents)}
              <ChevronRight />
            </button>
          ))}
        </>
      )}
      <span role="status">{busy ? "Creating requests…" : msg}</span>
    </section>
  );
}
