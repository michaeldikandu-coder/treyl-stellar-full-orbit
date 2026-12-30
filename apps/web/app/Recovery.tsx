"use client";
import { useState } from "react";
import { Fingerprint } from "lucide-react";
import { checkBackup } from "./passkey";

export function Recovery({ sender }: { sender: string }) {
  const [address, setAddress] = useState(
    () => sender || location.hash.match(/^#(0x[a-f0-9]{64})$/)?.[1] || "",
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function verify() {
    setBusy(true);
    setMessage("");
    try {
      const state = await checkBackup(address);
      setMessage(
        "Address matched. " +
          {
            backed:
              "Your passkey provider reports a backup. Test access on another device before funding.",
            eligible:
              "Backup is supported but currently unconfirmed. Check sync in your passkey manager before funding.",
            device:
              "This passkey is device-bound. Keep the original device safe. Avoid funding this address as your only publisher.",
          }[state],
      );
    } catch (e) {
      setMessage(
        e instanceof DOMException
          ? "Check canceled or unavailable. Keep your original passkey and try again."
          : e instanceof Error
            ? e.message
            : "Could not verify passkey.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="profile">
      <h2>Check wallet recovery</h2>
      <section className="panel cardColumn">
        <b>1. Confirm your address</b>
        <p>
          Compare the full address with your original wallet. Use the same
          passkey on {location.hostname}. This check signs a random challenge
          and cannot move funds.
        </p>
        <label>
          Public Sui address
          <textarea
            style={{
              width: "100%",
              overflowWrap: "anywhere",
              padding: 12,
              borderRadius: 12,
              font: "inherit",
              background: "transparent",
              color: "inherit",
            }}
            rows={3}
            readOnly={!!sender || busy}
            value={address}
            onChange={(e) => {
              setAddress(e.target.value.trim().toLowerCase());
              setMessage("");
            }}
          />
        </label>
        <button
          className="pill lime"
          disabled={busy || !address}
          onClick={verify}
        >
          <Fingerprint size={18} />
          {busy ? "Waiting for passkey…" : "Check existing passkey"}
        </button>
        <p role="status">{message}</p>
      </section>
      <section className="panel cardColumn">
        <b>2. Test recovery independently</b>
        <p>
          Keep this device signed in. On a second device with the same synced
          passkey, open Treyl at the same hostname. Enter the original address
          and repeat this check using the second device’s own passkey manager.
        </p>
        <small>
          A phone QR prompt that uses your original device does not prove
          independent recovery. This check cannot enable sync or create a
          backup.
        </small>
        {location.hostname === "localhost" && (
          <small>
            Localhost refers to each device itself. A second computer needs its
            own trusted local copy of Treyl. A future production domain requires
            a separate passkey.
          </small>
        )}
      </section>
    </div>
  );
}
