"use client";
import { useState } from "react";

export function NetworkPay() {
  const [name, change] = useState("");
  const cleaned = name.trim().toLowerCase().replace(/^@/, "");
  const valid = /^[a-z0-9_]{1,32}$/.test(cleaned);
  return (
    <details className="networkPay">
      <summary>Pay from Sui or Monad</summary>
      <p>
        Enter a recipient’s payment ID. Choose an available source network on
        the hosted payment page. The recipient gets USDC on Stellar after
        conversion fees.
      </p>
      <label>
        Payment ID
        <input
          value={name}
          autoComplete="off"
          placeholder="@username"
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <small>
        Verify the name, network, fees and final amount there. These payments
        are separate from tracked requests.
      </small>
      {valid ? (
        <a
          target="_blank"
          rel="noopener noreferrer"
          className="pill"
          href={
            "https://klyro.usestakesync.xyz/pay/" +
            (cleaned.length === 12 ? "@" : "") +
            cleaned
          }
        >
          Review @{cleaned} ↗
        </a>
      ) : (
        name && <small role="alert">Use a valid payment ID.</small>
      )}
    </details>
  );
}
