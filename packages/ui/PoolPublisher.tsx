"use client";
import { useState, useEffect } from "react";
import { packageId } from "@treyl/chain";
import {
  publisher,
  poolBuild,
  previewPool,
  reviewPool,
  verifyPool,
  publishPool,
  publicationKey,
} from "@treyl/chain/pool-release";

const sui = (n: bigint) =>
  (n / 1000000000n).toString() +
  "." +
  (n % 1000000000n).toString().padStart(9, "0") +
  " SUI";
export function PoolPublisher({
  signer,
  unlock,
}: {
  signer?: Parameters<typeof publishPool>[1];
  unlock: () => void;
}) {
  const [cost, setCost] = useState<Awaited<ReturnType<typeof previewPool>>>();
  const [review, setReview] =
    useState<Awaited<ReturnType<typeof reviewPool>>>();
  const [digest, record] = useState(
    () => localStorage.getItem(publicationKey) || "",
  );
  const [pkg, confirm] = useState(packageId);
  const [error, tell] = useState("");
  const [busy, wait] = useState(true);
  const [reload, refresh] = useState(0);
  useEffect(() => {
    let current = true;
    if (pkg) {
      wait(false);
      return;
    }
    wait(true);
    tell("");
    setReview(undefined);
    const load = async () => {
      if (digest) {
        const id = await verifyPool(digest);
        if (current) confirm(id);
      } else {
        const info = await previewPool();
        if (current) setCost(info);
      }
    };
    load()
      .catch(() => {
        if (current)
          tell(
            digest
              ? "Publication unconfirmed. Check the digest before taking any further action."
              : "Cannot load the publication estimate.",
          );
      })
      .finally(() => {
        if (current) wait(false);
      });
    return () => {
      current = false;
    };
  }, [reload, digest, pkg]);
  async function run() {
    if (
      busy ||
      !signer ||
      signer.toSuiAddress() !== publisher ||
      digest ||
      pkg ||
      localStorage.getItem(publicationKey)
    )
      return;
    wait(true);
    tell("");
    try {
      if (!review) {
        setReview(await reviewPool());
        return;
      }
      const id = await publishPool(review, signer, (d) => {
        localStorage.setItem(publicationKey, d);
        record(d);
      });
      confirm(id);
    } catch {
      tell(
        "Publication not confirmed. Check the balance, passkey and transaction history.",
      );
      setReview(undefined);
    } finally {
      wait(false);
    }
  }
  const shortfall = cost ? cost.estimate - cost.funds : 0n;
  return (
    <section className="panel billbox">
      <h2>Publish Pay Together</h2>
      <p>
        This publishes the shared pool contract only. Treyl Card is already
        published. Publication is irreversible and costs real SUI. The publisher
        receives the upgrade capability.
      </p>
      <p>Publisher · {publisher}</p>
      <p>Build · {poolBuild}</p>
      {digest && (
        <a href={"https://suiscan.xyz/mainnet/tx/" + digest}>
          Publication · {digest}
        </a>
      )}
      {pkg ? (
        <p>Package · {pkg}</p>
      ) : (
        <>
          {!digest && cost && (
            <>
              <b>Estimated cost · {sui(cost.estimate)}</b>
              <p>Publisher balance · {sui(cost.funds)}</p>
              {shortfall > 0n ? (
                <p>
                  Short by {sui(shortfall)} at this estimate. The final gas
                  budget may be higher.
                </p>
              ) : !signer ? (
                <button className="pill" onClick={unlock}>
                  Unlock publisher
                </button>
              ) : signer.toSuiAddress() !== publisher ? (
                <p>Unlock the original publisher wallet.</p>
              ) : (
                <>
                  {review && (
                    <p>
                      Maximum gas budget · {sui(BigInt(review.budget))}. Confirm
                      the package and address before approving.
                    </p>
                  )}
                  <button className="pill" disabled={busy} onClick={run}>
                    {review ? "Publish with passkey" : "Simulate publication"}
                  </button>
                </>
              )}
            </>
          )}
          <button disabled={busy} onClick={() => refresh((x) => x + 1)}>
            {busy ? "Checking…" : "Refresh"}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
