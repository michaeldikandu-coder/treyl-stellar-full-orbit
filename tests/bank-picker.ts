import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const dir = "evidence/2026-12-26/bank-picker";
mkdirSync(dir, { recursive: true });
try {
  for (const width of [390, 1440]) {
    const p = await browser.newPage({
      reducedMotion: "reduce",
      viewport: { width, height: width === 390 ? 844 : 960 },
      hasTouch: width === 390,
    });
    const failures: string[] = [];
    p.on("pageerror", (e) => failures.push(e.message));
    await p.route("**/api/v1/bank/*", (route) =>
      /\/(init|banks)$/.test(route.request().url())
        ? route.continue()
        : route.abort(),
    );
    await p.goto("http://localhost:3200/?wallet=Home", { timeout: 120000 });
    await p.getByRole("button", { name: "Cash out", exact: true }).click();
    const input = p.getByRole("combobox", { name: "Bank" });
    await input.click();
    const option = (name: string) =>
      p.getByRole("option", { name, exact: true });
    await option("OPay").waitFor();
    await p
      .locator(".bankResults img")
      .evaluateAll(async (logos) =>
        Promise.all(logos.map((el) => (el as HTMLImageElement).decode())),
      );
    const shot = async (name: string) => {
      assert(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
      await p.screenshot({ path: dir + "/" + name + "-" + width + ".png" });
    };
    await shot("list");
    assert.equal(
      await p
        .getByRole("group", { name: "Merchant banks" })
        .getByRole("option")
        .count(),
      4,
    );
    if (width === 390) await option("OPay").tap();
    else await option("OPay").click();
    assert.equal(await input.inputValue(), "OPay");
    await shot("selected");
    await input.click();
    await input.fill("gtb");
    await option("Guaranty Trust Bank").waitFor();
    await shot("search");
    await input.press("Enter");
    assert.equal(await input.inputValue(), "Guaranty Trust Bank");
    await input.click();
    await input.fill("missing bank");
    await p.getByText(/No matching bank/).waitFor();
    await input.press("Escape");
    await p.getByRole("listbox").waitFor({ state: "hidden" });
    assert(await p.getByRole("dialog").isVisible());
    assert.equal(await input.inputValue(), "Guaranty Trust Bank");
    await input.press("ArrowDown");
    await input.press("ArrowDown");
    await input.press("Enter");
    assert.equal(await input.inputValue(), "PalmPay");
    await input.click();
    await input.fill("090405");
    await input.press("Enter");
    assert.equal(await input.inputValue(), "Moniepoint MFB");
    await p.keyboard.press("Escape");
    await p.getByRole("dialog").waitFor({ state: "hidden" });
    assert.deepEqual(failures, []);
    await p.close();
  }
} finally {
  await browser.close();
}
