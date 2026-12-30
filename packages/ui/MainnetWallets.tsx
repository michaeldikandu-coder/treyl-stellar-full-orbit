"use client";
import { useState, useEffect, lazy, Suspense } from "react";
import { Copy, Fingerprint, RefreshCw, Wallet, CircleHelp } from "lucide-react";
import { AssetIcon } from "./AssetIcon";
import { QRCodeSVG } from "qrcode.react";
import { dollars } from "@treyl/chain";
import {
  nativeBalance,
  nativeNetworks,
  unlockNativeAccounts,
  type NativeNetwork,
  type NativeBalance,
  type NativeAccounts,
} from "@treyl/chain/native";

import type { SetupProps } from "./StellarSetup";
const StellarSetup = lazy(() => import("./StellarSetup"));
const Withdraw = lazy(() => import("./Withdraw"));
const History = lazy(() =>
  import("./Withdraw").then((m) => ({ default: m.WithdrawalHistory })),
);
export function NativeHistory({
  accounts,
  hidden,
}: {
  accounts: NativeAccounts;
  hidden: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <History accounts={accounts} hidden={hidden} />
    </Suspense>
  );
}

export const tokens = {
  "Sui Mainnet": ["SUI", 9],
  "Stellar Mainnet": ["XLM", 7],
  "Base Mainnet": ["ETH", 18],
} as const;
export function nativeUnits(value: bigint, decimals: number) {
  const digits = String(value).padStart(decimals + 1, "0");
  const fraction = digits.slice(-decimals).replace(/0+$/, "");
  return digits.slice(0, -decimals) + (fraction ? "." + fraction : "");
}

export function useNativeBalance(
  network: NativeNetwork,
  address: string | undefined,
  cycle: number,
  refresh: number,
  showLoading = false,
) {
  const [result, setResult] = useState<{
    address: string;
    network: NativeNetwork;
    cycle: number;
    balance: NativeBalance | null;
  }>();
  useEffect(() => {
    if (!address) return;
    const control = new AbortController();
    const setBalance = (balance: NativeBalance | null) =>
      setResult({ network, address, balance, cycle });
    nativeBalance(network, address, control.signal)
      .then((v) => {
        if (!control.signal.aborted) setBalance(v);
      })
      .catch(() => {
        if (!control.signal.aborted) setBalance(null);
      });
    return () => control.abort();
  }, [network, address, cycle, refresh]);
  return result?.network === network &&
    result.address === address &&
    (!showLoading || cycle === result.cycle)
    ? result.balance
    : undefined;
}

function ReceiveAccount({
  setupProps,
  network,
  address,
  hidden,
}: {
  setupProps: SetupProps;
  network: NativeNetwork;
  address: string;
  hidden: boolean;
}) {
  const [feedback, tell] = useState("");
  const [cycle, refresh] = useState(0);
  const balance = useNativeBalance(network, address, cycle, 0, true);
  const [token, decimals] = tokens[network];
  const stellar = network === "Stellar Mainnet";
  const base = network === "Base Mainnet";
  const setup = stellar && balance?.active === false;
  const unavailable = stellar && balance === null;
  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(address);
      tell("Address copied");
    } catch {
      tell("Couldn’t copy. Allow clipboard access and try again.");
    }
  }
  function recheck() {
    tell("");
    refresh((n) => n + 1);
  }
  return (
    <>
      {stellar && (
        <div className="stellarPanel">
          <div className="stellarState" role="status">
            <span className="stellarIcon">
              {unavailable ? <CircleHelp size={22} /> : <Wallet size={22} />}
            </span>
            <div>
              <b>
                {balance === undefined
                  ? "Checking account…"
                  : unavailable
                    ? "Couldn’t check account"
                    : setup
                      ? "Activation needed"
                      : "Account active"}
              </b>
            </div>
          </div>
          {setup ? (
            <p>Activate with Sui USDC. Don’t send funds to this account yet.</p>
          ) : unavailable ? (
            <p>Try again before sending funds.</p>
          ) : balance?.active && balance.usdc === null ? (
            <p>Ready for XLM. USDC requires a trustline.</p>
          ) : null}
        </div>
      )}
      {stellar && balance && (
        <Suspense fallback={<small>Checking setup…</small>}>
          <StellarSetup
            {...setupProps}
            address={address}
            active={balance.active}
            trust={balance.usdc !== null}
            refresh={() => {
              setupProps.refresh();
              recheck();
            }}
          />
        </Suspense>
      )}
      {!stellar && (
        <div className={base ? "nativeAddress baseAddress" : "nativeAddress"}>
          <div className="qr">
            <QRCodeSVG
              value={address}
              size={156}
              title={network.split(" ")[0] + " receiving address"}
            />
          </div>
        </div>
      )}
      {stellar && !balance?.active ? (
        <button
          type="button"
          className="pill"
          disabled={balance === undefined}
          onClick={recheck}
        >
          <RefreshCw size={16} />
          Check again
        </button>
      ) : (
        <div className="nativeHoldings">
          <div aria-live="polite">
            {hidden ? (
              "Balances hidden"
            ) : balance === undefined ? (
              "Checking balances…"
            ) : balance === null ? (
              "Balances unavailable"
            ) : (
              <>
                <span>
                  {base && <AssetIcon asset="Ethereum" />}
                  {nativeUnits(balance.native, decimals)} {token}
                </span>
                {balance.usdc !== null && (
                  <span>
                    {base && <AssetIcon asset="USDC" />}
                    {dollars(balance.usdc)} USDC
                  </span>
                )}
              </>
            )}
          </div>
          <button
            aria-label="Refresh balances"
            disabled={balance === undefined}
            onClick={() => refresh((n) => n + 1)}
          >
            <RefreshCw size={17} />
          </button>
        </div>
      )}
      <button type="button" className="pill" onClick={copyAddress}>
        <Copy size={16} />
        Copy {network.split(" ")[0]} address
      </button>
      {feedback && <small role="status">{feedback}</small>}
    </>
  );
}

export function MainnetWallets({
  proof,
  wallet,
  hidden,
  initial,
  balanceAccounts,
  accounts,
  setAccounts,
  withdraw,
  picker,
  stable,
  block,
  refresh,
}: {
  proof: SetupProps["proof"];
  initial: NativeNetwork;
  withdraw: boolean;
  picker?: React.ReactNode;
  stable: boolean;
  block: (busy: boolean) => void;
  refresh: () => void;
  balanceAccounts?: NativeAccounts;
  accounts?: NativeAccounts;
  setAccounts: (accounts: NativeAccounts) => void;
  wallet: Parameters<typeof unlockNativeAccounts>[0];
  hidden: boolean;
}) {
  const [network, select] = useState<NativeNetwork>(initial);
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const address =
    network === "Sui Mainnet" ? wallet.toSuiAddress() : accounts?.[network];
  const preview =
    !address && !withdraw ? balanceAccounts?.[network] : undefined;
  const [cycle, reload] = useState(0);
  const funds = useNativeBalance(network, preview, cycle, 0, true);
  const [symbol, precision] = tokens[network];
  if (withdraw && network !== "Sui Mainnet" && address)
    return (
      <Suspense fallback={<p>Loading withdrawal…</p>}>
        <Withdraw
          wallet={wallet}
          network={network}
          from={address}
          picker={picker}
          stable={stable}
          block={block}
          refresh={refresh}
        />
      </Suspense>
    );
  async function unlock() {
    wait(true);
    if (withdraw) block(true);
    fail("");
    try {
      setAccounts(await unlockNativeAccounts(wallet));
    } catch (e) {
      fail(
        e instanceof Error && e.message.includes("PRF")
          ? "This passkey doesn’t support PRF. Use a compatible device with the same passkey."
          : "Couldn’t verify this passkey. Try again.",
      );
    } finally {
      wait(false);
      if (withdraw) block(false);
    }
  }
  return (
    <>
      {!withdraw && (
        <div className="logoPicker" role="group" aria-label="Receiving network">
          {nativeNetworks.map((n) => (
            <button
              key={n}
              disabled={busy}
              aria-pressed={network === n}
              onClick={() => {
                select(n);
                fail("");
              }}
            >
              <AssetIcon
                asset={
                  n === "Sui Mainnet"
                    ? "SUI"
                    : n === "Stellar Mainnet"
                      ? "Stellar"
                      : "Base"
                }
              />
              {n.split(" ")[0]}
            </button>
          ))}
        </div>
      )}
      {address ? (
        <ReceiveAccount
          setupProps={{
            wallet,
            proof,
            refresh,
            block: (locked) => {
              wait(locked);
              block(locked);
            },
          }}
          key={network}
          network={network}
          address={address}
          hidden={hidden}
        />
      ) : (
        <>
          {picker}
          {preview ? (
            <div className="nativeHoldings">
              <div role="status">
                {hidden ? (
                  "Balances hidden"
                ) : funds === undefined ? (
                  "Checking balances…"
                ) : funds === null ? (
                  "Balances unavailable"
                ) : !funds.active ? (
                  "Activation needed"
                ) : (
                  <>
                    <span>
                      {nativeUnits(funds.native, precision)} {symbol}
                    </span>
                    {funds.usdc !== null && (
                      <span>{dollars(funds.usdc)} USDC</span>
                    )}
                  </>
                )}
              </div>
              <button
                aria-label="Refresh balances"
                disabled={funds === undefined}
                onClick={() => reload((n) => n + 1)}
              >
                <RefreshCw size={17} />
              </button>
            </div>
          ) : (
            <div className="nativeUnlock">
              <Fingerprint size={36} />
              <b>{network.split(" ")[0]}</b>
              <p>
                Use your Treyl passkey to open your Stellar and Base addresses.
              </p>
            </div>
          )}
          <button className="pill lime" disabled={busy} onClick={unlock}>
            {busy
              ? "Checking passkey…"
              : preview
                ? "Verify receiving address"
                : "Use passkey"}
          </button>
          {error && <small role="alert">{error}</small>}
        </>
      )}
    </>
  );
}
