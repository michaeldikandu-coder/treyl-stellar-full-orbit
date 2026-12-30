"use client";

import { useId, useRef, useState, useEffect } from "react";
import { Check, ChevronDown, Search, X, Landmark } from "lucide-react";

export type Bank = {
  Code: string;
  Name: string;
  BankCode?: string;
  BankName?: string;
};
const popular = ["100004", "100033", "090405", "090267"];
const merchants = ["060002", "501", "060004", "502"];
const icons = new Set(
  "044 023 063 050 060002 214 070 011 501 060004 058 030 301 082 090267 090405 100004 100033 100039 076 101 502 090286 039 068 232 100 032 033 215 035 057".split(
    " ",
  ),
);
const aliases: Record<string, string[]> = {
  "100004": ["paycom", "opera pay"],
  "100033": ["palm pay"],
  "090405": ["monie point", "teamapt"],
  "090267": ["kuda mfb"],
  "058": ["gtb", "gtbank", "gtco"],
  "033": ["uba"],
  "011": ["fbn", "firstbank"],
  "035": ["alat"],
  "214": ["first city monument bank"],
  "039": ["ibtc"],
  "068": ["scb"],
  "502": ["rmb"],
  "100039": ["titan"],
  "090286": ["safehaven"],
  "060004": ["greenwich bank"],
};
export const bankName = (b: Bank) =>
  (b.Name || b.BankName || "").replace(/^Ecobank Bank$/i, "Ecobank");
const compact = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]/g, "");
export function bankOptions(banks: Bank[], query: string) {
  const term = compact(query);
  const rows = banks
    .map((b) => ({
      code: b.Code || b.BankCode || "",
      name: bankName(b),
    }))
    .filter((b) => b.code && b.name);
  const matches = rows
    .map((row) => {
      const terms = [row.name, row.code, ...(aliases[row.code] ?? [])].map(
        compact,
      );
      const rank = terms.includes(term)
        ? 0
        : terms.some((v) => v.startsWith(term))
          ? 1
          : terms.some((v) => v.includes(term))
            ? 2
            : 3;
      return { ...row, rank };
    })
    .filter((row) => !query.trim() || (term && row.rank < 3))
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  if (query.trim())
    return [
      {
        title: matches.length === 1 ? "1 result" : matches.length + " results",
        rows: matches,
      },
    ];
  const merchant = (row: (typeof matches)[number]) =>
    merchants.includes(row.code) || /merchant bank/i.test(row.name);
  return [
    {
      title: "Popular payment apps",
      rows: matches
        .filter((r) => popular.includes(r.code))
        .sort((a, b) => popular.indexOf(a.code) - popular.indexOf(b.code)),
    },
    {
      title: "Banks",
      rows: matches.filter((r) => !popular.includes(r.code) && !merchant(r)),
    },
    { title: "Merchant banks", rows: matches.filter(merchant) },
  ].filter((g) => g.rows.length);
}
function Logo({ code }: { code: string }) {
  const [broken, fail] = useState(false);
  return icons.has(code) && !broken ? (
    <img
      alt=""
      width={32}
      height={32}
      src={"/banks/" + code + ".png"}
      onError={() => fail(true)}
    />
  ) : (
    <Landmark size={22} aria-hidden />
  );
}

export function BankPicker({
  banks,
  value,
  onChange,
}: {
  banks: Bank[];
  value: string;
  onChange: (code: string) => void;
}) {
  const id = useId(),
    input = useRef<HTMLInputElement>(null),
    list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false),
    [query, search] = useState(""),
    [active, move] = useState(-1);
  const groups = bankOptions(banks, query),
    rows = groups.flatMap((g) => g.rows);
  const selected = banks.find((b) => (b.Code || b.BankCode) === value);
  const current = rows[active];
  const shortcuts = [...popular, "058", "044"]
    .map((code) => banks.find((b) => (b.Code || b.BankCode) === code))
    .filter((v): v is Bank => !!v);
  function close() {
    setOpen(false);
    search("");
    move(-1);
  }
  function choose(code: string) {
    onChange(code);
    close();
    input.current?.focus();
  }
  function change(text: string) {
    setOpen(true);
    search(text);
    move(text.trim() ? 0 : -1);
    if (list.current) list.current.scrollTop = 0;
  }
  useEffect(() => {
    if (open) input.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  useEffect(() => {
    if (open && current)
      document
        .getElementById(id + "-" + current.code)
        ?.scrollIntoView({ block: "nearest" });
  }, [open, current?.code, id]);
  return (
    <div
      className="bankPicker"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <label htmlFor={id}>Pay to</label>
      <div className="bankField">
        {open || !selected ? (
          <Search size={19} aria-hidden />
        ) : (
          <Logo key={value} code={value} />
        )}
        <input
          ref={input}
          id={id}
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? id + "-list" : undefined}
          aria-activedescendant={
            open && current ? id + "-" + current.code : undefined
          }
          placeholder={open ? "Search name or bank code" : "Search banks"}
          value={open ? query : selected ? bankName(selected) : ""}
          onClick={() => {
            if (!open) change("");
          }}
          onChange={(e) => change(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            if (e.key === "Escape" && open) {
              e.preventDefault();
              close();
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              move(
                e.key === "ArrowDown"
                  ? Math.min(active + 1, rows.length - 1)
                  : active < 0
                    ? rows.length - 1
                    : Math.max(0, active - 1),
              );
            }
            if (e.key === "Enter") {
              e.preventDefault();
              if (!open) change("");
              else if (current) choose(current.code);
            }
            if (e.key === "Tab") close();
          }}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label={
            open
              ? query
                ? "Clear bank search"
                : "Close bank list"
              : "Show bank list"
          }
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (open && !query) close();
            else change("");
            input.current?.focus();
          }}
        >
          {open ? <X size={18} /> : <ChevronDown size={18} />}
        </button>
      </div>
      {!open && shortcuts.length > 0 && (
        <div className="bankTiles">
          {shortcuts.map((b) => {
            const code = b.Code || b.BankCode!;
            const name = (
              {
                "100004": "OPay",
                "100033": "PalmPay",
                "090405": "Moniepoint",
                "090267": "Kuda",
                "058": "GTBank",
                "044": "Access Bank",
              } as Record<string, string>
            )[code];
            return (
              <button
                type="button"
                key={code}
                aria-pressed={value === code}
                onClick={() => onChange(code)}
              >
                <Logo code={code} />
                {name}
              </button>
            );
          })}
        </div>
      )}
      {open && (
        <div
          className="bankResults"
          ref={list}
          id={id + "-list"}
          role="listbox"
          aria-label="Banks"
        >
          {groups.map((group) => (
            <div role="group" aria-label={group.title} key={group.title}>
              <div className="bankHeading">{group.title}</div>
              <div
                className={
                  group.title === "Popular payment apps"
                    ? "bankFavorites"
                    : undefined
                }
              >
                {group.rows.map((row) => (
                  <div
                    key={row.code}
                    id={id + "-" + row.code}
                    role="option"
                    aria-selected={row.code === value}
                    data-highlight={current?.code === row.code}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(row.code)}
                  >
                    <Logo code={row.code} />
                    <span>
                      {popular.includes(row.code) && !query.trim()
                        ? row.name.replace(/ (Microfinance Bank|MFB)$/i, "")
                        : row.name}
                    </span>
                    {group.title !== "Popular payment apps" && (
                      <small aria-hidden="true" className="bankCode">
                        {row.code}
                      </small>
                    )}
                    {row.code === value && <Check size={15} aria-hidden />}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!rows.length && (
            <div className="bankEmpty" role="status">
              No matching bank. Try a shorter name or bank code.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
