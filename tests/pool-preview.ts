import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const dir = "evidence/2026-12-26/publication";
mkdirSync(dir, { recursive: true });
try {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await page.goto("http://localhost:3200/?wallet=PublishTogether", {
    timeout: 120000,
  });
  await page.getByText(/Estimated cost/).waitFor({ timeout: 60000 });
  const url = await page
    .locator('link[rel="icon"][type="image/svg+xml"]')
    .first()
    .getAttribute("href");
  assert(url);
  const icon = await page.request.get(new URL(url, page.url()).href);
  assert(icon.ok() && (await icon.text()).includes("M2 10h12"));
  assert.equal(await page.getByText("Publish with passkey").count(), 0);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({
      path: dir + "/pool-" + width + ".png",
      fullPage: true,
    });
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  }
  await page.goto("http://localhost:3200/?wallet=Home");
  const error = await page.request.post(
    "http://localhost:3200/api/v1/bank/orders",
    { data: {}, headers: { Origin: "http://localhost:3200" } },
  );
  assert([400, 401].includes(error.status()));
  console.log(
    "Verified icon, unsigned estimate, layouts, invalid order rejected",
    error.status(),
  );
} finally {
  await browser.close();
}
