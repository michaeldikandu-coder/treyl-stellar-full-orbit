"use client";
import { useState, type ReactNode } from "react";
import {
  Copy,
  Share2,
  ScanLine,
  ArrowLeft,
  UserRound,
  CreditCard,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Sprout } from "@treyl/ui";
export function Profile({
  sender,
  go,
  open,
  children,
}: {
  sender: string;
  go: (n: string) => void;
  open: (n: string) => void;
  children: ReactNode;
}) {
  const key = "treyl.name." + sender;
  const [name, edit] = useState(() =>
    sender ? localStorage.getItem(key) || "" : "",
  );
  const [note, tell] = useState("");
  const link = location.origin + "/?network=mainnet&pay=" + sender;
  async function share(copy: boolean) {
    try {
      if (!copy && navigator.share) {
        await navigator.share({ url: link });
        return;
      }
      await navigator.clipboard.writeText(copy ? sender : link);
      tell(copy ? "Address copied" : "Link copied");
    } catch {
      tell("Could not share. Try again.");
    }
  }
  return (
    <div className="profile">
      <button onClick={() => go("Home")}>
        <ArrowLeft size={20} />
        <h2>You</h2>
      </button>
      <div className="identity">
        <Sprout />
        <div className="row">
          <small>Treyl profile</small>
          <span>{sender ? "Payment QR" : "Sui wallet"}</span>
        </div>
        <div className="row">
          <div>
            <h3>{name || "Your profile"}</h3>
            {sender ? (
              <small>
                {sender.slice(0, 7)}…{sender.slice(-6)}
              </small>
            ) : (
              <button onClick={() => open("Unlock wallet")}>
                Unlock wallet →
              </button>
            )}
          </div>
          {sender ? (
            <QRCodeSVG value={link} size={128} marginSize={4} />
          ) : (
            <UserRound size={74} />
          )}
        </div>
      </div>
      <div className="tools">
        <button onClick={() => (sender ? share(true) : open("Unlock wallet"))}>
          <Copy />
          Copy
        </button>
        <button onClick={() => (sender ? share(false) : open("Unlock wallet"))}>
          <Share2 />
          Share link
        </button>
        <button onClick={() => open("Scan")}>
          <ScanLine />
          Scan
        </button>
      </div>
      {note && <small role="status">{note}</small>}
      <section className="panel">
        <button className="line" onClick={() => go("Recovery")}>
          Check wallet recovery <span>→</span>
        </button>
        {sender && (
          <label>
            Display name on this device
            <input
              maxLength={26}
              value={name}
              onChange={(e) => {
                edit(e.target.value);
                localStorage.setItem(key, e.target.value);
              }}
            />
          </label>
        )}
        <button className="line" onClick={() => go("Cards")}>
          <CreditCard size={18} />
          Cards <small>Personal cards →</small>
        </button>
      </section>
      <section className="panel preferences">{children}</section>
    </div>
  );
}
