"use client";

import { useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Search,
  ChevronRight,
  ShoppingBasket,
} from "lucide-react";
import { AssetIcon } from "./AssetIcon";

export function GiftCardsButton({ open }: { open: () => void }) {
  return (
    <button type="button" className="groupBanner giftEntry" onClick={open}>
      <div>
        <b>Gift cards</b>
        <p>
          Shop, play or listen.
          <br />
          Pay with USDC.
        </p>
        <span>
          Preview cards <ArrowUpRight size={16} />
        </span>
      </div>
      <svg
        aria-hidden="true"
        className="giftArt"
        viewBox="0 0 260 178"
        fill="#fffef6"
        stroke="#171812"
        strokeWidth="5"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <g transform="rotate(12 150 110)">
          <rect x="85" y="43" width="155" height="113" rx="18" />
          <path fill="#171812" d="M88 65h149v16H88z" />
          <path d="M201 134h20" />
        </g>
        <g transform="rotate(-11 110 104)">
          <path d="M108 65C25 67 48 -17 108 55C167 -17 191 64 108 65Z" />
          <path d="M77 40l26 19 32-19" fill="none" />
          <circle cx="108" cy="57" r="12" />
          <rect
            x="24"
            y="62"
            width="171"
            height="109"
            rx="19"
            fill="var(--lime)"
          />
          <path d="M54 64h21v105H54z" strokeWidth="4" />
          <path
            d="M109 101v8m45-8v8m-36 16q14 19 29 0"
            fill="none"
            strokeWidth="7"
          />
        </g>
        <path
          stroke="none"
          fill="var(--lime)"
          d="M210 0q0 25 24 25-24 0-24 25 0-25-24-25 24 0 24-25Z"
        />
        <path
          stroke="none"
          d="M22 28q0 19 18 19-18 0-18 19 0-19-18-19 18 0 18-19Z"
        />
      </svg>
    </button>
  );
}

const brands = [
  ["Grocery Bazaar", "Groceries", ""],
  ["Justrite", "Groceries", ""],
  ["Spar", "Groceries", ""],
  ["HealthPlus", "Wellness", ""],
  ["Samsung", "Electronics", ""],
  ["1st Mobile Dental Care", "Wellness", ""],
  ["BNatural MedSpa", "Beauty", ""],
  ["Amazon", "Shopping", "", "US"],
  ["Xbox", "Gaming", "", "US"],
  ["Spotify", "Music", "", "US"],
] as const;
type Brand = (typeof brands)[number];
export type GiftDemo = {
  owner: string;
  brand: Brand;
  value: string;
  price: string;
  time: number;
};
const categories = ["All", ...new Set(brands.map((b) => b[1]))];
function Mark({ brand }: { brand: Brand }) {
  return (
    <span aria-hidden className="giftMark">
      {brand[2] ? (
        <img alt="" src={"/gifts/" + brand[2]} />
      ) : (
        <ShoppingBasket size={22} color="#181914" />
      )}
    </span>
  );
}
function cost(amount: number, us: boolean) {
  const micros = BigInt(amount) * 1_000_000n;
  // Illustrative ₦1,500 per USDC, rounded to the nearest micro.
  const value = us ? micros : (micros + 750n) / 1500n;
  return (
    String(value / 1000000n) +
    "." +
    String(value % 1000000n)
      .padStart(6, "0")
      .replace(/0{1,4}$/, "") +
    " USDC"
  );
}
export function GiftCards({
  close,
  history,
  record,
}: {
  close: () => void;
  history: GiftDemo[];
  record: (item: Omit<GiftDemo, "owner">) => void;
}) {
  const [brand, choose] = useState<Brand>();
  const [past, showPast] = useState(false);
  const [category, filter] = useState("All");
  const [query, search] = useState("");
  const [index, select] = useState(0);
  const us = brand?.[3] === "US";
  const amounts = us ? [10, 25, 50, 100] : [1000, 5000];
  const face = (v: number) => (us ? "$" : "₦") + v.toLocaleString("en-US");
  const results = brands
    .filter(
      (b) =>
        (category === "All" || category === b[1]) &&
        b[0].toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => a[0].localeCompare(b[0]));
  const initial = (b: Brand) => b[0][0].replace(/\d/, "#");
  const letters = [...new Set(results.map(initial))];
  const open = (b: Brand) => {
    choose(b);
    select(0);
  };
  const back = () =>
    past ? showPast(false) : brand ? choose(undefined) : close();
  return (
    <section className="giftShop">
      <div className="giftHead">
        <button aria-label="Back" onClick={back}>
          <ArrowLeft size={21} />
        </button>
        <b>{past ? "Demo history" : "Gift cards"}</b>
        {!past && <button onClick={() => showPast(true)}>History</button>}
      </div>
      {past ? (
        <div className="giftScroll">
          {history.length === 0 ? (
            <p>No demo purchases yet.</p>
          ) : (
            <>
              <small>Preview only · No charges or codes</small>
              {history.map((item, i) => (
                <div key={item.time + "-" + i} className="giftRow">
                  <Mark brand={item.brand} />
                  <div>
                    {item.brand[0]} · {item.value}
                    <small>{new Date(item.time).toLocaleString()}</small>
                  </div>
                  <b>{item.price}</b>
                </div>
              ))}
            </>
          )}
        </div>
      ) : brand ? (
        <div className="giftScroll giftDetails" key="detail">
          <div className="giftHero">
            <Mark brand={brand} />
            <b>{brand[0]}</b>
          </div>
          <div className="giftBox">
            <small>Redeemable in</small>
            <b>{us ? "🇺🇸 United States" : "🇳🇬 Nigeria"} only</b>
          </div>
          <div className="giftBox">
            <small>Select an amount</small>
            <div className="giftAmounts">
              {amounts.map((v, i) => (
                <button
                  key={v}
                  aria-pressed={index === i}
                  onClick={() => select(i)}
                >
                  <b>{face(v)}</b>
                  <span>{cost(v, us)}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="giftFoot">
            <small>Sample prices · No charge or code</small>
            <div aria-live="polite">
              Total <AssetIcon asset="USDC" />
              <b>{cost(amounts[index], us)}</b>
            </div>
            <button
              className="pill"
              onClick={() => {
                record({
                  brand,
                  value: face(amounts[index]),
                  price: cost(amounts[index], us),
                  time: Date.now(),
                });
                choose(undefined);
                showPast(true);
              }}
            >
              Simulate purchase
            </button>
          </div>
        </div>
      ) : (
        <>
          <label className="giftSearch">
            <Search size={19} />
            <input
              type="search"
              aria-label="Search gift cards"
              placeholder="Search gift cards"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <div className="giftFilters">
            {categories.map((c) => (
              <button
                key={c}
                aria-pressed={category === c}
                onClick={() => filter(c)}
              >
                {c}
              </button>
            ))}
          </div>
          <div className="giftCatalog">
            <div className="giftScroll" key={category + ":" + query}>
              {category === "All" && !query.trim() && (
                <>
                  <small>Featured · Preview</small>
                  <div className="giftTiles">
                    {brands.slice(0, 5).map((b) => (
                      <button key={b[0]} onClick={() => open(b)}>
                        <Mark brand={b} />
                        {b[0]}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {!results.length && <p>No matching gift cards.</p>}
              {letters.map((l) => (
                <div key={l}>
                  <b className="giftLetter" tabIndex={-1} id={"gift-" + l}>
                    {l}
                  </b>
                  {results
                    .filter((b) => initial(b) === l)
                    .map((b) => (
                      <button
                        className="giftRow"
                        key={b[0]}
                        onClick={() => open(b)}
                      >
                        <Mark brand={b} />
                        {b[0]}
                        <ChevronRight size={16} />
                      </button>
                    ))}
                </div>
              ))}
            </div>
            <div className="giftIndex">
              {letters.map((l) => (
                <button
                  key={l}
                  aria-label={"Jump to " + l}
                  onClick={() => {
                    const el = document.getElementById("gift-" + l);
                    el?.focus({ preventScroll: true });
                    el?.scrollIntoView({ block: "start" });
                  }}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
