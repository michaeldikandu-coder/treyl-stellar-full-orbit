import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const dir = "evidence/2026-12-25/recovery";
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
      defaultBackupEligibility: true,
      defaultBackupState: true,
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
  await p.getByText("Check recovery →").click();
  const address = p.locator("textarea");
  const original = await address.inputValue();
  assert.match(original, /^0x[a-f0-9]{64}$/);
  await p.evaluate(() => localStorage.clear());
  await p.reload();
  await p.locator("textarea:not([readonly])").waitFor();
  await click("Check existing passkey");
  await p.getByText(/provider reports a backup/).waitFor({ timeout: 8000 });
  for (const width of [390, 1440]) {
    await p.setViewportSize({ width, height: 880 });
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await p.screenshot({
      path: dir + "/check-" + width + ".png",
      fullPage: true,
    });
  }
  await address.fill("0x" + "1".repeat(64));
  await click("Check existing passkey");
  await p.getByText(/Different wallet/).waitFor({ timeout: 8000 });
  console.log(
    "Matched without cache, verified backup flags and rejected different address",
  );
} finally {
  await browser.close();
}
