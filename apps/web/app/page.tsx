"use client";
import { PoolPublisher } from "@treyl/ui/PoolPublisher";
import { Recovery } from "./Recovery";
import { useState, useEffect, useRef, useMemo } from "react";
import {
  openPasskey,
  bankProof,
  hasSavedWallet,
  restoreSession,
  signOut,
  listenForSignOut,
} from "./passkey";
import type { PasskeyKeypair } from "@mysten/sui/keypairs/passkey";
import { Portfolio, USDCNetworks, type AssetChoice } from "@treyl/ui/Portfolio";
import { checkChain } from "@treyl/chain/cards";
import { Cards } from "./Cards";
import { Fingerprint } from "lucide-react";
import { formatSui } from "@treyl/chain/sui";
import { SendForm, SendPicker } from "@treyl/ui/SendForm";
import { GiftCards, GiftCardsButton, type GiftDemo } from "@treyl/ui/GiftCards";
import { Swap, SwapButton } from "@treyl/ui/Swap";
import { BankActions, BankTransfer } from "./BankTransfer";
import { Bills, useBills } from "./Bills";
import { Live } from "./Live";
import { Profile } from "./Profile";
import { Scan } from "@treyl/ui/Scan";
import { parseScanLink } from "@treyl/chain";
import { Landing } from "@treyl/ui/Landing";
import {
  Brand,
  actions,
  Friends,
  WalletAccess,
  useThemeCurtain,
} from "@treyl/ui";
import {
  client,
  dollars,
  units,
  transfer,
  reviewGaslessUSDC,
  verify,
  address,
  type Payment,
} from "@treyl/chain";
import type { NativeAccounts, NativeNetwork } from "@treyl/chain/native";
import { MainnetWallets, NativeHistory } from "@treyl/ui/MainnetWallets";
import {
  TreasuryBell,
  TreasuryInbox,
  useTreasuryAlerts,
} from "@treyl/ui/TreasuryAlerts";
import { TransferResult } from "@treyl/ui/TransferResult";
import {
  Activity,
  ServiceLine,
  timeline,
  directionOf,
  useServiceHistory,
} from "@treyl/ui/Activity";
import {
  receipt,
  historyPage,
  type HistoryPage,
  type Receipt,
} from "@treyl/sdk";
import {
  ArrowUpRight,
  ArrowDownLeft,
  ChevronRight,
  Wallet,
  UsersRound,
  History,
  Home,
  X,
  Moon,
  Sun,
  UserRound,
  Copy,
  ShieldCheck,
  ScanLine,
  Send,
  LockKeyhole,
  LogOut,
  UserRoundMinus,
  QrCode,
} from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { QRCodeSVG } from "qrcode.react";
function remember(sender: string, digest: string) {
  try {
    localStorage.setItem(
      "treyl:mainnet:" + sender,
      JSON.stringify([...new Set([digest, ...stored(sender)])].slice(0, 10)),
    );
  } catch {
    // Network history still works when device storage is unavailable.
  }
}
function paymentAmount(item: Receipt) {
  return item.Asset === "SUI"
    ? formatSui(BigInt(item.Amount)) + " SUI"
    : "$" + dollars(BigInt(item.Amount));
}
function stored(sender: string): string[] {
  try {
    const data: unknown = JSON.parse(
      localStorage.getItem("treyl:mainnet:" + sender) || "[]",
    );
    return Array.isArray(data)
      ? data.filter(
          (x) => typeof x === "string" && /^[a-zA-Z0-9]{43,44}$/.test(x),
        )
      : [];
  } catch {
    return [];
  }
}
const short = (v: string) => v.slice(0, 7) + "…" + v.slice(-5);
type Quote = Payment & {
  tx: Awaited<ReturnType<typeof transfer>>;
  fee: string;
  digest: string;
};
export default function App() {
  const [account, unlock] = useState<PasskeyKeypair>();
  const sender = account?.toSuiAddress() || "";
  // A new wallet object (including sign-out) discards the previous bank session.
  const bankSession = useMemo(() => ({ token: "", expires: 0 }), [account]);
  const [selection, selectAsset] = useState<AssetChoice>();
  const [sendNative, setSendNative] = useState(false);
  useEffect(() => selectAsset(undefined), [sender]);
  const [publicAccounts, setPublicAccounts] = useState<NativeAccounts>();
  const nativeAccounts =
    publicAccounts?.["Sui Mainnet"] === sender ? publicAccounts : undefined;
  // Stored addresses are untrusted display hints. Never use them to route funds.
  const [viewOnly, rememberView] = useState<NativeAccounts>();
  const balanceAccounts =
    nativeAccounts ??
    (viewOnly?.["Sui Mainnet"] === sender ? viewOnly : undefined);
  useEffect(() => {
    rememberView(undefined);
    if (!sender) return;
    const key = "treyl.balanceAddresses.v1." + sender;
    try {
      if (nativeAccounts) {
        localStorage.setItem(
          key,
          JSON.stringify([
            nativeAccounts["Stellar Mainnet"],
            nativeAccounts["Base Mainnet"],
          ]),
        );
        return;
      }
      const row = JSON.parse(localStorage.getItem(key) ?? "null");
      if (
        Array.isArray(row) &&
        row.length === 2 &&
        typeof row[0] === "string" &&
        typeof row[1] === "string" &&
        /^G[A-Z2-7]{55}$/.test(row[0]) &&
        /^0x[a-fA-F0-9]{40}$/.test(row[1])
      )
        rememberView({
          "Sui Mainnet": sender,
          "Stellar Mainnet": row[0],
          "Base Mainnet": row[1],
        });
    } catch {
      /* Private browsing can disable storage. */
    }
  }, [sender, nativeAccounts]);
  const [initialNetwork, setInitialNetwork] =
    useState<NativeNetwork>("Sui Mainnet");
  const [sessionChecked, setSessionChecked] = useState(false);
  const [walletRequested, setHome] = useState(false),
    [dark, theme] = useState(false),
    [sheet, show] = useState(""),
    [paymentLink, setPaymentLink] = useState(false),
    [msg, tell] = useState(""),
    [amount, setAmount] = useState(""),
    [to, setTo] = useState(""),
    [refresh, tick] = useState(0),
    [busy, wait] = useState(""),
    [quote, setQuote] = useState<Quote>(),
    [digest, setDigest] = useState(""),
    [proof, setProof] = useState<Receipt>(),
    [firstPage, setFirstPage] = useState<HistoryPage>(),
    [indexed, historyList] = useState<Receipt[]>([]),
    [confirmed, record] = useState<Receipt[]>([]),
    [copied, copyState] = useState(""),
    [currency, setCurrency] = useState("USD"),
    [rate, setRate] = useState(""),
    [filter, choose] = useState("All"),
    [tab, select] = useState("Home");
  const alerts = useTreasuryAlerts(sender, refresh);
  const home = walletRequested && !!account;
  const [activityState, report] = useState("");
  const [hidden, hide] = useState(false);
  const { mine, locked, error: billError } = useBills(sender, refresh);
  function landing() {
    window.history.pushState(null, "", "/");
    setHome(false);
    select("Home");
    window.scrollTo(0, 0);
  }
  function leaveWallet() {
    record([]);
    setPublicAccounts(undefined);
    unlock(undefined);
    open("");
    landing();
  }
  useEffect(() => listenForSignOut(sender, leaveWallet), [sender]);
  function disconnect(forget: boolean) {
    if (!account) return;
    try {
      signOut(account, forget);
      leaveWallet();
    } catch {
      open("Browser storage unavailable");
      tell(
        "Couldn’t finish clearing wallet data. Check browser storage permissions and try again.",
      );
    }
  }
  function go(next: string) {
    if (!account) {
      select(next);
      open("Unlock wallet");
      return;
    }
    window.history.pushState(null, "", "/?wallet=" + next);
    select(next);
    setHome(true);
    choose("All");
    window.scrollTo(0, 0);
  }
  const beforePayoutClose = useRef<(() => void) | null>(null);
  function open(name: string, network: NativeNetwork = "Sui Mainnet") {
    setSendNative(false);
    if (name === "Send" || name === "Wallets" || name === "Withdraw")
      setInitialNetwork(network);
    setPaymentLink(false);
    tell("");
    copyState("");
    setQuote(undefined);
    setProof(undefined);
    setDigest("");
    setTo("");
    setAmount("");
    show(name);
  }
  useEffect(() => {
    const back = () => location.reload();
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  useEffect(() => {
    const restored = restoreSession();
    unlock(restored);
    setHome(!!restored);
    setSessionChecked(true);
    try {
      theme(localStorage.treylTheme === "dark");
      setCurrency(localStorage.treylCurrency || "USD");
      setRate(localStorage.treylRate || "");
    } catch {
      // Keep routing and explicit unlock available when storage is blocked.
    }
    const q = new URLSearchParams(location.search);
    if (q.has("pay") || q.has("bill")) {
      try {
        parseScanLink(location.href, location.origin);
      } catch {
        setHome(true);
        open("Invalid payment link");
        return;
      }
    }
    const section = q.get("wallet");
    if (
      section &&
      [
        "Home",
        "Cards",
        "Pay",
        "Activity",
        "Together",
        "Profile",
        "Recovery",
        "PublishTogether",
        "Live",
        "Split",
      ].includes(section)
    ) {
      setHome(true);
      select(section);
      if (!restored) open("Unlock wallet");
    }
    if (q.has("bill")) {
      setHome(true);
      select("Together");
      if (!restored) open("Unlock wallet");
    }
    if (q.has("pay")) {
      setHome(true);
      open("Send");
      setPaymentLink(true);
      setTo(q.get("pay") || "");
      setAmount(q.get("amount") || "");
    }
    if (q.has("receipt")) {
      setHome(true);
      open("Verify receipt");
      setDigest(q.get("receipt") || "");
    }
  }, []);
  useEffect(() => {
    setQuote(undefined);
    historyList([]);
    setFirstPage(undefined);
    report("");
    if (!sender) return;
    let active = true;
    report("Checking recent payments…");
    async function load() {
      let rows: Receipt[] = [];
      try {
        const page = await historyPage(sender);
        rows = [...page.rows];
        if (active) setFirstPage(page);
        if (active) report("");
      } catch {
        if (active)
          report(
            "Network history unavailable. Showing verified receipts from this device.",
          );
      }
      const extra = await Promise.allSettled(
        stored(sender)
          .filter((id) => !rows.some((r) => r.Digest === id))
          .slice(0, 5)
          .map(receipt),
      );
      for (const r of extra) if (r.status === "fulfilled") rows.push(r.value);
      if (active)
        historyList(
          rows
            .filter((r) => [r.Sender, r.Recipient].includes(sender))
            .sort((a, b) => Date.parse(b.Timestamp) - Date.parse(a.Timestamp)),
        );
    }
    load();
    return () => {
      active = false;
    };
  }, [sender, refresh]);
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      copyState("Copied");
    } catch {
      tell("Select the text to copy it manually.");
    }
  }
  async function task(label: string, fn: () => Promise<void>) {
    if (busy) return;
    wait(label);
    tell("");
    try {
      await fn();
    } catch (err) {
      const e = err instanceof Error ? err.message : "";
      tell(
        /reject|denied|cancel/i.test(e)
          ? "Request canceled."
          : /gas/i.test(e)
            ? "Network fee check failed. Review the amount and retry."
            : e.slice(0, 160) || "Network unavailable. Try again.",
      );
    } finally {
      wait("");
    }
  }
  async function review() {
    if (!account) throw Error("Unlock Treyl with your passkey.");
    const p = {
      sender,
      recipient: to.trim().toLowerCase(),
      amount: units(amount),
    };
    if (!address(p.recipient))
      throw Error("Use a full 0x address with 64 hexadecimal characters.");
    await checkChain(client);
    const tx =
      p.amount >= 10000n ? (await reviewGaslessUSDC(p)).tx : await transfer(p);
    if (p.amount < 10000n) await tx.build({ client });
    const fee = tx.getData().gasData.budget;
    if (!fee) throw Error("Unable to estimate network fees.");
    setQuote({
      ...p,
      tx,
      fee: String(fee),
      digest: await tx.getDigest(),
    });
  }
  async function pay(q: Quote) {
    if (!account || sender !== q.sender)
      throw Error("Account changed. Review the payment again.");
    wait("Confirming payment…");
    await sign(q.tx, q.digest);
    setQuote(undefined);
    setDigest(q.digest);
    show("Check payment");
    remember(sender, q.digest);
    wait("Waiting for Sui…");
    await verify(q.digest, q);
    show("Payment confirmed");
    tick((n) => n + 1);
  }
  async function sign(tx: Quote["tx"], digest: string) {
    if (!account || tx.getData().sender !== sender)
      throw Error("Review the selected wallet.");
    await checkChain(client);
    const expected = await tx.build({ client });
    if ((await tx.getDigest()) !== digest)
      throw Error("Review the transaction again.");
    const signed = await account.signTransaction(expected);
    if (btoa(String.fromCharCode(...expected)) !== signed.bytes)
      throw Error("The wallet changed this transaction.");
    try {
      const sent = await client.core.executeTransaction({
        transaction: expected,
        signatures: [signed.signature],
      });
      if (!sent.Transaction || sent.Transaction.digest !== digest)
        throw Error("Failed");
      return digest;
    } catch {
      throw Error(
        "Could not confirm submission. Check this digest before retrying. " +
          digest,
      );
    }
  }
  let link = "";
  if (sender && typeof window !== "undefined") {
    const u = new URL(location.origin);
    u.searchParams.set("network", "mainnet");
    u.searchParams.set("pay", sender);
    try {
      if (sheet === "Request") {
        units(amount);
        u.searchParams.set("amount", amount);
      }
      link = u.href;
    } catch {}
  }
  const { toggle: mode, curtain } = useThemeCurtain(dark, (next) => {
    theme(next);
    try {
      localStorage.treylTheme = next ? "dark" : "light";
    } catch {
      /* Theme changes still work when storage is unavailable. */
    }
  });
  function access(create: boolean, expected?: string) {
    task("Confirm with your device…", async () => {
      try {
        const signer = await openPasskey(create, expected);
        unlock(signer);
        setHome(true);
        if (sheet === "Unlock wallet") {
          if (!walletRequested)
            window.history.pushState(null, "", "/?wallet=" + tab);
          show("");
        }
        window.scrollTo(0, 0);
      } catch (e) {
        if (e instanceof DOMException && e.name === "NotAllowedError")
          throw Error(
            "Passkey canceled or unavailable. Try again or choose another device.",
          );
        throw e;
      }
    });
  }
  const [knownWallet, setKnownWallet] = useState(true);
  useEffect(() => {
    const refresh = () => setKnownWallet(hasSavedWallet());
    refresh();
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [account, sheet]);
  const connect = (
    <>
      <Fingerprint size={46} />
      {typeof window !== "undefined" && location.hostname === "127.0.0.1" ? (
        <a
          className="pill"
          href={
            "http://localhost:" +
            location.port +
            location.pathname +
            location.search
          }
        >
          Continue on localhost
        </a>
      ) : (
        <WalletAccess
          knownWallet={knownWallet}
          busy={!!busy}
          host={typeof window === "undefined" ? "" : location.hostname}
          access={access}
          clear={() => tell("")}
        />
      )}
    </>
  );
  function continueUSDC(action: "Send" | "Cash out", value: string) {
    selectAsset({ network: "Sui Mainnet", stable: true });
    open(action);
    setAmount(value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""));
  }
  const sendPicker = (
    <SendPicker
      network={sheet === "Withdraw" ? initialNetwork : "Sui Mainnet"}
      stable={!sendNative}
      busy={!!busy}
      choose={(network, stable) => {
        const sameSui = network === "Sui Mainnet" && sheet === "Send";
        open(network === "Sui Mainnet" ? "Send" : "Withdraw", network);
        if (sameSui) setTo(to);
        setSendNative(!stable);
      }}
    />
  );
  const [giftDemos, setGiftDemos] = useState<GiftDemo[]>([]);
  const banner = (
    <button className="groupBanner" onClick={() => go("Together")}>
      <div>
        <b>Pay Together</b>
        <p>
          Split a bill in USDC.
          <br />
          Everyone pays their share.
        </p>
        <span>
          Split a bill <ArrowUpRight size={16} />
        </span>
      </div>
      <Friends />
    </button>
  );
  const activity = [
    ...indexed.filter((r) => sender === r.Sender || sender === r.Recipient),
    ...confirmed.filter(
      (r) => r.Sender === sender && !indexed.some((i) => i.Digest === r.Digest),
    ),
  ].sort((a, b) => Date.parse(b.Timestamp) - Date.parse(a.Timestamp));
  const services = useServiceHistory(
    sender,
    bankSession,
    sheet,
    refresh,
    tab,
    balanceAccounts?.["Stellar Mainnet"],
  );
  const recent = timeline(activity, services);
  const feed = (
    <div className="feed panel">
      <div className="row">
        <h3>Recent activity</h3>
        <button onClick={() => go("Activity")}>
          View all <ArrowUpRight size={16} />
        </button>
      </div>
      <div className="activityTabs">
        {["All", "Sent", "Received"].map((f) => (
          <button key={f} aria-pressed={filter === f} onClick={() => choose(f)}>
            {f}
          </button>
        ))}
      </div>
      <small className="sourceLabel">Recent transfers</small>
      {activityState && (
        <p className="feednote" role="status">
          {activityState}
        </p>
      )}
      {recent
        .filter((x) => filter === "All" || filter === directionOf(x, sender))
        .slice(0, 4)
        .map((x) =>
          "Kind" in x ? (
            <ServiceLine key={x.ID} row={x} hidden={hidden} />
          ) : (
            <button
              className="line"
              key={x.Digest}
              onClick={() => {
                open("Verify receipt");
                setDigest(x.Digest);
                setProof(x);
              }}
            >
              {x.Sender === sender ? <ArrowUpRight /> : <ArrowDownLeft />}
              <span>
                {short(x.Sender === sender ? x.Recipient : x.Sender)}
                <small>{new Date(x.Timestamp).toLocaleString()}</small>
              </span>
              <b>
                {x.Sender === sender ? "−" : "+"}
                {paymentAmount(x)}
              </b>
            </button>
          ),
        )}
      {!activityState &&
        !recent.some(
          (x) => filter === "All" || filter === directionOf(x, sender),
        ) && (
          <div className="empty">
            <div className="flowIcon">
              <ArrowUpRight />
              <ArrowDownLeft />
            </div>
            <b>
              {!sender
                ? "See your payments here"
                : filter === "All"
                  ? "No payments yet"
                  : "No " + filter.toLowerCase() + " payments"}
            </b>
            <p>
              {sender
                ? "Verified transfers will appear here."
                : "Unlock Treyl to see incoming and outgoing transfers."}
            </p>
            <button
              onClick={() => open(sender ? "Verify receipt" : "Unlock wallet")}
            >
              {sender ? "Check a receipt" : "Unlock to see activity"}{" "}
              <ChevronRight size={16} />
            </button>
          </div>
        )}
    </div>
  );
  if (!sessionChecked)
    return <main aria-busy="true" aria-label="Opening Treyl" />;
  return (
    <div className={"app " + (home ? "inside " : "") + (dark ? "dark" : "")}>
      {home && (
        <header>
          <button aria-label="Treyl landing" onClick={landing}>
            <Brand />
          </button>
          <div className="row">
            {alerts && (
              <TreasuryBell
                alerts={alerts}
                open={() => open("Stellar activations")}
              />
            )}
            {tab !== "Profile" && (
              <button
                className="chip"
                onClick={() => (sender ? go("Profile") : open("Unlock wallet"))}
              >
                {sender ? short(sender) : "Unlock wallet"}
              </button>
            )}
            <button aria-label="Toggle theme" onClick={mode}>
              {dark ? <Sun /> : <Moon />}
            </button>
          </div>
        </header>
      )}
      {!home ? (
        <Landing
          dark={dark}
          mode={mode}
          go={go}
          connected={!!sender}
          start={() => go("Home")}
          verify={() => open("Verify receipt")}
        />
      ) : (
        <main className="wallet shell">
          <nav aria-label="Wallet navigation">
            <button className="navbrand" onClick={landing}>
              <Brand />
            </button>
            {(
              [
                ["Home", Home],

                ["Pay", Send],
                ["Together", UsersRound],
                ["Activity", History],
                ["Profile", UserRound],
              ] as const
            ).map(([n, I]) => (
              <button
                key={n}
                className="destination"
                aria-label={n}
                aria-current={
                  tab === n || (n === "Profile" && tab === "Cards")
                    ? "page"
                    : undefined
                }
                onClick={() => go(n)}
              >
                <I size={21} />
                <span>{n}</span>
              </button>
            ))}
            <button
              className="scan"
              onClick={() => open("Scan")}
              aria-label="Scan payment QR"
            >
              <ScanLine />
            </button>
            <div className="navfoot">
              <button onClick={() => open("Verify receipt")}>
                <ShieldCheck size={20} /> Verify receipt
              </button>
            </div>
          </nav>
          <section className="workspace">
            {tab === "PublishTogether" ? (
              <PoolPublisher
                key={sender}
                signer={account}
                unlock={() => open("Unlock wallet")}
              />
            ) : tab === "Recovery" ? (
              <Recovery key={sender} sender={sender} />
            ) : tab === "Cards" ? (
              <>
                <button className="profileBack" onClick={() => go("Profile")}>
                  ← Back to Profile
                </button>
                <Cards key={sender} signer={account} open={open} />
              </>
            ) : tab === "Profile" ? (
              <Profile key={sender} sender={sender} go={go} open={open}>
                <>
                  <b>Wallet preferences</b>
                  {sender && (
                    <>
                      <div className="row">
                        <Fingerprint />
                        Passkey enabled
                      </div>
                      <button
                        className="line"
                        disabled={!!busy}
                        onClick={() => disconnect(false)}
                      >
                        Sign out <LogOut size={18} />
                      </button>
                      <button
                        className="line"
                        disabled={!!busy}
                        onClick={() => open("Forget wallet?")}
                      >
                        Forget wallet on this browser{" "}
                        <UserRoundMinus size={18} />
                      </button>
                    </>
                  )}
                  <label>
                    Display currency
                    <select
                      value={currency}
                      onChange={(e) => {
                        setCurrency(e.target.value);
                        localStorage.treylCurrency = e.target.value;
                        setRate("");
                        localStorage.removeItem("treylRate");
                      }}
                    >
                      {["USD", "NGN", "EUR", "GBP", "KES", "INR"].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  {currency !== "USD" && (
                    <label>
                      Your indicative {currency} per USD
                      <input
                        inputMode="decimal"
                        value={rate}
                        onChange={(e) => {
                          setRate(e.target.value);
                          localStorage.treylRate = e.target.value;
                        }}
                      />
                    </label>
                  )}
                </>
                <p role="status">{busy || msg}</p>
              </Profile>
            ) : tab === "Live" || tab === "Split" ? (
              <Live key={tab} group={tab === "Split"} />
            ) : (
              <>
                {tab !== "Home" && (
                  <div className="row walletTitle">
                    <h2>{tab === "Together" ? "Pay Together" : tab}</h2>
                  </div>
                )}
                {tab === "Together" ? (
                  <>
                    <Bills
                      sender={sender}
                      list={mine}
                      connect={() => open("Unlock wallet")}
                      sign={sign}
                      changed={() => tick((n) => n + 1)}
                    />
                  </>
                ) : tab === "Activity" ? (
                  <>
                    <Activity
                      key={sender + ":" + refresh}
                      owner={sender}
                      initial={firstPage}
                      rows={activity}
                      services={services}
                      status={activityState}
                      hidden={hidden}
                      verify={(item) => {
                        open("Verify receipt");
                        if (item) {
                          setDigest(item.Digest);
                          setProof(item);
                        }
                      }}
                    />
                    {nativeAccounts && (
                      <NativeHistory
                        key={sender}
                        accounts={nativeAccounts}
                        hidden={hidden}
                      />
                    )}
                  </>
                ) : tab === "Pay" ? (
                  <div className="billgrid">
                    <div className="panel billbox">
                      <h3>Make a payment</h3>

                      <div className="walletTools">
                        <BankActions open={open} />
                        <SwapButton open={() => open("Swap")} />
                      </div>
                      <GiftCardsButton open={() => open("Gift cards")} />

                      {(
                        [
                          ["Send", "Pay a wallet address", ArrowUpRight],
                          ["Scan", "Open a QR code or payment link", ScanLine],
                          ["Request", "Ask for an exact amount", ArrowDownLeft],
                          ["Receive", "Show your address and QR code", QrCode],
                          ["Wallets", "Sui, Stellar and Base", Wallet],
                        ] as const
                      ).map(([action, hint, I]) => (
                        <button
                          className="line"
                          key={action}
                          onClick={() => open(action)}
                        >
                          <I />
                          <span>
                            {action}
                            <small>{hint}</small>
                          </span>
                          <ChevronRight />
                        </button>
                      ))}
                    </div>
                    {banner}
                  </div>
                ) : (
                  <>
                    <div className="walletgrid">
                      <div className="leftcol">
                        <Portfolio
                          key={sender}
                          owner={sender}
                          choice={selection}
                          selectAsset={selectAsset}
                          nativeAccounts={balanceAccounts}
                          viewNetwork={(network) => open("Wallets", network)}
                          hidden={hidden}
                          toggle={() => hide(!hidden)}
                          refresh={refresh}
                          renew={() => tick((n) => n + 1)}
                          currency={currency}
                          rate={rate}
                        />
                        <div className="actions">
                          {actions.map(([name, Icon]) => (
                            <button
                              key={name}
                              onClick={() => {
                                if (name === "Send") {
                                  const network = selection?.network;
                                  if (
                                    network &&
                                    network !== "All networks" &&
                                    network !== "Sui Mainnet"
                                  )
                                    open("Withdraw", network);
                                  else open("Send");
                                  setSendNative(selection?.stable === false);
                                  return;
                                }
                                if (name === "Receive" && selection) {
                                  if (selection.network === "All networks")
                                    return open("Receive USDC");
                                  if (selection.network !== "Sui Mainnet")
                                    return open("Wallets", selection.network);
                                }
                                if (name === "Together") return go("Together");
                                open(name);
                              }}
                            >
                              <Icon size={23} />
                              {name}
                            </button>
                          ))}
                        </div>
                        <div className="walletTools">
                          <BankActions open={open} />
                          <SwapButton open={() => open("Swap")} />
                        </div>
                        <div className="walletFeatures">
                          {banner}
                          <GiftCardsButton open={() => open("Gift cards")} />
                        </div>
                      </div>
                      <div className="rightcol">
                        {feed}
                        {sender && (
                          <button
                            className="locked panel"
                            onClick={() => go("Together")}
                          >
                            <LockKeyhole size={21} />
                            <span>
                              In shared payments
                              <small>Bills on this device</small>
                            </span>
                            <b>
                              {hidden
                                ? "••••"
                                : sender && !billError
                                  ? "$" + dollars(locked)
                                  : "—"}
                            </b>
                            <ChevronRight size={16} />
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </section>
        </main>
      )}
      <Dialog.Root
        open={!!sheet}
        onOpenChange={(v) => {
          if (!v && !busy) {
            if (sheet === "Cash out" && beforePayoutClose.current)
              return beforePayoutClose.current();
            open("");
            if (!account && walletRequested) {
              window.history.replaceState(null, "", "/");
              setHome(false);
              select("Home");
            }
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="veil" />
          <Dialog.Content
            className={"sheet " + (dark ? "dark" : "")}
            onEscapeKeyDown={(e) => {
              if (
                e.target instanceof HTMLInputElement &&
                e.target.getAttribute("aria-expanded") === "true"
              )
                e.preventDefault();
            }}
            aria-describedby={undefined}
          >
            <div className="row">
              <Dialog.Title>
                {quote
                  ? "Review payment"
                  : sheet === "Scan"
                    ? "Scan to pay"
                    : sheet === "Together"
                      ? "Pay Together"
                      : !sender &&
                          ["Send", "Receive", "Request"].includes(sheet)
                        ? "Unlock wallet"
                        : sheet === "Withdraw"
                          ? "Send"
                          : sheet}
              </Dialog.Title>
              <Dialog.Close aria-label="Close" disabled={!!busy}>
                <X />
              </Dialog.Close>
            </div>
            {sheet === "Stellar activations" && account && alerts ? (
              <TreasuryInbox
                key={sender}
                alerts={alerts}
                wallet={account}
                proof={(nonce) => bankProof(nonce, account)}
                block={(locked) => wait(locked ? "Working…" : "")}
                refresh={() => tick((n) => n + 1)}
              />
            ) : sheet === "Receive USDC" && account ? (
              <USDCNetworks
                choose={(network) => {
                  selectAsset({ network, stable: true });
                  if (network === "Sui Mainnet") open("Receive");
                  else open("Wallets", network);
                }}
              />
            ) : (sheet === "Receive" ||
                sheet === "Wallets" ||
                sheet === "Withdraw") &&
              account ? (
              <MainnetWallets
                proof={(nonce) => bankProof(nonce, account)}
                initial={sheet === "Receive" ? "Sui Mainnet" : initialNetwork}
                withdraw={sheet === "Withdraw"}
                picker={sheet === "Withdraw" ? sendPicker : undefined}
                stable={!sendNative}
                block={(locked) => wait(locked ? "Working…" : "")}
                refresh={() => tick((n) => n + 1)}
                accounts={nativeAccounts}
                balanceAccounts={balanceAccounts}
                setAccounts={setPublicAccounts}
                key={sender + initialNetwork + String(sendNative)}
                wallet={account}
                hidden={hidden}
              />
            ) : sheet === "Gift cards" ? (
              <GiftCards
                close={() => show("")}
                history={giftDemos.filter((item) => item.owner === sender)}
                record={(item) =>
                  setGiftDemos((old) => [{ ...item, owner: sender }, ...old])
                }
              />
            ) : sheet === "Swap" && account ? (
              <Swap
                addresses={balanceAccounts}
                loadAddresses={async () => {
                  const { unlockNativeAccounts } =
                    await import("@treyl/chain/native");
                  setPublicAccounts(await unlockNativeAccounts(account));
                }}
                proceed={continueUSDC}
                key={sender}
                wallet={account}
                proof={(nonce) => bankProof(nonce, account)}
                task={task}
                busy={!!busy}
                clear={() => tell("")}
                refresh={() => tick((n) => n + 1)}
              />
            ) : sheet === "Forget wallet?" ? (
              <>
                <p>
                  Remove {short(sender)} from this browser? You’ll need your
                  passkey to return.
                </p>
                <details>
                  <summary>What changes?</summary>
                  <p>
                    Saved sign-in, name, tracked addresses and bill draft are
                    removed. Funds, passkey and transaction records stay intact.
                  </p>
                </details>
                <button className="pill" onClick={() => disconnect(true)}>
                  Forget wallet
                </button>
                <button onClick={() => open("")}>Cancel</button>
              </>
            ) : sheet === "Browser storage unavailable" ? null : sheet ===
              "Invalid payment link" ? (
              <p>
                Ask the sender for a new Treyl link. This one is outdated or
                invalid.
              </p>
            ) : sheet === "Add money" || sheet === "Cash out" ? (
              account && (
                <BankTransfer
                  bankSession={bankSession}
                  beforePayoutClose={beforePayoutClose}
                  proceed={continueUSDC}
                  initialUSDC={sheet === "Cash out" ? amount : ""}
                  close={() => open("")}
                  key={sender + sheet}
                  direction={sheet}
                  wallet={account}
                  accounts={nativeAccounts}
                  balanceAccounts={balanceAccounts}
                  setAccounts={setPublicAccounts}
                  block={(locked) => wait(locked ? "Working…" : "")}
                  refresh={() => tick((n) => n + 1)}
                />
              )
            ) : sheet === "Scan" ? (
              <Scan parseLink={parseScanLink} receive={() => open("Receive")} />
            ) : sheet === "Verify receipt" ? (
              <>
                <label>
                  Transaction digest
                  <input
                    value={digest}
                    onChange={(e) => {
                      setDigest(e.target.value);
                      setProof(undefined);
                    }}
                  />
                </label>
                <button
                  className="pill"
                  disabled={!!busy || !digest}
                  onClick={() =>
                    task("Verifying…", async () => {
                      const v = await receipt(digest);
                      if (v.Digest !== digest) throw Error("Digest mismatch");
                      setProof(v);
                    })
                  }
                >
                  Verify receipt
                </button>
                {proof && (
                  <>
                    <b className="success">
                      Verified · {paymentAmount(proof)}
                      {proof.Asset === "SUI" ? "" : " USDC"}
                    </b>
                    <p>
                      {short(proof.Sender)} → {short(proof.Recipient)}
                    </p>
                    <p>{new Date(proof.Timestamp).toLocaleString()}</p>
                  </>
                )}
              </>
            ) : sheet === "Payment confirmed" || sheet === "Check payment" ? (
              <>
                <TransferResult
                  state={
                    sheet === "Payment confirmed" ? "confirmed" : "waiting"
                  }
                  title={
                    sheet === "Payment confirmed"
                      ? "Transfer sent"
                      : "Checking payment"
                  }
                  amount={amount + " USDC"}
                  detail={"To " + short(to)}
                />
              </>
            ) : !sender || sheet === "Unlock wallet" ? (
              connect
            ) : sheet === "Send" ? (
              quote ? (
                <>
                  <b>${dollars(quote.amount)} USDC</b>
                  <p>To {quote.recipient}</p>

                  <p>
                    Real funds ·{" "}
                    {quote.fee === "0"
                      ? "No SUI fee"
                      : "Maximum fee " + Number(quote.fee) / 1e9 + " SUI"}
                  </p>
                  <button
                    disabled={!!busy}
                    className="pill lime"
                    onClick={() =>
                      task("Approve with your passkey…", () => pay(quote))
                    }
                  >
                    Sign and send
                  </button>
                  <button disabled={!!busy} onClick={() => setQuote(undefined)}>
                    Edit
                  </button>
                </>
              ) : (
                account && (
                  <SendForm
                    picker={sendPicker}
                    initialSui={sendNative && !paymentLink}
                    key={sender}
                    wallet={account}
                    amount={amount}
                    to={to}
                    setAmount={setAmount}
                    setTo={setTo}
                    busy={!!busy}
                    task={task}
                    review={review}
                    clear={() => tell("")}
                    paymentLink={paymentLink}
                    onConfirmed={(item) => {
                      remember(sender, item.Digest);
                      record((list) =>
                        [
                          item,
                          ...list.filter((r) => r.Digest !== item.Digest),
                        ].slice(0, 10),
                      );
                      choose("All");
                      tick((n) => n + 1);
                    }}
                  />
                )
              )
            ) : (
              <>
                {sheet === "Request" && (
                  <label>
                    Request in USDC
                    <input
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => {
                        copyState("");
                        setAmount(e.target.value);
                      }}
                      placeholder="0.00"
                    />
                  </label>
                )}
                {link ? (
                  <>
                    <div className="qr">
                      <QRCodeSVG size={194} value={link} />
                    </div>
                    <p>
                      Scan to pay.
                      {location.hostname === "localhost" &&
                        " Local links work on this device only."}
                    </p>
                    <button className="pill" onClick={() => copy(link)}>
                      Copy payment link <Copy size={18} />
                    </button>
                  </>
                ) : (
                  <p>Enter a positive amount with up to six decimal places.</p>
                )}
                <button onClick={() => copy(sender)}>
                  Copy address <Copy size={16} />
                </button>
              </>
            )}
            {msg && <p role="alert">{msg}</p>}
            {!(sheet === "Cash out" && busy === "Working…") && (
              <span role="status">{busy || copied}</span>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {curtain}
    </div>
  );
}
