import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const dir = "evidence/2026-12-26/wallet-mainnet";
mkdirSync(dir, { recursive: true });
try {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(60000);
  p.on("pageerror", (e) => console.error(e.message));
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const click = (name: string) =>
    p.getByRole("button", { name, exact: true }).first().click();
  await p.goto("http://localhost:3200/?wallet=Cards", {
    timeout: 180000,
  });
  await p.getByText("Scan checkout").waitFor();
  await click("Unlock wallet");
  await p.getByText("Use passkey", { exact: true }).waitFor();
  await p.screenshot({ path: dir + "/onboarding.png" });
  await click("Create wallet");
  const wallet = p.locator("header .chip");
  await p.waitForFunction(
    () =>
      document.querySelector("header .chip")?.textContent?.includes("0x") ||
      document.querySelector(".sheet [role=alert]"),
  );
  assert.equal(
    await p.locator(".sheet [role=alert]").count(),
    0,
    (await p
      .locator(".sheet [role=alert]")
      .first()
      .textContent({ timeout: 500 })
      .catch(() => "")) ?? "",
  );
  await p.getByText(/Wallet balance/).waitFor();
  await p.getByText("New checkout").waitFor({ timeout: 90000 });
  for (const width of [360, 390, 1440]) {
    await p.setViewportSize({ width, height: 940 });
    await p.screenshot({
      path: dir + "/overview-" + width + ".png",
      fullPage: true,
    });
  }
  assert.doesNotMatch(
    await p.locator("body").innerText(),
    /testnet|contract details|package ID|publication digest/i,
  );
  const create = p.getByRole("button", { name: "New card", exact: true });
  await create.focus();
  await p.keyboard.press("Enter");
  await p.getByRole("button", { name: "Single use" }).waitFor();
  for (const width of [360, 390, 1440]) {
    await p.setViewportSize({ width, height: 940 });
    await p.screenshot({
      path: dir + "/cards-" + width + ".png",
      fullPage: true,
    });
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await click("Single use");
  assert.equal(
    await p
      .getByRole("button", { name: "Single use" })
      .getAttribute("aria-pressed"),
    "true",
  );
  await click("Back");
  await p.waitForFunction(
    () => document.activeElement?.textContent?.trim() === "New card",
  );
  await click("New checkout");
  await p.getByRole("heading", { name: "Merchant checkout" }).waitFor();
  await click("Back");
  await click("Home");
  await p
    .locator(".balanceLabel")
    .filter({ hasText: /^Balance$/ })
    .waitFor();
  await p.getByText("0.00 available to send").waitFor();
  assert.equal(await p.locator(".balance strong").textContent(), "$0.00");
  await click("Hide balance");
  assert.equal(await p.locator(".balance strong").textContent(), "••••");
  await click("Show balance");
  for (const width of [360, 1440]) {
    await p.setViewportSize({ width, height: 940 });
    await p.screenshot({ path: dir + "/home-" + width + ".png" });
  }
  await p.locator(".marketLine").waitFor();
  const summary = p.locator(".portfolio summary");
  await p.setViewportSize({ width: 390, height: 844 });
  await summary.press("Enter");
  await summary.blur();
  await p.locator(".portfolio").screenshot({ path: dir + "/assets.png" });
  await click("Track a wallet");
  await p.keyboard.press("Escape");
  assert(
    await p
      .getByRole("button", { name: "Track a wallet" })
      .evaluate((el) => el === document.activeElement),
  );
  let outage = false;
  await p.route("**/api/v1/portfolio/usdc", (r) => {
    const input = r.request().postDataJSON();
    if (outage && input.network === "Base") return r.fulfill({ status: 503 });
    return r.fulfill({
      json: {
        ...input,
        micros: input.network === "Stellar" ? "2500000" : "1000001",
      },
    });
  });
  for (const name of ["Stellar", "Ethereum", "Base"]) {
    await click(name === "Stellar" ? "Track a wallet" : "Manage wallets");
    await click(name);
    if (name === "Stellar") {
      await p.screenshot({ path: dir + "/wallet-settings.png" });
      await click("Save address");
      await p.getByRole("dialog").getByRole("alert").waitFor();
    }
    await p
      .getByLabel(name + " address")
      .fill(name === "Stellar" ? "G" + "A".repeat(55) : "0x" + "1".repeat(40));
    await click("Save address");
  }
  await p
    .locator(".balance strong")
    .getByText(".500002", { exact: true })
    .waitFor();
  assert.equal(await p.locator(".balance strong").textContent(), "$4.500002");
  await p.getByText("0.00 available to send").waitFor();
  for (const width of [390, 1440]) {
    await p.setViewportSize({ width, height: 920 });
    await p.screenshot({
      path: dir + "/tracked-example-" + width + ".png",
      fullPage: true,
    });
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await click("Hide balance");
  assert.doesNotMatch(await p.locator(".portfolio").innerText(), /2.50 USDC/);
  await click("Show balance");
  outage = true;
  await click("Refresh balance");
  await p
    .locator(".balance")
    .getByText(/^Last updated/)
    .waitFor();
  assert.equal(await p.locator(".balance strong").textContent(), "$4.500002");
  for (const name of ["Ethereum", "Base", "Stellar"]) {
    await click("Manage wallets");
    await click(name);
    await click("Remove");
  }
  await p.getByRole("button", { name: "Track a wallet" }).waitFor();
  await p
    .locator(".balanceLabel")
    .filter({ hasText: /^Balance$/ })
    .waitFor();
  await summary.press("Enter");
  assert.equal(await p.getByText("Estimate publishing fee").count(), 0);
  const root = "http://localhost:3200";
  await p
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: root });
  await click("Request");
  await p.getByLabel("Request in USDC").fill("10.000001");
  await click("Copy payment link");
  await p
    .getByText("Copied", { exact: true })
    .first()
    .waitFor({ timeout: 3000 })
    .catch(() => {});
  const link = new URL(await p.evaluate(() => navigator.clipboard.readText()));
  assert.equal(link.searchParams.get("network"), "mainnet");
  assert.equal(link.searchParams.get("amount"), "10.000001");
  const recipient = "0x" + "1".repeat(64);
  link.searchParams.set("pay", recipient);
  await p.goto(link.href);
  await p.getByLabel("USDC amount").waitFor();
  assert.equal(await p.getByLabel("USDC amount").inputValue(), "10.000001");
  assert.equal(await p.getByLabel("Recipient address").inputValue(), recipient);
  await click("Review payment");
  await p.getByText("Insufficient USDC.").waitFor({ timeout: 20000 });
  link.searchParams.delete("network");
  await p.goto(link.href);
  await p.getByRole("heading", { name: "Invalid payment link" }).waitFor();
} finally {
  await browser.close();
}
