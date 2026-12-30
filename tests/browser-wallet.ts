import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const dir = "evidence/2026-12-25/passkey";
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
  await p.goto("http://localhost:3200/?wallet=Home", { timeout: 180000 });
  await p.getByText("Recent activity").waitFor();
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
  const first = await wallet.innerText();
  console.log("Wallet created");
  await click("Request");
  await p.getByLabel("Request in USDC").fill("20.00");
  await p.locator(".qr svg").waitFor();
  await p.keyboard.press("Escape");
  await click("Profile");
  await p.getByText("Passkey enabled").waitFor();
  await p.screenshot({ path: dir + "/connected-profile.png", fullPage: true });
  await click("Lock wallet");
  for (const clear of [false, true]) {
    if (clear) await p.evaluate(() => localStorage.clear());
    await click("Unlock wallet");
    await click("Use passkey");
    await p.getByText(first, { exact: true }).first().waitFor();
    assert.equal(await wallet.innerText(), first);
    await click("Profile");
    await click("Lock wallet");
  }
  console.log(
    "QR, lock, cached unlock and same-address unlock without browser storage passed.",
  );
} finally {
  await browser.close();
}
