import type { PasskeyKeypair } from "@mysten/sui/keypairs/passkey";
import { address, units } from "./index.ts";
import { formatSui, fundSwap, mist, reviewSui, sendSui } from "./sui.ts";
import { prepareWithdrawal, type Withdrawal } from "./withdraw.ts";
import type { NativeAccounts } from "./native.ts";

export type PayoutDeposit = {
  Chain: string;
  Asset: string;
  Address: string;
  Amount: string;
  Memo: string;
  ExpiresAt: string;
  RefundTo?: string;
  FundingHash?: string;
  WalletFunding?: boolean;
};
type Claim = (hash: string, from: string, record?: Withdrawal) => Promise<void>;
export type PayoutReview = {
  fee: string;
  send: (wallet: PasskeyKeypair, claim: Claim) => Promise<void>;
};
export async function preparePayout(
  d: PayoutDeposit,
  owner: string,
  accounts?: NativeAccounts,
  services = { prepareWithdrawal, reviewSui, sendSui, fundSwap },
): Promise<PayoutReview> {
  const { Chain: chain, Asset: asset, Address: to, Memo: memo } = d;
  const amount = d.Amount.includes(".")
    ? d.Amount.replace(/0+$/, "").replace(/\.$/, "")
    : d.Amount;
  const deadline = Date.parse(d.ExpiresAt) - 5000;
  function checkTime() {
    if (!Number.isFinite(deadline) || Date.now() >= deadline)
      throw Error("Payment window closed.");
  }
  checkTime();
  if (
    !d.WalletFunding ||
    d.FundingHash ||
    !address(owner) ||
    !/^\d+(\.\d+)?$/.test(d.Amount)
  )
    throw Error("Invalid payout.");
  if (asset === "USDC") units(amount);
  let used = false;
  function start(wallet: PasskeyKeypair) {
    checkTime();
    if (used || wallet.toSuiAddress() !== owner)
      throw Error("Check wallet and payment status.");
    used = true;
  }
  if (chain === "sui") {
    if (
      memo ||
      owner !== d.RefundTo ||
      !address(to) ||
      to === owner ||
      (asset !== "USDC" && asset !== "SUI")
    )
      throw Error("Invalid Sui payment.");
    const payment = {
      sender: owner,
      recipient: to,
      amount: asset === "SUI" ? mist(amount) : units(amount),
    };
    const quote =
      asset === "SUI" ? await services.reviewSui(payment) : undefined;
    return {
      fee: quote ? formatSui(quote.fee) + " SUI" : "0 SUI if eligible",
      async send(wallet, claim) {
        start(wallet);
        const reserve = async (hash: string) => {
          checkTime();
          await claim(hash, owner);
          checkTime();
        };
        if (quote)
          await services.sendSui(quote, wallet, () => reserve(quote.digest));
        else await services.fundSwap("USDC", payment, wallet, reserve);
      },
    };
  }
  if (!accounts || accounts["Sui Mainnet"] !== owner)
    throw Error("Unlock your wallet.");
  if (chain !== "base" && chain !== "stellar")
    throw Error("Unsupported network.");
  const network = chain === "base" ? "Base Mainnet" : "Stellar Mainnet";
  const from = accounts[network],
    direct = chain === "stellar" && asset === "USDC";
  if (
    (asset !== "USDC" && asset !== (chain === "base" ? "ETH" : "XLM")) ||
    (direct
      ? !/^(0|[1-9]\d{0,19})$/.test(memo) || BigInt(memo) >= 1n << 64n
      : !!memo || d.RefundTo?.toLowerCase() !== from.toLowerCase()) ||
    from.toLowerCase() === to.toLowerCase()
  )
    throw Error("Invalid payout destination.");
  const review = await services.prepareWithdrawal(
    {
      network,
      asset,
      from,
      to,
      amount,
      memo,
      memoType: direct ? "id" : undefined,
    },
    deadline,
  );
  return {
    fee: review.fee,
    async send(wallet, claim) {
      start(wallet);
      await review.send(wallet, async (row) => {
        checkTime();
        if (
          row.from !== from ||
          row.to !== to ||
          row.asset !== asset ||
          row.amount !== amount ||
          row.memo !== memo ||
          row.network !== network ||
          row.memoType !== (direct ? "id" : undefined)
        )
          throw Error("Payment changed.");
        await claim(row.hash, from, row);
        checkTime();
      });
    },
  };
}

// A fresh user action may proceed only within the amount the payer entered.
// Replayed orders and changed terms must never start a signer automatically.
export function matchesCashBudget(
  source: { chain: string; asset: string; amount: string; refundTo?: string },
  deposit: PayoutDeposit,
) {
  if (
    deposit.Chain !== source.chain ||
    deposit.Asset !== source.asset ||
    (deposit.RefundTo ?? "") !== (source.refundTo ?? "")
  )
    return false;
  const atomic = (amount: string) => {
    if (!/^\d{1,40}(\.\d{1,30})?$/.test(amount)) return 0n;
    const [whole, fraction = ""] = amount.split(".");
    return BigInt(whole + fraction.padEnd(30, "0"));
  };
  const limit = atomic(source.amount),
    actual = atomic(deposit.Amount);
  return (
    actual > 0n &&
    actual <= limit &&
    (actual === limit ||
      (source.chain === "stellar" &&
        source.asset === "USDC" &&
        limit - actual < 10n ** 28n))
  );
}
