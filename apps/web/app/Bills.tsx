"use client";
import { useState, useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";
import { ArrowLeft, RefreshCw, Copy, ChevronRight, Plus } from "lucide-react";
import {
  splitShares,
  requestPath,
  type Bill,
  type Operation,
  address,
  units,
  dollars,
  packageId,
  groupTx,
  readBill,
  confirmedBill,
  client,
} from "@treyl/chain";
import { Progress, ShareRequests } from "@treyl/ui";

type Props = {
  sender: string;
  connect: () => void;
  sign: (
    tx: Awaited<ReturnType<typeof groupTx>>,
    digest: string,
  ) => Promise<string>;
  changed: () => void;
};
const short = (s: string) => s.slice(0, 7) + "…" + s.slice(-5);
const dt = (n: string | number) =>
  new Date(Number(n)).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
const store = "treyl-pools:mainnet:" + packageId;
export function ids(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(store) || "[]");
    return Array.isArray(list)
      ? list.filter((x) => typeof x === "string" && address(x)).slice(0, 30)
      : [];
  } catch {
    return [];
  }
}
export function useBills(sender: string, refresh: number) {
  const [list, set] = useState<Bill[]>([]),
    [error, warn] = useState(false);
  useEffect(() => {
    let active = true;
    const load = () =>
      Promise.allSettled(ids().map(readBill)).then((results) => {
        if (active) {
          set(
            results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])),
          );
          warn(results.some((r) => r.status === "rejected"));
        }
      });
    load();
    const t = setInterval(load, 30000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [sender, refresh]);
  const mine = list.filter(
    (b) =>
      b.creator === sender ||
      b.recipient === sender ||
      b.shares.some((s) => s.payer === sender),
  );
  const locked = mine.reduce(
    (sum, b) =>
      sum +
      (b.receipt
        ? 0n
        : b.shares.reduce(
            (n, s) =>
              s.payer === sender && !s.refunded ? n + BigInt(s.amount) : n,
            0n,
          )),
    0n,
  );
  return { mine, locked, error };
}
export function Bills({
  sender,
  connect,
  sign,
  changed,
  list,
}: {
  list: Bill[];
} & Props) {
  const params = new URLSearchParams(location.search);
  const [id, select] = useState(params.get("bill") || ""),
    [title, name] = useState(params.get("title")?.slice(0, 60) || ""),
    [bill, set] = useState<Bill>(),
    [msg, tell] = useState(""),
    [busy, wait] = useState(""),
    [amount, input] = useState(""),
    [copied, copy] = useState(false),
    [recipient, to] = useState(""),
    [target, total] = useState(""),
    [people, count] = useState("3"),
    [expires, deadline] = useState("24"),
    [review, confirm] = useState<{
      tx: Awaited<ReturnType<typeof groupTx>>;
      digest: string;
      fee: string;
      op: Operation;
      sender: string;
    }>(),
    [now, time] = useState(Date.now()),
    [reload, refresh] = useState(0);
  useEffect(() => {
    const t = setInterval(() => time(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const draftKey = "treyl:mainnet:bill-draft:" + (sender || "guest");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    try {
      setSaved(!!localStorage.getItem(draftKey));
    } catch {
      setSaved(false);
    }
  }, [draftKey]);
  function remember(b: Bill) {
    set(b);
    try {
      localStorage.setItem(
        store,
        JSON.stringify([b.id, ...ids().filter((x) => x !== b.id)].slice(0, 30)),
      );
    } catch {}
  }
  useEffect(() => {
    if (!id) return;
    let active = true;
    const load = () =>
      readBill(id)
        .then((b) => {
          if (!active) return;
          remember(b);
          changed();
        })
        .catch(() => {
          if (active)
            tell(
              "Cannot verify this bill. Check its link and your connection.",
            );
        });
    load();
    const timer = setInterval(load, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id, reload]);
  useEffect(() => {
    confirm(undefined);
  }, [sender]);
  function view(id: string, title = "") {
    select(id);
    set(undefined);
    name(title);
    tell("");
    confirm(undefined);
    input("");
    copy(false);
    const u = new URL(location.origin);
    u.searchParams.set("wallet", "Together");
    if (id) {
      u.searchParams.set("network", "mainnet");
      u.searchParams.set("bill", id);
    }
    if (id && title) u.searchParams.set("title", title);
    window.history.replaceState(null, "", u);
  }
  async function run(fn: () => Promise<void>) {
    tell("");
    wait("Checking Sui…");
    try {
      await fn();
    } catch (e) {
      tell(
        e instanceof Error
          ? e.message.slice(0, 160)
          : "Check the network and retry.",
      );
    } finally {
      wait("");
    }
  }
  async function prepare(op: Operation) {
    if (!sender) {
      connect();
      return;
    }
    const tx = await groupTx(sender, op);
    await tx.build({ client });
    const fee = tx.getData().gasData.budget;
    if (!fee) throw Error("Unable to verify gas budget.");
    confirm({ tx, digest: await tx.getDigest(), fee: String(fee), op, sender });
  }
  async function submit() {
    if (!review || sender !== review.sender) return;
    wait("Approve with your passkey…");
    const digest = await sign(review.tx, review.digest);
    confirm(undefined);
    wait("Verifying on Sui…");
    const b = await confirmedBill(digest, sender, review.op);
    view(b.id, title);
    remember(b);
    changed();
  }
  let suggested = 0n;
  try {
    const n = BigInt(people);
    if (n >= 2n && n <= 256n) suggested = units(target) / n;
  } catch {}
  const direct = !address(packageId);
  const groups =
    direct && !id && suggested && address(recipient)
      ? splitShares(units(target), Number(people)).map(({ count, amount }) => ({
          count,
          value: dollars(amount),
          url: location.origin + requestPath(recipient, amount),
        }))
      : [];
  const expired = bill && now >= Number(bill.deadline);
  const settled = !!bill?.receipt;
  const left = bill ? BigInt(bill.target) - BigInt(bill.funds) : 0n;
  const op = review?.op;
  const link =
    location.origin +
    "/?network=mainnet&bill=" +
    id +
    (title ? "&title=" + encodeURIComponent(title) : "");
  return (
    <div className="billgrid">
      <section className="panel billbox">
        {review && op ? (
          <>
            <h3>
              Review{" "}
              {op.kind === "create"
                ? "new bill"
                : op.kind === "reclaim"
                  ? "refund"
                  : "contribution"}
            </h3>
            <strong>
              $
              {dollars(
                op.kind === "create"
                  ? op.target
                  : op.kind === "contribute"
                    ? op.amount
                    : BigInt(op.bill.shares[op.index].amount),
              )}{" "}
              USDC
            </strong>
            <p>
              {op.kind === "reclaim" ? "Refund to" : "Bill recipient"}
              <br />
              {op.kind === "create"
                ? op.recipient
                : op.kind === "reclaim"
                  ? sender
                  : op.bill.recipient}
            </p>
            <p>
              Deadline ·{" "}
              {dt(op.kind === "create" ? op.deadline : op.bill.deadline)}
            </p>
            <p>Real funds · Maximum fee {Number(review.fee) / 1e9} SUI</p>
            <button
              disabled={!!busy}
              className="pill"
              onClick={() => run(submit)}
            >
              Sign{" "}
              {op.kind === "create"
                ? "bill"
                : op.kind === "reclaim"
                  ? "refund"
                  : "contribution"}
            </button>
            <button disabled={!!busy} onClick={() => confirm(undefined)}>
              Back
            </button>
          </>
        ) : id ? (
          <>
            <div className="row">
              <button onClick={() => view("")}>
                <ArrowLeft size={18} /> All bills
              </button>
              <button
                aria-label="Refresh bill"
                onClick={() => {
                  tell("");
                  refresh((n) => n + 1);
                }}
              >
                <RefreshCw size={18} />
              </button>
            </div>
            {!bill ? (
              !msg && <p>Checking the bill…</p>
            ) : (
              <>
                <h3>{title || "Shared payment"}</h3>
                {title && (
                  <small>
                    Label supplied by link · Confirm the address separately
                  </small>
                )}
                <div className="meter">
                  <Progress
                    amounts={bill.shares
                      .filter((s) => !s.refunded)
                      .map((s) => BigInt(s.amount))}
                    total={BigInt(bill.target)}
                    paid={settled}
                  />
                  <div>
                    <b>
                      ${dollars(BigInt(settled ? bill.target : bill.funds))}
                    </b>
                    <small>
                      {settled
                        ? "Paid"
                        : expired
                          ? "Refundable"
                          : "of $" + dollars(BigInt(bill.target))}
                    </small>
                  </div>
                </div>
                <p>Recipient · {bill.recipient}</p>
                <p>
                  {expired ? "Deadline passed" : "Deadline"} ·{" "}
                  {dt(bill.deadline)}
                </p>
                {settled ? (
                  <a
                    className="success"
                    href={"https://suiscan.xyz/mainnet/tx/" + bill.digest}
                  >
                    View settlement receipt ↗
                  </a>
                ) : !expired ? (
                  <>
                    <label>
                      Contribution · USDC
                      <input
                        value={amount}
                        onChange={(e) => input(e.target.value)}
                        inputMode="decimal"
                        placeholder={dollars(
                          left < BigInt(bill.suggested)
                            ? left
                            : BigInt(bill.suggested),
                        ).replaceAll(",", "")}
                      />
                    </label>
                    <button
                      disabled={!!busy}
                      className="pill"
                      onClick={() =>
                        run(() =>
                          prepare({
                            kind: "contribute",
                            bill,
                            amount: amount
                              ? units(amount)
                              : left < BigInt(bill.suggested)
                                ? left
                                : BigInt(bill.suggested),
                          }),
                        )
                      }
                    >
                      {sender ? "Review contribution" : "Unlock to contribute"}
                    </button>
                    <button
                      onClick={() =>
                        run(async () => {
                          await navigator.clipboard.writeText(link);
                          copy(true);
                        })
                      }
                    >
                      <Copy size={18} />
                      {copied ? "Copied" : "Copy bill link"}
                    </button>
                    <div className="qr">
                      <QRCodeSVG value={link} size={156} />
                    </div>
                  </>
                ) : (
                  <p>Only contributors can reclaim their own payments.</p>
                )}
                {bill.shares.map((s, i) => (
                  <div key={i} className="line">
                    <span>
                      {short(s.payer)}
                      <small>{dt(s.at)}</small>
                    </span>
                    ${dollars(BigInt(s.amount))}
                    {s.refunded ? (
                      " · Refunded"
                    ) : !settled && expired && s.payer === sender ? (
                      <button
                        disabled={!!busy}
                        onClick={() =>
                          run(() =>
                            prepare({ kind: "reclaim", bill, index: i }),
                          )
                        }
                      >
                        Reclaim
                      </button>
                    ) : null}
                  </div>
                ))}
              </>
            )}
          </>
        ) : (
          <>
            <h3>Start a shared payment</h3>
            {saved && !address(packageId) && (
              <div className="row">
                <button
                  onClick={() => {
                    try {
                      const draft = JSON.parse(
                        localStorage.getItem(draftKey) || "null",
                      );
                      if (
                        ![
                          "title",
                          "recipient",
                          "target",
                          "people",
                          "expires",
                        ].every((key) => typeof draft[key] === "string")
                      )
                        throw Error();
                      name(draft.title);
                      to(draft.recipient);
                      total(draft.target);
                      count(draft.people);
                      deadline(draft.expires);
                      tell(
                        "Draft restored. Verify the recipient before sharing.",
                      );
                    } catch {
                      tell("Could not restore this draft.");
                    }
                  }}
                >
                  Restore draft
                </button>
                <button
                  onClick={() => {
                    try {
                      localStorage.removeItem(draftKey);
                      setSaved(false);
                      tell("Saved copy deleted.");
                    } catch {
                      tell("Could not delete this draft.");
                    }
                  }}
                >
                  Delete saved copy
                </button>
              </div>
            )}
            <label>
              Bill name
              <input
                placeholder="Friday dinner"
                maxLength={60}
                value={title}
                onChange={(e) => name(e.target.value)}
              />
            </label>
            <small>
              {direct
                ? "Optional. This name stays on your device."
                : "Anyone with the link can read this name."}
            </small>
            <label>
              Recipient address
              <input
                placeholder="0x…"
                value={recipient}
                onChange={(e) => to(e.target.value.trim().toLowerCase())}
              />
            </label>
            <div className="pair">
              <label>
                Total · USDC
                <input
                  inputMode="decimal"
                  placeholder="60.00"
                  value={target}
                  onChange={(e) => total(e.target.value)}
                />
              </label>
              <label>
                People
                <input
                  type="number"
                  min="2"
                  max="256"
                  value={people}
                  onChange={(e) => count(e.target.value)}
                />
              </label>
            </div>
            {!direct && (
              <label>
                Time to pay
                <select
                  value={expires}
                  onChange={(e) => deadline(e.target.value)}
                >
                  {[1, 6, 24, 48, 168].map((h) => (
                    <option key={h} value={h}>
                      {h} hours
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="row">
              Suggested share{" "}
              <b>{suggested ? "$" + dollars(suggested) : "—"}</b>
            </div>
            <button
              className="pill"
              disabled={!!busy}
              onClick={() =>
                run(async () => {
                  if (
                    (!direct && !title.trim()) ||
                    !address(recipient) ||
                    !suggested
                  )
                    throw Error(
                      direct
                        ? "Enter a full recipient address, amount and 2–256 people."
                        : "Enter a name, full recipient address, amount and 2–256 people.",
                    );
                  if (!address(packageId)) {
                    localStorage.setItem(
                      draftKey,
                      JSON.stringify({
                        title,
                        recipient,
                        target,
                        people,
                        expires,
                      }),
                    );
                    setSaved(true);
                    tell("Draft saved on this device.");
                    return;
                  }
                  await prepare({
                    kind: "create",
                    recipient,
                    target: units(target),
                    suggested,
                    deadline: Date.now() + Number(expires) * 3600000,
                  });
                })
              }
            >
              {!address(packageId)
                ? "Save draft"
                : sender
                  ? "Review bill"
                  : "Unlock wallet"}
            </button>
            {!address(packageId) && (
              <small>
                Enter a full recipient address, total and group size for payment
                links. Saving only stores a draft.
              </small>
            )}
          </>
        )}
        {msg && <p role="alert">{msg}</p>}
        <span role="status">{busy}</span>
      </section>
      <div>
        {groups.length > 0 && (
          <ShareRequests
            key={recipient + target + people}
            groups={groups}
            recipient={recipient}
          />
        )}
        {direct ? (
          !groups.length && (
            <section className="panel billbox">
              <h3>How it works</h3>
              <p>
                Split the total equally and share the payment link with each
                person. If the split leaves a remainder, a second link includes
                one extra micro-USDC per person until the total matches.
              </p>
              <p>
                Payments settle individually. Ask each payer for their
                transaction ID and check it in Activity.
              </p>
            </section>
          )
        ) : (
          <>
            {" "}
            <section className="panel billbox">
              <div className="row">
                <h3>Your bills</h3>
                {id && (
                  <button onClick={() => view("")}>
                    <Plus /> New
                  </button>
                )}
              </div>
              {!list.length && (
                <p>
                  Bills you create or contribute to on this device will appear
                  here.
                </p>
              )}
              {list.map((b) => (
                <button className="line" key={b.id} onClick={() => view(b.id)}>
                  <span>
                    {short(b.recipient)}
                    <small>
                      {b.receipt
                        ? "Paid"
                        : Number(b.deadline) <= now
                          ? "Expired"
                          : "Collecting"}
                    </small>
                  </span>
                  ${dollars(BigInt(b.target))}
                  <ChevronRight size={18} />
                </button>
              ))}
            </section>
            <section className="panel billbox">
              <h3>How it works</h3>
              <p>
                Share one link. Each person chooses how much to pay. The final
                share sends the full amount directly to the recipient.
              </p>
              <p>
                If time runs out, everyone can reclaim their own share. The
                organizer can’t withdraw the pool.
              </p>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
