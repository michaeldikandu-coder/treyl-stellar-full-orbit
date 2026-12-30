import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QRCodeSVG } from "qrcode.react";
import sharp from "sharp";
import assert from "node:assert/strict";
const dir =
  "evidence/" +
  new Date().toLocaleDateString("sv-SE", { timeZone: "Africa/Lagos" }) +
  "/scan";
mkdirSync(dir, { recursive: true });
const base = "http://localhost:3200";
const target =
  base + "/?network=mainnet&pay=0x" + "1".repeat(64) + "&amount=15";
const png = await sharp(
  Buffer.from(
    renderToStaticMarkup(
      createElement(QRCodeSVG, { value: target, size: 384, marginSize: 4 }),
    ),
  ),
)
  .png()
  .toBuffer();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(30000);
  await p.addInitScript(() => {
    const mock = window as any;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => {
        if (mock.deny) throw new DOMException("denied", "NotAllowedError");
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 640;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#59645f";
        ctx.fillRect(0, 0, 640, 640);
        mock.ctx = ctx;
        const media = canvas.captureStream(15);
        mock.track = media.getVideoTracks()[0];
        return media;
      },
    });
  });
  await p.goto(base + "/?wallet=Pay");
  const click = (name: string) =>
    p.getByRole("button", { name, exact: true }).first().click();
  await click("Scan payment QR");
  await p.getByText(/Center the QR/).waitFor();
  await p.screenshot({ path: dir + "/mobile.png" });
  await p.keyboard.press("Escape");
  await p.waitForFunction(() => (window as any).track.readyState === "ended");
  await p.evaluate(() => {
    (window as any).deny = true;
  });
  await p.setViewportSize({ width: 1440, height: 940 });
  await click("Scan payment QR");
  await p.getByText(/Allow camera/).waitFor();
  await p.screenshot({ path: dir + "/denied.png" });
  await p
    .getByLabel("Payment link", { exact: true })
    .fill("https://example.com/?pay=0x123");
  await click("Go");
  await p.getByText(/Use a Treyl payment/).waitFor();
  await p.evaluate(() => {
    (window as any).deny = false;
  });
  const link = p.getByLabel("Payment link", { exact: true });
  await link.fill(target + "&amount=16");
  await p.getByRole("alert").waitFor({ state: "hidden" });
  await link.press("Enter");
  await p.getByText(/Use a Treyl payment/).waitFor();
  await click("Retry camera");
  await p.getByText(/Center the QR/).waitFor();
  await p.evaluate(
    async (src) => {
      const im = new Image();
      im.src = src;
      await im.decode();
      (window as any).ctx.drawImage(im, 128, 128);
    },
    "data:image/png;base64," + png.toString("base64"),
  );
  await p.waitForURL(target);
  assert.equal(p.url(), target);
  await p.goto(base + "/?wallet=Pay");
  await click("Scan payment QR");
  await p.locator("#treylPhoto").setInputFiles({
    name: "request.png",
    mimeType: "image/png",
    buffer: png,
  });
  await p.waitForURL(target);
  console.log(
    "Camera, teardown, denied permission, link rejection, retry photo and live QR decoding passed.",
  );
} finally {
  await browser.close();
}
