"use client";
import { useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ArrowUp,
  ChevronRight,
  ChevronDown,
  UsersRound,
  CreditCard,
  Moon,
  Sun,
  Plus,
  Link2,
  ReceiptText,
  Send,
} from "lucide-react";
import {
  motion,
  useScroll,
  useTransform,
  useMotionValueEvent,
  useReducedMotion,
} from "motion/react";
import { Brand, CardStory, Sprout, Tour } from "./index";

const sections = [
  ["wallet", "Wallet"],
  ["cards", "Cards"],
  ["together", "Split a bill"],
  ["questions", "FAQ"],
] as const;
const examples = [
  [
    Link2,
    "Request",
    "Payment link",
    "From",
    "Ada",
    "Ada shares a link for your part of dinner. Open it to see who you’re paying.",
    "Open dinner link",
  ],
  [
    Send,
    "Send",
    "Review payment",
    "To",
    "Ada",
    "Check Ada’s address and your $20 share before signing with your passkey.",
    "Sign example payment",
  ],
  [
    ReceiptText,
    "Receipt",
    "Payment receipt",
    "Paid to",
    "Ada",
    "Your example balance drops by 20 USDC. Find the payment in Activity to check the details.",
    "Replay example",
  ],
] as const;
const questions = [
  [
    "How do I get started?",
    "Choose Get started and follow your device’s prompts to create or use a passkey. You can try the examples here before opening your wallet.",
  ],
  [
    "How does splitting a bill work?",
    "Choose Together, enter the total and set the number of shares. Send each person a link. Each share goes directly to the recipient.",
  ],
  [
    "What can I spend?",
    "You can send USDC held in your Sui wallet. Other tracked wallets and the estimated value of SUI are for reference. They aren’t converted automatically.",
  ],
  [
    "Do I need SUI to send USDC?",
    "Yes. Your recipient gets USDC and the network fee is paid separately in SUI. Keep some SUI in your wallet for fees.",
  ],
  [
    "Where can I use my card?",
    "Personal cards work at Treyl checkouts. You can manage spending limits and freeze a card in Profile.",
  ],
];
function WalletDemo({ explore }: { explore: () => void }) {
  const track = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({
    target: track,
    offset: ["start start", "end end"],
  });
  const rotateY = useTransform(scrollYProgress, [0, 0.48, 1], [-22, 0, 19]);
  const rotateX = useTransform(scrollYProgress, [0, 0.48, 1], [9, 0, -6]);
  const rotateZ = useTransform(scrollYProgress, [0, 0.48, 1], [-4, 0, 4]);
  const lift = useTransform(scrollYProgress, [0, 0.48, 1], [0, 42, 16]);
  const progress = useTransform(scrollYProgress, [0, 1], [0.04, 1]);
  const lastStep = useRef(0);
  useMotionValueEvent(scrollYProgress, "change", (value) => {
    if (
      reduced ||
      !track.current ||
      getComputedStyle(track.current).getPropertyValue("--pinned").trim() !==
        "1"
    )
      return;
    const step = value < 0.3 ? 0 : value < 0.71 ? 1 : 2;
    if (lastStep.current !== step) {
      lastStep.current = step;
      set(step);
    }
  });

  const [selected, set] = useState(0);
  const [Icon, , title, label, name, description, next] = examples[selected];
  return (
    <section id="wallet" tabIndex={-1} ref={track}>
      <div className="demoPin">
        <div className="demoScene cardStory">
          <div className="demoCopy">
            <strong>01 / Wallet walkthrough</strong>
            <h2>
              From request <br />
              to <em>receipt.</em>
            </h2>
            <p>
              Follow a 20 USDC dinner payment.{" "}
              <span className="scrollHint">Scroll or </span>
              <span className="controlHint">
                use the phone controls to try each step.
              </span>
            </p>
            <button className="pill" onClick={explore}>
              Explore payments <ArrowUpRight size={18} />
            </button>
          </div>
          <div className="demoStage">
            <motion.div
              className="demoPhone"
              style={{ rotateY, rotateX, rotateZ }}
            >
              <div className="demoWallet">
                <div className="speaker" aria-hidden="true" />
                <div className="row">
                  <Brand />
                  <small>Demo · No real funds</small>
                </div>
                <div className="demoBalance">
                  Available balance
                  <strong>
                    {selected === 2 ? "105.00" : "125.00"} <span>USDC</span>
                  </strong>
                  <Sprout />
                </div>
                <div
                  className="demoControls"
                  role="group"
                  aria-label="Explore wallet examples"
                >
                  {examples.map(([Symbol, action], i) => (
                    <button
                      key={action}
                      aria-pressed={selected === i}
                      onClick={() => set(i)}
                    >
                      <Symbol size={18} />
                      {action}
                    </button>
                  ))}
                </div>
                <div aria-live="polite">
                  <motion.div
                    key={selected}
                    className="demoDetail"
                    style={{ z: lift }}
                  >
                    <b>
                      <Icon size={18} />
                      {title}
                    </b>
                    <div className="row">
                      {label}
                      <strong>{name}</strong>
                    </div>
                    <div className="row">
                      Amount<strong>20.00 USDC</strong>
                    </div>
                    <small>{description}</small>
                  </motion.div>
                </div>
                <button
                  className="demoNext"
                  onClick={() => set((selected + 1) % examples.length)}
                >
                  {next} <ArrowRight size={16} />
                </button>
              </div>
            </motion.div>
          </div>
          <motion.div
            aria-hidden
            className="sceneProgress"
            style={{ scaleX: progress }}
          />
        </div>
      </div>
    </section>
  );
}
type Props = {
  dark: boolean;
  mode: () => void;
  go: (tab: string) => void;
  connected: boolean;
  start: () => void;
  verify: () => void;
};
export function Landing({ dark, mode, go, connected, start, verify }: Props) {
  const { scrollY } = useScroll();
  const [bar, setBar] = useState<"top" | "floating" | "hidden">("top");
  const pivot = useRef(0);
  const drift = useTransform(scrollY, [0, 600], [0, 125]);
  const spread = useTransform(scrollY, [0, 600], [1, 1.17]);
  const fade = useTransform(scrollY, [0, 400], [1, 0]);
  const [menu, setMenu] = useState(false);
  const [panel, showPanel] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const reduced = useReducedMotion();
  useMotionValueEvent(scrollY, "change", (y) => {
    const delta = y - pivot.current;
    if (y <= 16) {
      pivot.current = 0;
      setBar("top");
    } else if (Math.abs(delta) >= 10) {
      pivot.current = y;
      setBar(y > 300 && delta > 0 && !menu && !panel ? "hidden" : "floating");
    }
  });
  function jump(id: string) {
    showPanel(false);
    setMenu(false);
    const target = document.getElementById(id);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ behavior: reduced ? "instant" : "smooth" });
  }
  const links = sections.map(([id, name]) => (
    <a
      key={id}
      href={"#" + id}
      onClick={(e) => {
        e.preventDefault();
        jump(id);
      }}
    >
      {name}
    </a>
  ));
  const begin = (
    <button className="pill lime" onClick={start}>
      {connected ? "Go to wallet" : "Get started"}
      <ArrowRight size={20} />
    </button>
  );
  return (
    <div className="landingPage" id="top" tabIndex={-1}>
      <header
        data-bar={bar}
        onFocus={() => {
          if (bar === "hidden") setBar("floating");
        }}
        onKeyDown={(e) => {
          if (panel && e.key === "Escape") {
            showPanel(false);
            trigger.current?.focus();
          } else if (menu && e.key === "Escape") {
            setMenu(false);
            toggle.current?.focus();
          }
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false);
        }}
      >
        <button aria-label="Treyl home" onClick={() => jump("top")}>
          <Brand />
        </button>
        <div className="row">
          <button aria-label="Toggle theme" onClick={mode}>
            {dark ? <Sun /> : <Moon />}
          </button>
          <button className="pill launch" onClick={() => go("Home")}>
            Open wallet <ArrowUpRight size={18} />
          </button>
          <button
            className="menuButton"
            ref={toggle}
            aria-label="Menu"
            aria-expanded={menu}
            aria-controls="siteLinks"
            onClick={() => setMenu(!menu)}
          >
            <span aria-hidden="true" className="menuLines" />
          </button>
        </div>
        <div
          role="navigation"
          aria-label="Product"
          id="siteLinks"
          data-open={menu}
        >
          <div className="desktopNav">
            <div
              className="productDrop"
              onMouseEnter={() => {
                if (matchMedia("(hover:hover)").matches) showPanel(true);
              }}
              onMouseLeave={(e) => {
                if (
                  document.activeElement === trigger.current ||
                  !e.currentTarget.contains(document.activeElement)
                )
                  showPanel(false);
              }}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget))
                  showPanel(false);
              }}
            >
              <button
                ref={trigger}
                aria-expanded={panel}
                aria-controls="paymentLinks"
                onClick={(e) =>
                  showPanel(
                    e.detail && matchMedia("(hover:hover)").matches
                      ? true
                      : !panel,
                  )
                }
              >
                Payments <ChevronDown size={15} />
              </button>
              <div id="paymentLinks" hidden={!panel}>
                <button onClick={() => jump("wallet")}>
                  <Send />
                  <span>
                    Send & request<small>Try the example wallet</small>
                  </span>
                </button>
                <button onClick={() => jump("together")}>
                  <UsersRound />
                  <span>
                    Split a bill<small>See how shares work</small>
                  </span>
                </button>
                <button
                  onClick={() => {
                    showPanel(false);
                    verify();
                  }}
                >
                  <ReceiptText />
                  <span>
                    Verify receipt<small>Check a transaction ID</small>
                  </span>
                </button>
              </div>
            </div>
            {links[1]}
            {links[3]}
          </div>
          <div className="mobileLinks">
            {links}
            <button
              onClick={() => {
                setMenu(false);
                verify();
              }}
            >
              Verify receipt <ArrowRight />
            </button>
          </div>
        </div>
      </header>
      <main>
        <div className="hero">
          <motion.div
            aria-hidden="true"
            className="orbit"
            style={{ y: drift, scale: spread, opacity: fade }}
          >
            <div className="seed">
              <Sprout />
            </div>
            <div className="flight">
              <Send fill="#c4afff" strokeWidth={1.4} />
            </div>
            <div className="heroCard">
              <Brand />
              <CreditCard />
              <b>•••• 2048</b>
            </div>
            <div className="coin">$</div>
            <div className="coin second">$</div>
            <i>✦</i>
            <i>✦</i>
            <i>✦</i>
          </motion.div>
          <section>
            <div className="eyebrow">
              <span>✳</span> Personal USDC wallet
            </div>
            <h1>
              Pay your way.
              <br />
              Or <em>together.</em>
            </h1>
            <p>
              Send USDC, split dinner with friends, and set spending limits on
              your own Treyl cards.
            </p>
            <div className="row">
              {begin}
              <button onClick={() => jump("wallet")}>
                See how it works <ChevronRight size={18} />
              </button>
            </div>
          </section>
        </div>
        <WalletDemo explore={() => go("Pay")} />
        <div id="cards" tabIndex={-1}>
          <CardStory profile={() => go("Profile")} />
        </div>
        <section id="together" tabIndex={-1} className="cardStory walk">
          <div>
            <strong>03 / Together</strong>
            <h2>
              One bill.
              <br />
              <em>Three friends.</em>
            </h2>
            <p>
              Split a $60 dinner into three $20 shares. Each friend gets a link
              to pay the restaurant directly.
            </p>
            <button className="pill" onClick={() => go("Together")}>
              Split a bill <ArrowUpRight size={18} />
            </button>
          </div>
          <Tour />
        </section>
        <section id="questions" tabIndex={-1} className="cardStory faq">
          <h2>
            Common
            <br />
            <em>questions.</em>
          </h2>
          <div>
            {questions.map(([q, a]) => (
              <details key={q}>
                <summary>
                  {q}
                  <Plus size={20} />
                </summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </section>
        <section className="closing">
          <h2>
            Ready to <em>try Treyl?</em>
          </h2>
          {begin}
          <Sprout />
        </section>
      </main>
      <footer>
        <div>
          <Brand />
          <p>A personal wallet for USDC.</p>
        </div>
        <div>
          <strong>Product</strong>
          {links}
        </div>
        <div>
          <strong>Wallet</strong>
          <button onClick={() => go("Home")}>My wallet</button>
          <button onClick={() => go("Together")}>Split a bill</button>
          <button onClick={() => go("Profile")}>Personal cards</button>
        </div>
        <div>
          <strong>Tools</strong>
          <button onClick={verify}>Verify receipt</button>
          <button onClick={() => go("Activity")}>Activity</button>
        </div>
        <div className="row">
          <small>© {new Date().getFullYear()} Treyl</small>
          <button onClick={() => jump("top")}>
            Back to top <ArrowUp size={16} />
          </button>
        </div>
      </footer>
    </div>
  );
}
