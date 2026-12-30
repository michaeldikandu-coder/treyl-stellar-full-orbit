"use client";
import { motion, useReducedMotion } from "motion/react";
import {
  ArrowUpRight,
  ArrowDownLeft,
  UsersRound,
  QrCode,
  Utensils,
  ChevronRight,
  ChevronLeft,
} from "lucide-react";
import { useState } from "react";
export const actions = [
  ["Send", ArrowUpRight],
  ["Request", ArrowDownLeft],
  ["Together", UsersRound],
  ["Receive", QrCode],
] as const;
export function Brand() {
  return (
    <span className="brand">
      <svg width="36" height="36" viewBox="0 0 40 40" aria-hidden>
        <path
          fill="currentColor"
          d="M2 10h12V5l12-5v10h12l-5 10h-7v7q0 4 10 0l-4 11Q14 43 14 29v-9H2z"
        />
      </svg>
      treyl
    </span>
  );
}
export function useThemeCurtain(
  dark: boolean,
  change: (dark: boolean) => void,
) {
  const [stage, setStage] = useState<"closing" | "opening">();
  const closing = stage === "closing";
  function toggle() {
    if (stage) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      change(!dark);
    else setStage("closing");
  }
  const curtain = stage && (
    <div
      className="themeCurtain"
      data-stage={stage}
      data-tone={(closing ? !dark : dark) ? "ink" : "ivory"}
      aria-hidden="true"
    >
      {[-1, 1].map((side) => (
        <motion.div
          key={side}
          className="curtainPanel"
          initial={{ x: side * 101 + "%" }}
          animate={{ x: closing ? "0%" : side * 101 + "%" }}
          transition={{
            duration: closing ? 0.34 : 0.44,
            delay: closing ? 0 : 0.09,
            ease: [0.65, 0, 0.25, 1],
          }}
          onAnimationComplete={
            side === 1
              ? () => {
                  if (closing) {
                    change(!dark);
                    setStage("opening");
                  } else setStage(undefined);
                }
              : undefined
          }
        />
      ))}
      <motion.div
        className="curtainLogo"
        initial={{ opacity: 0, scale: 0.84 }}
        animate={{ opacity: closing ? 1 : 0, scale: closing ? 1 : 1.06 }}
        transition={{
          duration: closing ? 0.14 : 0.12,
          delay: closing ? 0.19 : 0,
        }}
      >
        <Brand />
      </motion.div>
    </div>
  );
  return { toggle, curtain };
}

function Face({ i }: { i: number }) {
  return (
    <svg className={"face f" + i} viewBox="0 0 100 100" aria-hidden>
      <circle
        cx="50"
        cy="50"
        r="48"
        fill="#fffdf6"
        stroke="#171812"
        strokeWidth="3"
      />
      <clipPath id={"head" + i}>
        <circle cx="50" cy="50" r="47" />
      </clipPath>
      <g
        clipPath={"url(#head" + i + ")"}
        stroke="#171812"
        strokeWidth="3"
        fill="#171812"
        strokeLinecap="round"
      >
        <path
          d="M6 102Q20 70 50 72T96 103"
          fill={i === 0 ? "#cefa45" : "#171812"}
        />
        {!i ? (
          <path d="M26 78Q-3 75 11 44Q3 19 25 16Q48 -7 62 13Q89 11 87 41Q105 82 65 79Z" />
        ) : null}
        <path
          d="M27 44Q24 20 52 21T77 50Q77 68 61 75L60 82Q46 94 34 78L36 66Q22 68 20 53Q18 43 27 44Z"
          fill={i === 1 ? "#cefa45" : "#fffdf6"}
        />
        <path
          d={
            i === 1
              ? "M24 48Q9 27 28 22Q21 8 42 12Q52 -5 65 13Q91 8 81 29Q84 40 64 31L47 37L37 28L34 49Z"
              : i === 2
                ? "M24 45L17 20L37 24L36 7L53 17L73 9L67 19L86 28L43 33L32 48Z"
                : "M22 42Q26 13 50 15T79 42L60 28Q55 41 22 42Z"
          }
        />
        <path fill="none" d="M47 47v3m18-4v3m-10 4 3 3-4 1m-8 4q7 10 17 0" />
        {i === 2 && <path d="M36 44h37l-3 10H59l-4-8-4 8H39Z" />}
      </g>
    </svg>
  );
}
export function Tour() {
  const [step, set] = useState(1);
  const reduced = useReducedMotion();
  return (
    <div className="tour">
      <div className="poster">
        <svg viewBox="0 0 540 520" aria-hidden className="doodles">
          <g fill="none" stroke="#171812" strokeWidth="3" strokeLinecap="round">
            <path
              strokeDasharray="6 10"
              d="M92 102Q460 -82 466 265T79 378Q-24 184 195 182T545 389"
            />
            <path d="M388 80l18 -25m-2 36 35 -12M114 416l-17 26m7 -37-33 12" />
            <path
              fill="#171812"
              d="M73 218q2 35 29 37-24 3-29 36-3-33-29-36 25-3 29-37ZM457 370q1 22 20 26-18 3-20 25-2-21-20-25 18-2 20-26Z"
            />
          </g>
        </svg>
        <div className="slip">
          <div className="flex items-center justify-between">
            <b>
              <Utensils size={18} /> Friday dinner
            </b>
            <small>Example</small>
          </div>
          <div className="share-ring">
            <svg viewBox="0 0 200 200" aria-hidden>
              {[0, 1, 2].map((n) => (
                <motion.circle
                  key={n}
                  cx="100"
                  cy="100"
                  r="87"
                  pathLength="360"
                  strokeDasharray="113 247"
                  strokeWidth="17"
                  transform={"rotate(" + (n * 120 - 87) + " 100 100)"}
                  fill="none"
                  animate={{ stroke: n <= step - 0.5 ? "#191a15" : "#e7e7dc" }}
                  transition={{ duration: reduced ? 0 : 0.35 }}
                />
              ))}
            </svg>
            <div>
              <strong>${step * 20}</strong>
              <span>of $60</span>
            </div>
          </div>
          <div className="split">
            <span>{step} of 3 shares</span>
            <b>$20 each</b>
          </div>
        </div>
        {[0, 1, 2].map((i) => (
          <Face i={i} key={i} />
        ))}{" "}
      </div>
      <div className="pager">
        <button
          aria-label="Previous example"
          onClick={() => set((step + 3) % 4)}
        >
          <ChevronLeft />
        </button>
        <div aria-live="polite">
          <b>
            {
              [
                "One shared bill",
                "Friends chip in",
                "One share left",
                "Dinner covered",
              ][step]
            }
          </b>
          <p>
            {
              [
                "Three shares of $20 each.",
                "One share covers a third of dinner.",
                "One more $20 payment to go.",
                "All three shares paid in this example.",
              ][step]
            }
          </p>
        </div>
        <button aria-label="Next example" onClick={() => set((step + 1) % 4)}>
          <ChevronRight />
        </button>
      </div>
    </div>
  );
}

export function Sprout() {
  return (
    <svg
      className="sprout"
      viewBox="0 0 180 160"
      fill="none"
      aria-hidden="true"
    >
      <g
        stroke="#191a14"
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M84 119q-3 16-25 22m47-20 17 16M57 88Q33 92 23 68m102 16q23 3 30-23" />
        <path
          fill="#191a14"
          d="M67 136q-31-4-16 11l18-4zm53-4q31-5 17 11l-19-5z"
        />
        <g transform="rotate(-13 90 80)">
          <ellipse cx="85" cy="83" rx="46" ry="48" fill="#191a14" />
          <circle cx="94" cy="83" r="46" fill="#fffef6" />
          <path d="M83 72v10m26-10v10m-24 11q11 16 24 0" strokeWidth="5" />
          <path
            fill="#191a14"
            d="M99 36q-26 2-24-24 19 0 24 24zm0 0q0-25 30-24-5 24-30 24z"
          />
        </g>
        <path
          fill="#fffef6"
          d="m25 70-8-1q-10-4-8-9 1-3 8-1-12-14-5-15l8 7q-5-18 3-15l6 17q7-9 10-3 1 6-10 17zM150 64l-8-12q-4-10 8-4 0-22 6-21 4 0 3 16 8-15 12-10 3 4-7 15 15-7 9 3l-14 12z"
        />
      </g>
      <path
        fill="#191a14"
        d="M38 9q0 14 13 15-12 2-13 16-2-14-14-16 12-1 14-15zm114 85q0 14 13 15-12 2-13 16-2-14-14-16 12-1 14-15z"
      />
    </svg>
  );
}
export function Friends() {
  return (
    <span className="friends" aria-hidden>
      {[0, 1, 2].map((i) => (
        <Face i={i} key={i} />
      ))}
    </span>
  );
}
export function Progress({
  amounts,
  total,
  paid,
}: {
  amounts: bigint[];
  total: bigint;
  paid: boolean;
}) {
  const reduced = useReducedMotion();
  let offset = 0;
  return (
    <svg
      className="progress"
      aria-hidden
      viewBox="0 0 120 120"
      fill="none"
      strokeWidth="11"
    >
      <circle stroke="var(--line)" cx="60" cy="60" r="52" />
      {(paid ? [total] : amounts).map((amount, i) => {
        const percent = Number((amount * 1000000n) / total) / 10000;
        const start = offset;
        offset += percent;
        return (
          <motion.circle
            key={paid ? "paid" : i}
            cx="60"
            cy="60"
            r="52"
            pathLength={100}
            transform="rotate(-90 60 60)"
            stroke={paid ? "var(--success)" : "var(--ink)"}
            strokeDashoffset={-start}
            initial={{ strokeDasharray: "0 100" }}
            animate={{
              strokeDasharray:
                Math.max(percent * (paid ? 1 : 0.97), 0) + " 100",
            }}
            transition={{ duration: reduced ? 0 : 0.36 }}
          />
        );
      })}
    </svg>
  );
}

export function CardStory({ profile }: { profile: () => void }) {
  const [single, setSingle] = useState(false);
  const reduced = useReducedMotion();
  return (
    <section className="cardStory" aria-labelledby="personal-card">
      <div className="cardStudio">
        <small>Interactive example</small>
        <motion.div
          className="samplePlastic"
          initial={false}
          whileInView={reduced ? {} : { y: [32, -5, 0], rotate: [-15, -4, -7] }}
          viewport={{ once: true, amount: 0.5 }}
          transition={{ duration: 0.85 }}
          whileHover={
            reduced
              ? {}
              : { rotate: 0, scale: 1.04, transition: { duration: 0.3 } }
          }
        >
          <Brand />
          <svg viewBox="0 0 400 240" aria-hidden="true">
            {Array.from({ length: 24 }, (_, i) => (
              <motion.path
                key={i}
                d={`M${100 + i * 8} 270 Q${480 - i * 12} 80 435 ${-60 + i * 10}`}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                initial={false}
                animate={{ pathLength: single ? 0.56 : 1 }}
                transition={{
                  duration: reduced ? 0 : 0.5,
                  delay: reduced ? 0 : i * 0.012,
                }}
              />
            ))}
          </svg>
          <b>{single ? "Single use" : "Reusable"}</b>
          <span>USDC / Sui</span>
        </motion.div>
        <div role="group" aria-label="Preview card type">
          {["Reusable", "Single use"].map((label, i) => (
            <button
              key={label}
              aria-pressed={single === !!i}
              onClick={() => setSingle(!!i)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <strong>02 / Personal cards</strong>
        <h2 id="personal-card">
          Your wallet.
          <br />
          <em>Your limits.</em>
        </h2>
        <p aria-live="polite">
          {single
            ? "Create a card for one Treyl checkout. After one payment, the card can’t be used again."
            : "Keep a card for regular Treyl checkouts. Set a spending limit, choose allowed merchants and freeze it when you like."}
        </p>
        <button className="pill" onClick={profile}>
          View cards in Profile <ArrowUpRight />
        </button>
        <small>
          Cards use real USDC at Treyl checkouts only. This preview uses no
          wallet funds.
        </small>
      </div>
    </section>
  );
}

export function ShareRequests({
  groups,
  recipient,
}: {
  groups: { count: number; value: string; url: string }[];
  recipient: string;
}) {
  const [note, notify] = useState("");
  return (
    <section className="panel billbox">
      <h3>Share payment links</h3>
      <p className="wrap">Each payment goes directly to {recipient}.</p>
      {groups.map(({ count, value, url }) => (
        <div key={url}>
          <b>
            {count} × ${value}
          </b>
          <button
            className="pill"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(url);
                notify("$" + value + " link copied");
              } catch {
                notify("Select and copy the link below.");
              }
            }}
          >
            Copy link · ${value}
          </button>
          <input
            aria-label={"Payment link for $" + value}
            value={url}
            readOnly
            onFocus={(e) => e.target.select()}
          />
        </div>
      ))}
      <small>
        Send each link to the number of people shown. Links can be paid multiple
        times. Check receipts before paying again. There’s no pooled balance or
        automatic refund.
      </small>
      {location.hostname === "localhost" && (
        <small>Local links only work on this device.</small>
      )}
      <span role="status">{note}</span>
    </section>
  );
}

export function WalletAccess({
  knownWallet,
  busy,
  host,
  access,
  clear,
}: {
  busy: boolean;
  host: string;
  knownWallet: boolean;
  access: (create: boolean, expected?: string) => void;
  clear: () => void;
}) {
  const [creating, create] = useState(false);
  const canCreate = !knownWallet;
  const enrolling = canCreate && creating;
  const local = host === "localhost";
  function switchMode(next: boolean) {
    clear();
    create(next);
  }
  return (
    <>
      <p>
        {enrolling
          ? "Already have a wallet? Use your original passkey."
          : "Use your original passkey for " + host + "."}
      </p>
      {local && <strong role="note">Local passkeys work only here.</strong>}
      {enrolling ? (
        <>
          <button disabled={busy} className="pill" onClick={() => access(true)}>
            Create my first wallet
          </button>
          <button disabled={busy} onClick={() => switchMode(false)}>
            Back to sign in
          </button>
        </>
      ) : (
        <>
          <button
            disabled={busy}
            className="pill lime"
            onClick={() => access(false)}
          >
            Use passkey
          </button>
          {canCreate && (
            <button
              disabled={busy}
              className="pill"
              onClick={() => switchMode(true)}
            >
              Create wallet
            </button>
          )}
        </>
      )}
    </>
  );
}
