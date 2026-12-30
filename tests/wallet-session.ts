import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const dir = "evidence/2026-12-25/session";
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
  const expected = await wallet.innerText();
  const connected = async () => {
    await p.getByText(/Wallet balance/).waitFor({ timeout: 12000 });
    assert.equal(await wallet.innerText(), expected);
  };
  await p.reload();
  await connected();
  await p.getByText("Check recovery →").click();
  await p.getByRole("heading", { name: "Check wallet recovery" }).waitFor();
  assert.equal(await wallet.innerText(), expected);
  await p.goBack();
  await connected();
  await wallet.click();
  await click("Lock wallet");
  await p
    .getByRole("button", { name: "Unlock wallet", exact: true })
    .first()
    .waitFor();
  await p.reload();
  await p
    .getByRole("button", { name: "Unlock wallet", exact: true })
    .first()
    .waitFor();
  assert.equal(
    await p.evaluate(() => sessionStorage.getItem("treyl.activePasskey.v1")),
    null,
  );
  console.log(
    "Passed reload, recovery navigation, Back, explicit lock and reload.",
  );
} finally {
  await browser.close();
}
