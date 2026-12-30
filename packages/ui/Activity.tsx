"use client";
import { useEffect, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ScanLine,
} from "lucide-react";
import { historyPage, type Receipt, type HistoryPage } from "@treyl/sdk";
import { dollars } from "@treyl/chain";
import { formatSui } from "@treyl/chain/sui";
import {
  dayKey,
  shiftDay,
  activitySummary,
  type Period,
} from "./activityDates";

import {
  type ServiceRow,
  ServiceLine,
  timeline,
  directionOf,
} from "./ServiceHistory";
export {
  useServiceHistory,
  timeline,
  ServiceLine,
  directionOf,
} from "./ServiceHistory";
const presets = [
  "Today",
  "Yesterday",
  "7 days",
  "30 days",
  "All time",
] as const;
const coins = ["USDC", "SUI"] as const;
const directions = ["Sent", "Received"] as const;
const dateLabel = (key: string) =>
  new Date(key + "T12:00:00").toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const amount = (coin: Receipt["Asset"], n: bigint) =>
  (coin === "SUI" ? formatSui(n) : dollars(n)) + " " + coin;

type Props = {
  owner: string;
  initial?: HistoryPage;
  rows: Receipt[];
  services?: ServiceRow[];
  status: string;
  hidden: boolean;
  verify: (item?: Receipt) => void;
};

export function Activity({
  owner,
  initial,
  rows,
  services = [],
  status,
  hidden,
  verify,
}: Props) {
  const [today, setToday] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const check = () => setToday(dayKey(new Date()));
    const timer = setInterval(check, 30000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  const [period, select] = useState<(typeof presets)[number] | Period>(
    "All time",
  );
  const range =
    typeof period === "string"
      ? {
          start:
            period === "All time"
              ? ""
              : shiftDay(
                  today,
                  period === "Yesterday"
                    ? -1
                    : period === "7 days"
                      ? -6
                      : period === "30 days"
                        ? -29
                        : 0,
                ),
          end: period === "Yesterday" ? shiftDay(today, -1) : today,
        }
      : period;
  const [asset, setAsset] = useState<"All" | Receipt["Asset"]>("All");
  const [direction, setDirection] = useState<
    "All" | (typeof directions)[number]
  >("All");
  const [calendar, show] = useState(false);
  const [anchor, setAnchor] = useState("");
  const end = anchor || range.end;
  const [offset, setOffset] = useState(0);
  const visibleEnd = shiftDay(end, -offset);
  const visibleStart = shiftDay(visibleEnd, -6);
  const month = new Intl.DateTimeFormat(undefined, {
    month: "short",
    year: "numeric",
  });
  const weekLabel = month.formatRange(
    new Date(visibleStart + "T12:00:00"),
    new Date(visibleEnd + "T12:00:00"),
  );
  const strip = useRef<HTMLDivElement>(null);
  const dates = Array.from({ length: 35 }, (_, i) => shiftDay(end, i - 34));
  useEffect(() => {
    const el = strip.current;
    if (el) el.scrollTo({ left: el.scrollWidth, behavior: "instant" });
    setOffset(0);
  }, [end]);
  function pageWeek(step: number) {
    const key = shiftDay(visibleEnd, step);
    const target = key > today ? today : key;
    if (target === end)
      strip.current?.scrollTo({ left: strip.current.scrollWidth });
    else setAnchor(target);
  }
  function choose(next: typeof period, keepPosition = false) {
    if (!keepPosition && strip.current)
      strip.current.scrollTo({ left: strip.current.scrollWidth });
    select(next);
    setAnchor("");
    show(false);
    setLimit((n) => Math.max(n, loaded.length + 4));
    setError(false);
  }
  const [loaded, append] = useState<HistoryPage[]>([]);
  const [limit, setLimit] = useState(4);
  const [error, setError] = useState(false);
  const tail = loaded.at(-1) ?? initial;
  const cursor = tail?.before;
  const more =
    !!cursor &&
    (!range.start ||
      !tail?.oldest ||
      dayKey(new Date(tail.oldest)) >= range.start);
  const loading = more && !error && loaded.length < limit;
  useEffect(() => {
    if (!loading || !cursor) return;
    const controller = new AbortController();
    historyPage(owner, cursor, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        if (
          page.before &&
          (page.before === initial?.before ||
            loaded.some((p) => p.before === page.before))
        ) {
          setError(true);
          return;
        }
        append((prev) => [...prev, page]);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [loading, cursor, owner, initial, loaded]);
  const { matches, days, totals } = activitySummary(
    [...rows, ...loaded.flatMap((p) => p.rows)],
    owner,
    range,
    asset,
  );
  const visible = timeline(
    matches,
    services.filter((r) => {
      if (
        asset !== "All" &&
        r.Asset !== asset &&
        !r.output?.endsWith(" " + asset)
      )
        return false;
      const date = dayKey(new Date(r.Timestamp));
      days.add(date);
      return date >= range.start && date <= range.end;
    }),
  ).filter((r) => direction === "All" || direction === directionOf(r, owner));
  const title = !range.start
    ? "All time"
    : range.start === range.end
      ? dateLabel(range.end)
      : dateLabel(range.start) + " – " + dateLabel(range.end);
  return (
    <div className="activityView">
      <section className="panel timePanel" aria-label="Activity filters">
        <div className="timeHeading">
          <h3>{title}</h3>
          <button
            aria-label="Choose dates"
            aria-expanded={calendar}
            onClick={() => show(!calendar)}
          >
            <CalendarDays size={19} />
          </button>
        </div>
        {calendar && (
          <form
            className="timeRange"
            onKeyDown={(e) => {
              if (e.key === "Escape") show(false);
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const start = String(data.get("start")),
                finish = String(data.get("end") || start);
              choose({
                start: start < finish ? start : finish,
                end: start < finish ? finish : start,
              });
            }}
          >
            <label>
              From
              <input
                name="start"
                type="date"
                required
                max={today}
                defaultValue={range.start || today}
              />
            </label>
            <label>
              To (optional)
              <input name="end" type="date" max={today} />
            </label>
            <button className="pill">Apply dates</button>
          </form>
        )}
        <div className="timeOptions">
          {presets.map((p) => (
            <button
              key={p}
              aria-pressed={p === period}
              onClick={() => choose(p)}
            >
              {p}
            </button>
          ))}
        </div>
        <div className="weekHead">
          <button aria-label="Previous week" onClick={() => pageWeek(-7)}>
            <ChevronLeft size={18} />
          </button>
          <b>{weekLabel}</b>
          <button
            aria-label="Next week"
            disabled={visibleEnd >= today}
            onClick={() => pageWeek(7)}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <div
          className="dayWheel"
          ref={strip}
          onScroll={({ currentTarget: el }) => {
            if (el.clientWidth)
              setOffset(
                Math.max(
                  0,
                  Math.min(
                    28,
                    Math.round(
                      ((el.scrollWidth - el.clientWidth - el.scrollLeft) * 7) /
                        el.clientWidth,
                    ),
                  ),
                ),
              );
          }}
          role="group"
          aria-label="Choose a day"
        >
          {dates.map((key, i) => {
            const day = new Date(key + "T12:00:00");
            return (
              <button
                key={key}
                tabIndex={key === visibleEnd ? 0 : -1}
                aria-label={dateLabel(key)}
                aria-current={key === today ? "date" : undefined}
                aria-pressed={
                  !!range.start && key >= range.start && key <= range.end
                }
                onKeyDown={(e) => {
                  const step =
                    e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
                  if (step) {
                    e.preventDefault();
                    (
                      strip.current?.children[i + step] as
                        HTMLElement | undefined
                    )?.focus();
                  }
                }}
                onClick={() => {
                  choose({ start: key, end: key }, true);
                  setAnchor(end);
                }}
              >
                <span>
                  {day
                    .toLocaleDateString(undefined, { weekday: "short" })
                    .slice(0, 2)}
                </span>
                <b>{day.getDate()}</b>
                <i data-active={days.has(key)} />
              </button>
            );
          })}
        </div>
        <div className="timeAssets" role="group" aria-label="Asset">
          {(["All", ...coins] as const).map((c) => (
            <button
              key={c}
              aria-pressed={asset === c}
              onClick={() => setAsset(c)}
            >
              {c === "All" ? "All assets" : c}
            </button>
          ))}
        </div>
        <div className="timeTotals" aria-live="polite">
          {directions.map((d) => (
            <div key={d}>
              <span>
                {d === "Sent" ? (
                  <ArrowUpRight size={15} />
                ) : (
                  <ArrowDownLeft size={15} />
                )}
                {d}
              </span>
              {coins
                .filter((c) => asset === "All" || asset === c)
                .map((c) => (
                  <b key={c}>
                    {hidden
                      ? "••••"
                      : !initial && !matches.length
                        ? "—"
                        : amount(c, totals[d][c])}
                  </b>
                ))}
            </div>
          ))}
        </div>
        {(more || status) && (
          <small>
            {loading
              ? "Checking older transfers…"
              : "Totals cover loaded transfers only."}
          </small>
        )}
      </section>
      <section className="panel transferList">
        <div className="timeHeading">
          <h3>Transfers</h3>
          <button onClick={() => verify()}>
            <ScanLine size={17} />
            Verify receipt
          </button>
        </div>
        <div className="activityTabs" role="group" aria-label="Direction">
          {(["All", ...directions] as const).map((d) => (
            <button
              key={d}
              aria-pressed={d === direction}
              onClick={() => setDirection(d)}
            >
              {d}
            </button>
          ))}
        </div>
        {status && <p role="status">{status}</p>}
        {!visible.length && !status && !loading && (
          <p className="noTransfers">
            {more ? "No matches in loaded history." : "No matching transfers."}
          </p>
        )}
        {visible.map((r, i) => {
          if ("Kind" in r) {
            const date = dayKey(new Date(r.Timestamp));
            return (
              <div key={r.ID}>
                {(!i ||
                  dayKey(new Date(visible[i - 1].Timestamp)) !== date) && (
                  <h4>{date === today ? "Today" : dateLabel(date)}</h4>
                )}
                <ServiceLine row={r} hidden={hidden} />
              </div>
            );
          }
          const sent = r.Sender === owner,
            peer = sent ? r.Recipient : r.Sender;
          const day = dayKey(new Date(r.Timestamp));
          return (
            <div key={r.Digest}>
              {(!i || dayKey(new Date(visible[i - 1].Timestamp)) !== day) && (
                <h4>{day === today ? "Today" : dateLabel(day)}</h4>
              )}
              <button className="line" onClick={() => verify(r)}>
                {sent ? (
                  <ArrowUpRight size={19} />
                ) : (
                  <ArrowDownLeft size={19} />
                )}
                <span>
                  {peer.slice(0, 7)}…{peer.slice(-5)}
                  <small>
                    {new Date(r.Timestamp).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </small>
                </span>
                <b>
                  {hidden
                    ? "••••"
                    : (sent ? "−" : "+") + amount(r.Asset, BigInt(r.Amount))}
                </b>
              </button>
            </div>
          );
        })}
        {more && (
          <button
            className="pill"
            disabled={loading}
            onClick={() => {
              setError(false);
              setLimit(loaded.length + 4);
            }}
          >
            {loading
              ? "Loading…"
              : error
                ? "Retry older transfers"
                : "Load older transfers"}
          </button>
        )}
      </section>
    </div>
  );
}
