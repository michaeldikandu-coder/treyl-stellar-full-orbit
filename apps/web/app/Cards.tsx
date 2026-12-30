"use client";
import { useState, useEffect, useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Copy,
  ReceiptText,
  ChevronRight,
  Store,
  Wallet,
  ArrowLeft,
  Fingerprint,
  ScanLine,
  Snowflake,
  Plus,
  ShieldCheck,
} from "lucide-react";
import { address, dollars, units } from "@treyl/chain";
import {
  cards,
  checkout,
  deployment,
  checkChain,
  buildCard,
  estimatePublish,
  submitCard,
  mainnet,
  mainUSDC,
  artifactId,
  type Command,
  type Card,
  type Invoice,
  type CardReview,
} from "@treyl/chain/cards";
import type { PasskeyKeypair } from "@mysten/sui/keypairs/passkey";
const key = "treyl.card.mainnet.publish";
const short = (v: string) => v.slice(0, 8) + "…" + v.slice(-6);
const money = (v: string | bigint) => "$" + dollars(BigInt(v));
const sui = (v: string) =>
  (Number(v) / 1e9).toLocaleString("en-US", { maximumFractionDigits: 9 }) +
  " SUI";
const label = {
  publish: "Publish Treyl Card",
  create: "Create card",
  fund: "Fund card",
  withdraw: "Withdraw to wallet",
  configure: "Save controls",
  set_frozen: "Change freeze status",
  invoice: "Create checkout",
  cancel: "Cancel checkout",
  pay: "Pay merchant",
};
function remember(pkg: string, owner: string, id: string) {
  const name = "treyl.invoices." + pkg + "." + owner;
  const list = historyOf(pkg, owner);
  localStorage.setItem(
    name,
    JSON.stringify([id, ...list.filter((i) => i !== id)].slice(0, 50)),
  );
}
function historyOf(pkg: string, owner: string): string[] {
  try {
    return JSON.parse(
      localStorage.getItem("treyl.invoices." + pkg + "." + owner) || "[]",
    ).filter(address);
  } catch {
    return [];
  }
}
export function Cards({
  signer,
  open,
}: {
  signer?: PasskeyKeypair;
  open: (s: string) => void;
}) {
  const params = new URLSearchParams(location.search);
  const deploy = params.get("deploy") === "card";
  const sender = signer?.toSuiAddress() || "";
  const [published, pin] = useState(
    () =>
      process.env.NEXT_PUBLIC_CARD_PUBLISH_DIGEST ||
      localStorage.getItem(key) ||
      localStorage.getItem(key + ".pending") ||
      params.get("publication") ||
      "",
  );
  const [pkg, bind] = useState(""),
    [list, setList] = useState<Card[]>([]),
    [selected, select] = useState(""),
    [invoiceId, view] = useState(params.get("checkout") || ""),
    [bill, show] = useState<Invoice>(),
    [balances, update] = useState<{ gas: string; coin: string }>(),
    [busy, wait] = useState(""),
    [msg, tell] = useState(""),
    [error, fail] = useState(""),
    [quote, review] = useState<CardReview>(),
    [digest, track] = useState(""),
    [amount, edit] = useState(""),
    [mode, switchTo] = useState(""),
    [single, once] = useState(false),
    [per, limit] = useState("25"),
    [daily, day] = useState("50"),
    [weekly, week] = useState("200"),
    [allowed, allow] = useState(""),
    [reload, refresh] = useState(0),
    [hours, expire] = useState("24");
  const c = list.find((x) => x.id === selected) || list[0];
  const link =
    location.origin +
    "/?wallet=Cards&publication=" +
    published +
    "&checkout=" +
    invoiceId;
  const [now, time] = useState(Date.now());
  useEffect(() => {
    let current = true;
    if (!published) return;
    deployment(published)
      .then((id) => {
        if (current) {
          if (localStorage.getItem(key + ".pending") === published) {
            localStorage.setItem(key, published);
            localStorage.removeItem(key + ".pending");
          }
          bind(id);
          fail("");
        }
      })
      .catch(() => {
        if (current)
          fail("Could not verify Treyl Card. Check your connection and retry.");
      });
    return () => {
      current = false;
    };
  }, [published, reload]);
  useEffect(() => {
    if (!sender) return;
    let active = true;
    update(undefined);
    checkChain()
      .then(async () => {
        const [gas, coin] = await Promise.all([
          mainnet.core.getBalance({ owner: sender }),
          mainnet.core.getBalance({ owner: sender, coinType: mainUSDC }),
        ]);
        if (active)
          update({ gas: gas.balance.balance, coin: coin.balance.balance });
      })
      .catch(() => {
        if (active)
          fail("Cannot verify balances. Check your connection and retry.");
      });
    return () => {
      active = false;
    };
  }, [sender, reload]);
  useEffect(() => {
    if (!sender || !pkg) return;
    let active = true;
    cards(sender, pkg)
      .then((rows) => {
        if (active) setList(rows);
      })
      .catch(() => {
        if (active) fail("Unable to load cards.");
      });
    return () => {
      active = false;
    };
  }, [sender, pkg, reload]);
  useEffect(() => {
    if (!pkg || !invoiceId) return;
    if (!address(invoiceId)) {
      fail("Invalid checkout ID.");
      return;
    }
    let active = true;
    const read = () =>
      checkout(pkg, invoiceId)
        .then((i) => {
          if (active) {
            show(i);
            time(Date.now());
          }
        })
        .catch(() => {
          if (active) {
            show(undefined);
            fail("Unable to verify this checkout.");
          }
        });
    read();
    const t = setInterval(read, 10000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [pkg, invoiceId, reload]);
  useEffect(() => {
    if (mode || quote || invoiceId) {
      document
        .querySelector<HTMLElement>(".cardArea .cardReview, .cardGrid > .panel")
        ?.focus({ preventScroll: true });
      if (matchMedia("(max-width: 850px)").matches) window.scrollTo(0, 0);
    }
  }, [mode, quote, invoiceId]);
  const trigger = useRef<HTMLElement | null>(null);
  function panel(s: string) {
    if (s && !mode && document.activeElement instanceof HTMLElement)
      trigger.current = document.activeElement;
    if (!s && trigger.current) {
      const button = trigger.current;
      trigger.current = null;
      requestAnimationFrame(() => button.focus());
    }
    switchTo(s);
    edit("");
    tell("");
    review(undefined);
    if (s === "configure" && c) {
      limit(dollars(BigInt(c.per)).replaceAll(",", ""));
      day(dollars(BigInt(c.daily)).replaceAll(",", ""));
      week(dollars(BigInt(c.weekly)).replaceAll(",", ""));
      allow(c.merchants.join("\n"));
    }
    if (s === "create") {
      limit("25");
      day("50");
      week("200");
      allow("");
      once(false);
    }
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    wait("Checking…");
    tell("");
    try {
      await fn();
    } catch (e) {
      const reason = e instanceof Error ? e.message : "";
      tell(
        /insufficient SUI|gas selection|no gas/i.test(reason)
          ? "Not enough SUI for gas. Copy your wallet address and check its balance before retrying."
          : reason.slice(0, 190) || "Please retry.",
      );
    } finally {
      wait("");
    }
  }
  function prepare(get: () => Command) {
    if (!sender) return open("Unlock wallet");
    run(async () => {
      const op = get();
      if (op.kind === "create" && !hasGas)
        throw Error("Check your SUI balance before creating a card.");
      if (op.kind === "pay" && bill && c) {
        const n = BigInt(bill.amount);
        if (c.merchants.length && !c.merchants.includes(bill.merchant))
          throw Error("This merchant is not on your allowed list.");
        if (
          n > BigInt(c.per) ||
          daySpent + n > BigInt(c.daily) ||
          weekSpent + n > BigInt(c.weekly)
        )
          throw Error("This payment exceeds your card limits.");
      }
      if (op.kind === "pay" && !bill)
        throw Error("Please reopen the checkout.");
      if (op.kind === "publish" && balances?.gas === "0") {
        const fee = await estimatePublish(sender);
        tell(
          "Estimated publishing cost · " +
            sui(fee.toString()) +
            ". Your balance is zero. Allow extra SUI for gas changes, then refresh to review the maximum fee.",
        );
        return;
      }
      if (balances?.gas === "0")
        throw Error(
          "Not enough SUI for gas. Copy your wallet address and check its balance before retrying.",
        );
      if (
        op.kind === "publish" &&
        (localStorage.getItem(key) || localStorage.getItem(key + ".pending"))
      )
        throw Error(
          "A publish digest already exists. Check its status before retrying.",
        );
      if (
        op.kind === "pay" &&
        (!bill ||
          bill.id !== op.invoice ||
          bill.merchant === sender ||
          bill.receipt ||
          bill.cancelled ||
          Date.now() >= Number(bill.expires))
      )
        throw Error("Check the merchant and invoice status.");
      const q = await buildCard(sender, pkg, op);
      review(q);
    });
  }
  function approve() {
    if (!signer || !quote) return;
    const q = quote,
      op = q.op;
    run(async () => {
      wait("Approve with your passkey…");
      const t = await submitCard(q, signer, (d) => {
        track(d);
        review(undefined);
        wait("Checking transaction…");
        if (op.kind === "publish") localStorage.setItem(key + ".pending", d);
      });
      if (op.kind === "publish") {
        await deployment(t.digest);
        localStorage.setItem(key, t.digest);
        localStorage.removeItem(key + ".pending");
        pin(t.digest);
      }
      if (op.kind === "invoice") {
        const id = Object.keys(t.objectTypes).find(
          (k) => t.objectTypes[k] === pkg + "::card::Invoice",
        );
        if (!id) throw Error("Check the invoice transaction.");
        remember(pkg, sender, id);
        view(id);
      }
      if (op.kind === "pay") {
        const i = await checkout(pkg, op.invoice);
        if (
          i.digest !== q.digest ||
          i.proof?.payer !== sender ||
          i.proof.card !== op.card
        )
          throw Error("Check the receipt before trying again.");
        remember(pkg, sender, i.id);
        show(i);
      }
      if (op.kind === "create")
        select(
          Object.keys(t.objectTypes).find((k) =>
            t.objectTypes[k].startsWith(pkg + "::card::Card<"),
          ) || "",
        );
      panel("");
      refresh((n) => n + 1);
      tell(label[op.kind] + " confirmed.");
    });
  }
  function limits() {
    const merchants = allowed.trim()
      ? allowed
          .trim()
          .toLowerCase()
          .split(/[\s,]+/)
      : [];
    if (!merchants.every(address))
      throw Error("Enter full Sui merchant addresses.");
    return {
      per: units(per),
      daily: units(daily),
      weekly: units(weekly),
      merchants,
    };
  }
  const today = Math.floor(now / 86400000);
  const daySpent = c && Number(c.day) === today ? BigInt(c.spentDay) : 0n;
  const weekSpent =
    c && Number(c.week) === Math.floor((today + 3) / 7)
      ? BigInt(c.spentWeek)
      : 0n;
  const ready = !!pkg && !!sender;
  const hasGas = !!balances && BigInt(balances.gas) > 0n;
  const closed =
    bill && (bill.cancelled || bill.receipt || now >= Number(bill.expires));
  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      tell("Copied.");
    } catch {
      tell("Select and copy the text instead.");
    }
  };
  const op = quote?.op;
  const preview = !c;
  const history = historyOf(pkg, sender);
  return (
    <div className="cardArea">
      <div className="row">
        <h2>{invoiceId ? "Treyl Checkout" : "Cards"}</h2>
      </div>
      {quote && op ? (
        <section tabIndex={-1} className="panel cardReview">
          <h3>{label[op.kind]}</h3>
          <small>Real funds</small>
          {op.kind === "publish" && (
            <>
              <p>
                Publish only the Treyl Card module. Your account receives the
                upgrade capability. Publishing costs SUI and cannot be undone.
              </p>
              <small>Build digest · {artifactId}</small>
            </>
          )}
          {"card" in op && <span>Card · {op.card}</span>}
          {"amount" in op && <h2>{money(op.amount)}</h2>}
          {"limits" in op && (
            <>
              <p>
                {money(op.limits.per)} per payment · {money(op.limits.daily)}{" "}
                daily · {money(op.limits.weekly)} weekly
              </p>
              <p>Merchants · {op.limits.merchants.join(", ") || "Any"}</p>
            </>
          )}
          {op.kind === "create" && (
            <p>{op.single ? "Single use" : "Reusable"}</p>
          )}
          {op.kind === "set_frozen" && (
            <b>{op.freeze ? "Freeze" : "Unfreeze"}</b>
          )}
          {op.kind === "invoice" && (
            <p>Expires {new Date(op.expires).toLocaleString()}</p>
          )}
          {"invoice" in op && (
            <>
              <b>Invoice · {op.invoice}</b>
              {bill && (
                <>
                  <h2>{money(bill.amount)}</h2>
                  <span>Merchant · {bill.merchant}</span>
                </>
              )}
            </>
          )}
          <span>Signing address · {sender}</span>
          <b>Maximum gas · {sui(String(quote.budget))}</b>
          <button
            disabled={
              !!busy ||
              !!("invoice" in op && (!bill || bill.id !== op.invoice || closed))
            }
            className="pill"
            onClick={approve}
          >
            <Fingerprint />
            Approve with passkey
          </button>
          <button disabled={!!busy} onClick={() => review(undefined)}>
            Back
          </button>
        </section>
      ) : (
        <div className={"cardGrid" + (mode || invoiceId ? " focused" : "")}>
          <div className="cardColumn">
            <section
              className={"plastic" + (c?.frozen || c?.used ? " paused" : "")}
            >
              <div className="row">
                <svg
                  className="cardPrint"
                  viewBox="0 0 540 320"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  {Array.from({ length: 44 }, (_, i) => (
                    <path
                      key={i}
                      d={`M${225 + i * 6} 340 C${260 + i * 8} ${90 + i * 4}, ${530 - i * 5} ${370 - i * 9}, ${585 - i * 6} -20`}
                    />
                  ))}
                </svg>
                <b>treyl.</b>
                <span>
                  {preview
                    ? "Preview"
                    : c.used
                      ? "Used"
                      : c.frozen
                        ? "Frozen"
                        : "Active"}
                </span>
              </div>
              <div>
                <strong>{c ? money(c.funds) : "Treyl Card"}</strong>
                <small>{preview ? "USDC" : "Available · USDC"}</small>
              </div>
              <div className="row">
                <span>
                  {c
                    ? "•••• " + c.id.slice(-4).toUpperCase()
                    : "••••  ••••  ••••  ••••"}
                </span>
                {c && <span>{c.single ? "Single use" : "Reusable"}</span>}
              </div>
            </section>
            {!sender && (
              <button className="pill" onClick={() => open("Unlock wallet")}>
                <Fingerprint />
                Unlock wallet
              </button>
            )}
            {ready && (
              <>
                {list.length > 1 && (
                  <select
                    aria-label="Select card"
                    value={c?.id}
                    onChange={(e) => {
                      select(e.target.value);
                      panel("");
                    }}
                  >
                    {list.map((row) => (
                      <option key={row.id} value={row.id}>
                        {short(row.id)} · {money(row.funds)}
                      </option>
                    ))}
                  </select>
                )}
                {c && (
                  <>
                    <div className="cardButtons">
                      <button disabled={c.used} onClick={() => panel("fund")}>
                        <ArrowDownLeft />
                        Fund
                      </button>
                      <button
                        disabled={c.used}
                        onClick={() =>
                          prepare(() => ({
                            kind: "set_frozen",
                            card: c.id,
                            freeze: !c.frozen,
                          }))
                        }
                      >
                        <Snowflake />
                        {c.frozen ? "Unfreeze" : "Freeze"}
                      </button>
                      <button onClick={() => panel("withdraw")}>
                        <ArrowUpRight />
                        Withdraw
                      </button>
                    </div>
                    <div className="panel cardColumn">
                      <div className="row">
                        <span>Today</span>
                        <b>
                          {money(daySpent)} / {money(c.daily)}
                        </b>
                      </div>
                      <div className="row">
                        <span>This week</span>
                        <b>
                          {money(weekSpent)} / {money(c.weekly)}
                        </b>
                      </div>
                      <small>
                        {c.merchants.length
                          ? c.merchants.length + " allowed merchants"
                          : "All merchants"}{" "}
                        · UTC
                      </small>
                      <button
                        className="line"
                        onClick={() => panel("configure")}
                      >
                        Spending controls · {money(c.per)} per payment
                      </button>
                    </div>
                  </>
                )}
                <button
                  className="pill newCard"
                  disabled={!hasGas}
                  onClick={() => panel("create")}
                >
                  <Plus size={18} />
                  New card
                </button>
                {balances && !hasGas && (
                  <small role="status">
                    Add SUI for network fees, then refresh.
                  </small>
                )}
              </>
            )}
            <div className="checkoutTools">
              <button onClick={() => open("Scan")}>
                <ScanLine size={19} />
                Scan checkout
              </button>
              {ready && (
                <button onClick={() => panel("invoice")}>
                  <Store size={19} />
                  New checkout
                </button>
              )}
            </div>
            {sender && (
              <section className="panel cardWallet">
                <div className="row">
                  <b>
                    <Wallet size={18} />
                    Wallet balance
                  </b>
                  <button
                    aria-label={"Copy wallet address · " + sender}
                    onClick={() => copy(sender)}
                  >
                    {short(sender)} <Copy size={14} />
                  </button>
                </div>
                <div className="row">
                  <b>{balances ? money(balances.coin) : "—"} USDC</b>
                  <small>
                    {balances ? sui(balances.gas) : "Checking gas…"}
                  </small>
                </div>
                <small>
                  Passkey ·{" "}
                  <a href={"/?wallet=Recovery#" + sender}>Check recovery →</a>
                </small>
              </section>
            )}
          </div>
          <section tabIndex={-1} className="panel cardColumn cardDesk">
            {mode && (
              <button className="cardBack" onClick={() => panel("")}>
                <ArrowLeft size={16} />
                Back
              </button>
            )}
            {mode === "configure" || mode === "create" ? (
              <>
                <h3>{mode === "create" ? "New card" : "Spending controls"}</h3>
                {mode === "create" && (
                  <div
                    className="cardChoice"
                    role="group"
                    aria-label="Card type"
                  >
                    <button aria-pressed={!single} onClick={() => once(false)}>
                      Reusable
                    </button>
                    <button aria-pressed={single} onClick={() => once(true)}>
                      Single use
                    </button>
                  </div>
                )}
                {mode === "create" && single && (
                  <small>
                    After one payment, you can only withdraw the remaining
                    balance.
                  </small>
                )}
                <div className="limitFields">
                  <label>
                    Per payment
                    <input
                      inputMode="decimal"
                      value={per}
                      onChange={(e) => limit(e.target.value)}
                    />
                  </label>
                  <label>
                    Daily
                    <input
                      inputMode="decimal"
                      value={daily}
                      onChange={(e) => day(e.target.value)}
                    />
                  </label>
                  <label>
                    Weekly
                    <input
                      inputMode="decimal"
                      value={weekly}
                      onChange={(e) => week(e.target.value)}
                    />
                  </label>
                </div>
                <small>
                  Limits in USDC. Daily limits reset at midnight UTC and weekly
                  limits on Monday. Edits keep current spending.
                </small>
                <label>
                  Allowed merchants <small> · Leave blank for all</small>
                  <textarea
                    placeholder="Sui addresses, separated by commas"
                    value={allowed}
                    onChange={(e) => allow(e.target.value)}
                  />
                </label>
                <button
                  className="pill"
                  onClick={() =>
                    prepare(() =>
                      mode === "create"
                        ? { kind: "create", single, limits: limits() }
                        : { kind: "configure", card: c.id, limits: limits() },
                    )
                  }
                >
                  Review limits
                </button>
              </>
            ) : mode === "invoice" || mode === "fund" || mode === "withdraw" ? (
              <>
                <h3>
                  {mode === "invoice"
                    ? "Merchant checkout"
                    : mode === "fund"
                      ? "Fund card"
                      : "Withdraw to wallet"}
                </h3>
                <label>
                  Amount · USDC
                  <input
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => edit(e.target.value)}
                  />
                </label>
                {mode === "invoice" && (
                  <label>
                    Expires in
                    <select
                      value={hours}
                      onChange={(e) => expire(e.target.value)}
                    >
                      {[1, 6, 24, 72].map((h) => (
                        <option value={h} key={h}>
                          {h} hours
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button
                  className="pill"
                  onClick={() =>
                    prepare(() =>
                      mode === "invoice"
                        ? {
                            kind: "invoice",
                            amount: units(amount),
                            expires: Date.now() + Number(hours) * 3600000,
                          }
                        : { kind: mode, card: c.id, amount: units(amount) },
                    )
                  }
                >
                  Review amount
                </button>
              </>
            ) : invoiceId ? (
              bill ? (
                <>
                  <h3>
                    {bill.proof
                      ? "Payment confirmed"
                      : bill.cancelled
                        ? "Cancelled"
                        : closed
                          ? "Expired"
                          : "Merchant request"}
                  </h3>
                  <h2>{money(bill.amount)}</h2>
                  <span>Merchant · {bill.merchant}</span>
                  {!closed && sender && sender !== bill.merchant && (
                    <small>
                      {!c
                        ? "Create and fund a card to continue."
                        : c.frozen
                          ? "Unfreeze this card to pay."
                          : c.used
                            ? "Choose another card."
                            : BigInt(c.funds) < BigInt(bill.amount)
                              ? "Fund this card before paying."
                              : "Verify the merchant address before approving."}
                    </small>
                  )}
                  <small>
                    Expires {new Date(Number(bill.expires)).toLocaleString()}
                  </small>
                  {bill.proof ? (
                    <>
                      <ShieldCheck />
                      <small>
                        Paid{" "}
                        {new Date(Number(bill.proof.paidAt)).toLocaleString()}
                      </small>
                      <a href={"https://suiscan.xyz/mainnet/tx/" + bill.digest}>
                        Verify transaction ↗
                      </a>
                    </>
                  ) : (
                    !closed && (
                      <>
                        <QRCodeSVG size={172} marginSize={4} value={link} />
                        <button onClick={() => copy(link)}>
                          <Copy size={16} />
                          Copy checkout link
                        </button>
                        {bill.merchant === sender ? (
                          <button
                            onClick={() =>
                              prepare(() => ({
                                kind: "cancel",
                                invoice: bill.id,
                              }))
                            }
                          >
                            Cancel request
                          </button>
                        ) : (
                          <button
                            className="pill"
                            disabled={!!sender && (!c || c.used || c.frozen)}
                            onClick={() =>
                              prepare(() => ({
                                kind: "pay",
                                card: c.id,
                                invoice: bill.id,
                              }))
                            }
                          >
                            {sender ? "Review card payment" : "Unlock to pay"}
                          </button>
                        )}
                      </>
                    )
                  )}
                  <button
                    onClick={() => {
                      view("");
                      show(undefined);
                      window.history.replaceState(null, "", "/?wallet=Cards");
                    }}
                  >
                    Close checkout
                  </button>
                </>
              ) : (
                <p>Checking merchant request…</p>
              )
            ) : !pkg ? (
              <>
                {published ? (
                  <p role="status">
                    {error ? "Cards unavailable" : "Connecting…"}
                  </p>
                ) : deploy ? (
                  <>
                    <p>
                      Publish the contract once with this passkey. You keep the
                      upgrade capability and pay the network fee.
                    </p>
                    <small>
                      Unaudited contract · Publishing is irreversible. A
                      localhost passkey cannot be used on a different domain.
                    </small>
                    <small>Build digest · {artifactId}</small>
                    {sender && (
                      <>
                        <span>Publisher and upgrade owner</span>
                        <button className="wrap" onClick={() => copy(sender)}>
                          {sender} <Copy size={16} />
                        </button>
                        <b>
                          {balances
                            ? sui(balances.gas) + " available"
                            : "Checking gas…"}
                        </b>
                      </>
                    )}
                    <button
                      className="pill"
                      disabled={!sender || !!busy}
                      onClick={() => prepare(() => ({ kind: "publish" }))}
                    >
                      Estimate publishing fee
                    </button>
                  </>
                ) : (
                  <p>Cards are unavailable on this server.</p>
                )}
              </>
            ) : (
              <>
                <h3>Card activity</h3>
                {!history.length && (
                  <div className="cardEmpty">
                    <span>
                      <ReceiptText size={24} />
                    </span>
                    <b>No checkouts yet</b>
                    <small>
                      Checkouts and receipts you open on this device will appear
                      here.
                    </small>
                  </div>
                )}
                {history.map((id) => (
                  <button key={id} className="line" onClick={() => view(id)}>
                    <ReceiptText size={18} /> Checkout · {short(id)}{" "}
                    <ChevronRight size={16} />
                  </button>
                ))}
              </>
            )}
          </section>
        </div>
      )}
      <div className="cardNotice" role="status">
        {busy || msg || error}
        {(error || msg || (ready && balances && !hasGas)) && (
          <button
            onClick={() => {
              fail("");
              tell("");
              refresh((n) => n + 1);
            }}
          >
            Refresh
          </button>
        )}
        {digest && (
          <a href={"https://suiscan.xyz/mainnet/tx/" + digest}>
            Check transaction · {short(digest)} ↗
          </a>
        )}
      </div>
    </div>
  );
}
