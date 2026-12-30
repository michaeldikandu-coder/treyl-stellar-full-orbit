import { DollarSign } from "lucide-react";
import type { Network } from "@treyl/chain/portfolio";

export function AssetIcon({ asset }: { asset: Network | "USDC" | "SUI" }) {
  return (
    <span className="assetIcon" data-asset={asset} aria-hidden>
      {asset === "USDC" ? (
        <>
          <DollarSign size={18} strokeWidth={2.4} />
          <svg
            viewBox="0 0 32 32"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <path d="M11 5a12 12 0 0 0 0 22M21 5a12 12 0 0 1 0 22" />
          </svg>
        </>
      ) : (
        <svg viewBox="0 0 32 32" fill="currentColor">
          {asset === "SUI" ? (
            <path
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinejoin="round"
              d="M16 3C12 9 6.5 15 6.5 19a9.5 9.5 0 0 0 19 0C25.5 15 20 9 16 3ZM12 9c-5 8 10 7 9 17"
            />
          ) : asset === "Ethereum" ? (
            <path d="M16 1 7 16l9 5 9-5Zm0 22-9-5 9 13 9-13Z" />
          ) : asset === "Base" ? (
            <path d="M4 4h24v24H4z" />
          ) : (
            <g fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="16" cy="16" r="10" />
              <path d="M2 21 30 7M2 25 30 11" />
            </g>
          )}
        </svg>
      )}
    </span>
  );
}
