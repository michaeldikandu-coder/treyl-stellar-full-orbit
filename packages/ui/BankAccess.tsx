"use client";
import { Fingerprint } from "lucide-react";

export function BankAccess({
  busy,
  approve,
}: {
  busy: boolean;
  approve: () => void;
}) {
  return (
    <button className="pill" disabled={busy} onClick={approve}>
      <Fingerprint size={18} />
      Confirm wallet
    </button>
  );
}
