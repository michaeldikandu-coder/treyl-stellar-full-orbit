import jsQR from "jsqr";
import {
  parseTransaction,
  recoverTransactionAddress,
  keccak256,
  toHex,
  pad,
  type Hex,
} from "viem";
import {
  StrKey,
  Networks,
  TransactionBuilder,
  Keypair,
} from "@stellar/stellar-sdk/base";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
const dir =
  "evidence/" +
  new Date().toLocaleDateString("sv-SE", { timeZone: "Africa/Lagos" }) +
  "/bank-connect";
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 820 },
      reducedMotion: "no-preference",
    });
    await page.addInitScript(() => {
      document.addEventListener("animationstart", (event) => {
        if (event.target instanceof Element && event.target.closest("header")) {
          performance.mark(event.animationName);
        }
      });
    });
    await page.goto("http://localhost:3200", { timeout: 240000 });
    const header = page.locator(".landingPage header");
    await page.waitForFunction(
      () => performance.getEntriesByName("headerArrival").length >= 4,
    );
    await page.waitForTimeout(1100);
    const toggleTheme = header.getByRole("button", { name: "Toggle theme" });
    for (const tone of ["ink", "ivory"]) {
      await toggleTheme.press("Enter");
      const overlay = page.locator(".themeCurtain");
      await overlay.waitFor();
      assert.equal(await overlay.getAttribute("data-tone"), tone);
      await page.locator('.themeCurtain[data-stage="opening"]').waitFor();
      await page.screenshot({
        path: dir + "/curtain-" + tone + "-" + width + ".png",
      });
      await overlay.waitFor({ state: "detached", timeout: 4000 });
      assert.equal(
        await page.locator(".app.dark").count(),
        tone === "ink" ? 1 : 0,
      );
      assert.equal(
        await page.evaluate(() => localStorage.treylTheme),
        tone === "ink" ? "dark" : "light",
      );
    }
    if (width > 850) {
      await header.locator(".desktopNav>a").first().hover();
      await page.waitForFunction(
        () =>
          getComputedStyle(document.querySelector(".desktopNav")!, "::before")
            .translate === "136px",
      );
      await header.locator(".productDrop>button").hover();
      await page.waitForFunction(
        () => performance.getEntriesByName("menuArrival").length > 0,
      );
    } else {
      await header.locator(".menuButton").click();
      await page.waitForFunction(
        () => performance.getEntriesByName("treylRise").length >= 5,
      );
    }
    await page.waitForTimeout(600);
    await page.screenshot({ path: dir + "/header-" + width + ".png" });
    await page.mouse.move(0, 0);
    await page.keyboard.press("Escape");
    // Escape restores keyboard focus, which deliberately keeps the header visible.
    await page.locator(".hero h1").click();
    for (const [y, state] of [
      [80, "floating"],
      [750, "hidden"],
      [650, "floating"],
      [0, "top"],
    ] as const) {
      await page.evaluate((top) => window.scrollTo(0, top), y);
      await page.waitForTimeout(650);
      assert.equal(await header.getAttribute("data-bar"), state);
      const rect = await header.boundingBox();
      assert(
        rect && (state === "hidden" ? rect.y + rect.height < 0 : rect.y === 0),
      );
      await page.screenshot({
        path: dir + "/scroll" + y + "-" + width + ".png",
      });
    }
    for (const [stage, title] of [
      "Payment link",
      "Review payment",
      "Payment receipt",
    ].entries()) {
      await page.locator("#wallet").evaluate((node, n) => {
        const distance = node.getBoundingClientRect().height - innerHeight;
        scrollTo(
          0,
          scrollY + node.getBoundingClientRect().top + distance * n * 0.49,
        );
      }, stage);
      await page.locator(".demoDetail b", { hasText: title }).waitFor();
      await page.waitForTimeout(550);
      const phone = await page.locator(".demoPhone").boundingBox();
      assert(phone && phone.y >= 0 && phone.y + phone.height <= 820);
      await page.screenshot({
        path: dir + "/phone" + stage + "-" + width + ".png",
      });
    }
    await page.close();
  }
  for (const [width, height] of [
    [1440, 950],
    [390, 844],
  ]) {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const p = await context.newPage();
    const errors: Error[] = [];
    p.on("pageerror", (e) => errors.push(e));
    let market: "backup" | "offline" | "stale" | "primary" = "backup";
    for (const [asset, micros] of [
      ["eth", "86286000"],
      ["xlm", "125000"],
    ]) {
      await p.route("**/api/v1/market/" + asset, (route) =>
        route.fulfill({
          json: { micros, source: "Binance", asOf: Date.now(), cached: false },
        }),
      );
    }
    await p.route("**/api/v1/market/sui", (route) =>
      market === "offline"
        ? route.fulfill({ status: 503 })
        : route.fulfill({
            json: {
              source: market === "primary" ? "DeepBook" : "Binance",
              micros: "571500",
              cached: market === "stale",
              asOf: Date.now() - (market === "stale" ? 360000 : 10000),
            },
          }),
    );
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const priorKey = yesterday.toLocaleDateString("sv-SE");
    await p.route("**/api/v1/activity/*", (route) => {
      const url = new URL(route.request().url());
      assert.equal(url.searchParams.get("includeSui"), "true");
      const sender = url.pathname.split("/").pop()!;
      if (url.searchParams.has("before")) {
        assert.equal(url.searchParams.get("before"), "older+/=");
        return route.fulfill({
          json: [
            {
              Sender: "0x" + "c".repeat(64),
              Recipient: sender,
              Asset: "USDC",
              Amount: "12500001",
              Digest: "3".repeat(44),
              Timestamp: yesterday.toISOString(),
            },
          ],
        });
      }
      return route.fulfill({
        headers: {
          "X-Activity-Before": "older+/=",
          "X-Activity-Oldest": new Date().toISOString(),
        },
        json: [
          {
            Sender: sender,
            Recipient: "0x" + "b".repeat(64),
            Asset: "SUI",
            Amount: "466250000",
            Digest: "2".repeat(44),
            Timestamp: new Date().toISOString(),
          },
        ],
      });
    });
    await p.route("**/api/v1/bank/*", (route) =>
      route.fulfill({
        body: route.request().url().endsWith("/init")
          ? '{"Rate":1500}'
          : "null",
        contentType: "application/json",
      }),
    );
    await p.route("**/api/v1/bank/challenge", (r) =>
      r.fulfill({ json: "1".repeat(64) }),
    );
    await p.route("**/api/v1/bank/authenticate", (r) => {
      const body = r.request().postDataJSON();
      assert(body.proof.signature && body.public);
      return r.fulfill({ json: "2".repeat(64) });
    });
    const root = "http://localhost:3200";
    const click = (name: string) =>
      p.getByRole("button", { name, exact: true }).first().click();
    const shot = async (name: string) => {
      await p.evaluate(() => document.fonts.ready);
      assert.doesNotMatch(await p.locator("body").innerText(), /klyro/i);
      await p.screenshot({
        path: dir + "/" + name + ".png",
        fullPage: name.startsWith("landing") || name.startsWith("together"),
      });
      assert(
        await p.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
    };
    await p.setViewportSize({ width, height });
    await p.goto(root, { timeout: 240000 });
    await p.getByRole("heading", { name: /Pay your way/ }).waitFor();
    await p.waitForTimeout(1200);
    await shot("landing-" + width);
    if (width < 850) {
      const menu = p.getByRole("button", { name: "Menu", exact: true });
      await menu.press("Enter");
      await p.keyboard.press("Escape");
      assert.equal(await menu.getAttribute("aria-expanded"), "false");
      await menu.press("Enter");
    }
    if (width < 850)
      await p.locator(".mobileLinks").getByText("Wallet").press("Enter");
    else {
      const payments = p.getByRole("button", { name: "Payments", exact: true });
      await payments.press("Enter");
      await p.keyboard.press("Escape");
      assert.equal(await payments.getAttribute("aria-expanded"), "false");
      await payments.press("Enter");
      await p.locator("#paymentLinks button").first().press("Enter");
    }
    assert.equal(await p.evaluate(() => document.activeElement?.id), "wallet");
    await p.locator(".demoNext").press("Enter");
    await p.locator(".demoDetail b", { hasText: "Review payment" }).waitFor();
    await p.locator(".demoNext").press("Enter");
    await p.locator(".demoDetail b", { hasText: "Payment receipt" }).waitFor();
    await p.locator(".demoControls").getByText("Request").press("Enter");
    await p.locator(".demoWallet").getByText("Payment link").waitFor();
    await p.locator("summary").first().press("Enter");
    await p.locator("details[open]").waitFor();
    await click("Back to top");
    await p.getByRole("button", { name: "Single use" }).press("Enter");
    await p.getByText(/After one payment/).waitFor();
    await p.getByRole("button", { name: "Next example" }).press("Enter");
    await p.getByText("One share left").waitFor();
    await click("Open wallet");
    const wallet = p.getByRole("navigation", { name: "Wallet navigation" });
    await p.getByRole("dialog").waitFor();
    assert.equal(await wallet.count(), 0);
    await shot("connect-" + width);
    await p.keyboard.press("Escape");
    await p.goto(root + "/?wallet=Home");
    await p.getByRole("dialog").waitFor();
    assert.equal(await wallet.count(), 0);
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        ctap2Version: "ctap2_1",
        hasPrf: true,
        hasHmacSecret: true,
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
      },
    });
    await click("Create wallet");
    await shot("new-wallet-" + width);
    await click("Back to sign in");
    assert.equal(await wallet.count(), 0);
    await click("Create wallet");
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const rpc = /\/sui\.rpc\./;
    await p.route(rpc, async (route) => {
      await pending;
      await route.continue();
    });
    await click("Create my first wallet");
    await wallet.waitFor();
    const balance = p.locator(".balance strong");
    await balance.getByText("Loading balance").waitFor({ state: "attached" });
    assert.doesNotMatch(await balance.innerText(), /—|\$0/);
    await shot("loading-balance-" + width);
    release();
    await p.unroute(rpc);
    await balance.getByText("Loading balance").waitFor({ state: "detached" });
    await p.getByText("−0.46625 SUI").waitFor();
    await shot("wallet-" + width);
    const caption = p.locator(".priceCaption");
    await caption.getByText(/Binance/).waitFor({ state: "attached" });
    market = "offline";
    await click("Refresh balance");
    await caption.getByText(/Cached · Binance/).waitFor({ state: "attached" });
    await shot("price-cached-" + width);
    market = "stale";
    await click("Refresh balance");
    await caption
      .getByText(/Last known · Binance/)
      .waitFor({ state: "attached" });
    assert.equal(await p.locator(".marketLine").count(), 0);
    await shot("price-stale-" + width);
    market = "primary";
    await click("Refresh balance");
    await caption.getByText(/DeepBook/).waitFor({ state: "attached" });
    await p
      .locator(".feed")
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("activity-" + width);
    await p.getByRole("button", { name: /0\.46625 SUI/ }).press("Enter");
    await p.getByText("Verified · 0.46625 SUI").waitFor();
    await shot("sui-receipt-" + width);
    await p.keyboard.press("Escape");
    let stellarState = "inactive";
    await p.route("**/api/v1/mainnet/balance", (route) => {
      const { address, network } = route.request().postDataJSON();
      assert.deepEqual(Object.keys(route.request().postDataJSON()).sort(), [
        "address",
        "network",
      ]);
      if (network === "Stellar Mainnet" && stellarState !== "active") {
        if (stellarState === "offline") return route.fulfill({ status: 503 });
        return route.fulfill({
          json: { network, address, native: "0", active: false, micros: null },
        });
      }
      return route.fulfill({
        json: {
          network,
          address,
          native:
            network === "Stellar Mainnet" ? "125000000" : "1000000000000000",
          micros: network === "Stellar Mainnet" ? null : "1234567",
          active: true,
        },
      });
    });
    const mobile = p.locator(".mobileAsset");
    if (width === 390) {
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      const swipe = async (dy: number) => {
        const box = await mobile.boundingBox();
        assert(box);
        const x = box.x + 20,
          y = box.y + 22;
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [{ x, y }],
        });
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x, y: y + dy }],
        });
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      };
      assert.equal(await p.locator(".balanceFoot .mobileAsset").count(), 1);
      assert.equal(await p.locator(".portfolio").isVisible(), false);
      assert.match(
        (await mobile.getAttribute("aria-label")) ?? "",
        /USDC on Sui/,
      );
      await swipe(54);
      assert.match(
        (await mobile.getAttribute("aria-label")) ?? "",
        /USDC on Stellar/,
      );
      await swipe(54);
      assert.match(
        (await mobile.getAttribute("aria-label")) ?? "",
        /USDC on Base/,
      );
      await swipe(-54);
      assert.match(
        (await mobile.getAttribute("aria-label")) ?? "",
        /USDC on All networks/,
      );
      await swipe(54);
      await shot("swipe-locked-" + width);
      await mobile.click();
    }
    const previews = p.locator(".coinRail");
    await previews
      .getByRole("button", { name: /USDC on Stellar.*Unlock/ })
      .waitFor();
    await shot("assets-locked-" + width);
    await previews
      .getByRole("button", { name: /USDC on Stellar.*Unlock/ })
      .press("Enter");
    const nativeDialog = p.getByRole("dialog");
    await nativeDialog
      .getByRole("button", { name: "Stellar", pressed: true })
      .waitFor();
    assert.doesNotMatch(await nativeDialog.innerText(), /mainnet|klyro/i);
    await click("Use passkey");
    const copiedWallet = async (network: string) => {
      await p.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (value: string) => {
              Object.assign(window, { copiedWallet: value });
            },
          },
        });
      });
      await nativeDialog
        .getByRole("button", { name: "Copy " + network + " address" })
        .click();
      const value = await p.evaluate(
        () => (window as Window & { copiedWallet?: string }).copiedWallet,
      );
      assert(value && !(await nativeDialog.innerText()).includes(value));
      return value;
    };
    await nativeDialog.getByText("Activation needed").waitFor();
    await nativeDialog
      .getByRole("button", { name: "Copy Stellar address" })
      .waitFor();
    await shot("activation-" + width);
    stellarState = "offline";
    await click("Check again");
    await nativeDialog.getByText("Couldn’t check account").waitFor();
    stellarState = "active";
    await click("Check again");
    await nativeDialog.getByText("Account active").waitFor();
    await shot("mainnet-stellar-" + width);
    await nativeDialog.getByText("12.5 XLM").waitFor();
    const stellarAddress = await copiedWallet("Stellar");
    assert.match(stellarAddress, /^G[A-Z2-7]{55}$/);
    await click("Base");
    await nativeDialog.getByText("0.001 ETH").waitFor();
    await nativeDialog.getByText("1.234567 USDC").waitFor();
    const baseAddress = await copiedWallet("Base");
    assert.match(baseAddress, /^0x[0-9a-fA-F]{40}$/);
    const qrPixels = await nativeDialog
      .locator(".qr svg")
      .evaluate(async (svg) => {
        const image = new Image();
        image.src =
          "data:image/svg+xml;charset=utf-8," +
          encodeURIComponent(new XMLSerializer().serializeToString(svg));
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 400;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, 400, 400);
        ctx.drawImage(image, 32, 32, 336, 336);
        return Array.from(ctx.getImageData(0, 0, 400, 400).data);
      });
    assert.equal(
      jsQR(new Uint8ClampedArray(qrPixels), 400, 400)?.data,
      baseAddress,
    );
    assert.equal(
      await nativeDialog
        .getByText("Check the network before receiving.")
        .count(),
      0,
    );

    await shot("mainnet-base-" + width);
    const picker = nativeDialog.getByRole("group", {
      name: "Receiving network",
    });
    assert.equal(await picker.locator(".assetIcon").count(), 3);
    await picker.getByRole("button", { name: "Sui" }).press("Enter");
    await picker.getByRole("button", { name: "Sui", pressed: true }).waitFor();
    await nativeDialog.locator(".qr").waitFor();
    assert.match(await copiedWallet("Sui"), /^0x[0-9a-fA-F]{64}$/);
    await shot("wallet-picker-" + width);
    await p.keyboard.press("Escape");
    await click("Refresh balance");
    if (width === 390) await mobile.click();
    const funded = previews.getByRole("button", {
      name: /USDC on Base, 1.234567/,
    });
    await funded.press("Enter");
    const amountCard = p.locator(".balance strong");
    await amountCard.getByText(".234567", { exact: true }).waitFor();
    assert.equal(await amountCard.textContent(), "$1.234567");
    const logo = (width === 390 ? mobile : funded).locator(".coinFace");
    assert.equal(
      await logo.evaluate((el) => getComputedStyle(el).animationName),
      "none",
    );
    await p.emulateMedia({ reducedMotion: "no-preference" });
    assert.equal(
      await logo.evaluate((el) => getComputedStyle(el).animationName),
      "coinShake",
    );
    await p.emulateMedia({ reducedMotion: "reduce" });
    if (width === 390) {
      await shot("swipe-funded-" + width);
      await mobile.press("ArrowDown");
      assert.match(
        (await mobile.getAttribute("aria-label")) ?? "",
        /SUI on Sui/,
      );
      await mobile.press("ArrowUp");
      assert.match(
        (await mobile.getAttribute("aria-label")) ?? "",
        /USDC on All networks/,
      );
      await mobile.press("ArrowDown");
      await mobile.press("ArrowDown");
      await mobile.click();
    }
    for (const [name, price] of [
      ["XLM", "$1.5625"],
      ["ETH", "$0.086286"],
      ["USDC on Base", "$1.234567"],
    ]) {
      await previews
        .getByRole("button", { name: new RegExp("^" + name) })
        .press("Enter");
      await amountCard
        .getByText(price.slice(price.indexOf(".")), { exact: true })
        .waitFor({ timeout: 4000 });
      assert.equal(await amountCard.textContent(), price);
      await shot("dollars-" + name.split(" ")[0] + "-" + width);
      if (width === 390) await mobile.click();
    }
    const allUSDC = previews.getByRole("button", {
      name: /USDC on All networks/,
    });
    await allUSDC.press("Enter");
    await p
      .locator(".balanceLabel")
      .getByText(/USDC · All networks/)
      .waitFor();
    assert.equal(await amountCard.textContent(), "$1.234567");
    await shot("total-usdc-" + width);
    await p
      .locator(".actions")
      .getByRole("button", { name: "Send", exact: true })
      .click();
    await nativeDialog
      .getByRole("button", { name: "Base", exact: true })
      .waitFor();
    await p.keyboard.press("Escape");
    if (width === 390) await mobile.click();
    await funded.press("Enter");
    if (width === 390) await mobile.click();
    const bounds = await previews.boundingBox();
    assert(bounds && bounds.height <= 60);
    assert.equal(await previews.getByRole("button").count(), 7);
    await shot("assets-unlocked-" + width);
    const firstLogo = previews.getByRole("button", { name: /USDC on Sui/ });
    const origin = await funded.boundingBox(),
      target = await firstLogo.boundingBox();
    assert(origin && target && bounds.width <= 253);
    await p.evaluate(() => {
      const original = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        document.body.dataset.ticks = String(
          Number(document.body.dataset.ticks || 0) + 1,
        );
        original.apply(this, args);
      };
    });
    const start = origin.x + origin.width / 2,
      end = target.x + target.width / 2,
      y = origin.y + origin.height / 2;
    if (width === 390) {
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: start, y }],
      });
      for (let i = 1; i <= 6; i++)
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: start + ((end - start) * i) / 6, y }],
        });
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    } else {
      await p.mouse.move(start, y);
      await p.mouse.down();
      await p.mouse.move(end, y, { steps: 10 });
      await p.mouse.up();
    }
    await previews
      .locator("button:first-child[aria-pressed=true]")
      .waitFor({ timeout: 3000 });
    assert(Number(await p.locator("body").getAttribute("data-ticks")) > 0);
    assert.equal(await nativeDialog.count(), 0);
    await shot("reordered-" + width);
    await funded.press("Alt+ArrowRight");
    await previews
      .locator("button:nth-child(2)[aria-pressed=true]")
      .waitFor({ timeout: 3000 });
    assert.equal(
      await p.evaluate(
        () =>
          JSON.parse(
            localStorage.getItem(
              Object.keys(localStorage).find((k) =>
                k.startsWith("treyl.logoOrder.v1."),
              )!,
            )!,
          )[1],
      ),
      "Base-usdc",
    );
    if (width === 390) await mobile.click();
    await click("Hide balance");
    assert.equal(await previews.locator("[data-funded]").count(), 0);
    assert.doesNotMatch(await previews.innerText(), /12.5|0.001|1.234567/);
    await click("Show balance");
    await click("Receive");
    assert.equal(await copiedWallet("Base"), baseAddress);
    await click("Stellar");
    assert.equal(await copiedWallet("Stellar"), stellarAddress);
    await p.keyboard.press("Escape");
    const sendButton = p
      .locator(".actions")
      .getByRole("button", { name: "Send", exact: true });
    await sendButton.press("Enter");
    await nativeDialog
      .getByRole("button", { name: "Base", pressed: true })
      .waitFor();
    await nativeDialog
      .getByRole("button", { name: "USDC", pressed: true })
      .waitFor();
    const alternate = process.env.TREYL_ALTERNATE_FIXTURES === "1";
    const baseAsset = alternate ? "ETH" : "USDC",
      stellarAsset = alternate ? "USDC" : "XLM";
    if (alternate)
      await nativeDialog
        .getByRole("button", { name: "ETH", exact: true })
        .click();
    const receiver = "0x" + "2".repeat(40);
    const coin = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
    const blockHash = "0x" + "1".repeat(64);
    let signedHash = "",
      input = "";
    await p.route("https://mainnet.base.org/**", async (route) => {
      const { id, method, params } = route.request().postDataJSON();
      const common = {
        blockNumber: "0xa",
        blockHash,
        from: baseAddress,
        to: alternate ? receiver : coin,
        transactionIndex: "0x0",
        transactionHash: signedHash,
        type: "0x2",
      };
      const results: Record<string, unknown> = {
        eth_getCode: "0x",
        eth_chainId: "0x2105",
        eth_getBalance: "0x38d7ea4c68000",
        eth_estimateGas: "0x10000",
        eth_getTransactionCount: "0x1",
        eth_maxPriorityFeePerGas: "0xf4240",
        eth_blockNumber: "0xd",
        eth_getBlockByNumber: {
          baseFeePerGas: "0xf4240",
          number: "0xa",
          hash: blockHash,
          transactions: signedHash ? [signedHash] : [],
          timestamp: "0x6553f100",
        },
        eth_getTransactionByHash: {
          ...common,
          chainId: "0x2105",
          hash: signedHash,
          input,
          value: alternate ? toHex(10000000000000n) : "0x0",
          nonce: "0x1",
        },
        eth_getTransactionReceipt: {
          ...common,
          status: "0x1",
          gasUsed: "0xea60",
          effectiveGasPrice: "0x1e8480",
          l1Fee: "0x100",
          logs: [
            {
              ...common,
              removed: false,
              address: coin,
              logIndex: "0x0",
              topics: [
                keccak256(toHex("Transfer(address,address,uint256)")),
                pad(baseAddress as Hex),
                pad(receiver as Hex),
              ],
              data: toHex(1000000n, { size: 32 }),
            },
          ],
        },
      };
      if (method === "eth_call")
        results[method] = toHex(
          params[0].data?.startsWith("0x70a08231") ? 1234567n : 1n,
          { size: 32 },
        );
      if (method === "eth_sendRawTransaction") {
        assert.equal(
          await recoverTransactionAddress({ serializedTransaction: params[0] }),
          baseAddress,
        );
        const parsed = parseTransaction(params[0]);
        assert.equal(parsed.chainId, 8453);
        input = parsed.data ?? "0x";
        signedHash = keccak256(params[0]);
        results[method] = signedHash;
      }
      if (!(method in results)) return route.abort();
      await route.fulfill({
        json: { id, jsonrpc: "2.0", result: results[method] },
      });
    });
    await nativeDialog.getByLabel("Recipient address").fill(receiver);
    await nativeDialog
      .getByLabel(baseAsset + " amount")
      .fill(alternate ? "0.00001" : "1");
    await click("Review payment");
    await nativeDialog.getByText(/Estimated fee/).waitFor();
    await shot((alternate ? "alternate-" : "") + "withdraw-base-" + width);
    await click("Sign and send " + baseAsset);
    await nativeDialog.getByText("Confirmed", { exact: true }).waitFor();
    await p.keyboard.press("Escape");
    const recipient = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 4));
    let envelope = "",
      digest = "";
    await p.route("https://horizon.stellar.org/**", async (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      let json: unknown;
      if (path === "/") json = { network_passphrase: Networks.PUBLIC };
      else if (path.startsWith("/accounts/")) {
        const id = path.split("/")[2];
        json = {
          id,
          sequence: "100",
          data: {},
          signers: [{ key: id, weight: 1 }],
          thresholds: { med_threshold: 1 },
          balances: [
            {
              asset_type: "native",
              balance: "12.5000000",
              selling_liabilities: "0.0000000",
            },
            {
              asset_type: "credit_alphanum4",
              asset_code: "USDC",
              asset_issuer:
                "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
              balance: "9.0000000",
              selling_liabilities: "0",
              buying_liabilities: "0",
              limit: "100",
              is_authorized: true,
            },
          ],
          subentry_count: 0,
          num_sponsored: 0,
          num_sponsoring: 0,
        };
      } else if (path === "/ledgers")
        json = {
          _embedded: {
            records: [
              { base_reserve_in_stroops: 5000000, base_fee_in_stroops: 100 },
            ],
          },
        };
      else if (path === "/fee_stats") json = { fee_charged: { p90: "100" } };
      else if (path === "/transactions" && req.method() === "POST") {
        envelope = new URLSearchParams(req.postData()!).get("tx")!;
        const tx = TransactionBuilder.fromXDR(envelope, Networks.PUBLIC);
        assert(
          Keypair.fromPublicKey(stellarAddress).verify(
            tx.hash(),
            tx.signatures[0].signature,
          ),
        );
        digest = Buffer.from(tx.hash()).toString("hex");
        json = { hash: digest };
      } else if (digest && path === "/transactions/" + digest)
        json = {
          hash: digest,
          successful: true,
          source_account: stellarAddress,
          operation_count: 1,
          fee_charged: "100",
          created_at: new Date().toISOString(),
          memo_type: "none",
          envelope_xdr: envelope,
        };
      else return route.abort();
      await route.fulfill({ json });
    });
    if (width === 390) await mobile.click();
    await previews
      .getByRole("button", { name: /XLM on Stellar/ })
      .press("Enter");
    await sendButton.press("Enter");
    if (alternate)
      await nativeDialog
        .getByRole("button", { name: "USDC", exact: true })
        .click();
    await nativeDialog.getByLabel("Recipient address").fill(recipient);
    await nativeDialog.getByLabel(stellarAsset + " amount").fill("1.25");
    await click("Review payment");
    await nativeDialog.getByText(/Maximum fee/).waitFor();
    await shot((alternate ? "alternate-" : "") + "withdraw-review-" + width);
    await click("Sign and send " + stellarAsset);
    await nativeDialog.getByText("Confirmed", { exact: true }).waitFor();
    await shot((alternate ? "alternate-" : "") + "withdraw-confirmed-" + width);
    await p.keyboard.press("Escape");
    if (width === 390) await mobile.click();
    await previews.getByRole("button", { name: /SUI on Sui/ }).press("Enter");
    await sendButton.press("Enter");
    await nativeDialog
      .getByRole("button", { name: "SUI", exact: true, pressed: true })
      .waitFor();
    await p.keyboard.press("Escape");
    await click("Show overview");
    await click("Activity");
    await p
      .locator(".withdrawReceipt")
      .getByText("Confirmed", { exact: true })
      .nth(1)
      .waitFor();
    await shot("withdraw-history-" + width);
    await p.evaluate(() => {
      const key = Object.keys(localStorage).find((k) =>
        k.startsWith("treyl.withdraw.v1.0x"),
      )!;
      const record = JSON.parse(localStorage.getItem(key)!);
      localStorage.setItem(key, JSON.stringify({ ...record, amount: "23" }));
    });
    await click("Home");
    await click("Activity");
    await p.getByText(/Unverified · Check before retrying/).waitFor();
    const list = p.locator(".transferList");
    await list.getByText("+12.500001 USDC").waitFor();
    await click("Today");
    assert.equal(await list.locator(".line").count(), 1);
    await shot("time-wheel-" + width);
    await click("Yesterday");
    await click("Received");
    await click("USDC");
    await list.getByText("+12.500001 USDC").waitFor();
    await click("Choose dates");
    await p.getByLabel("From", { exact: true }).fill(priorKey);
    await p
      .getByLabel("To (optional)")
      .fill(new Date().toLocaleDateString("sv-SE"));
    await shot("time-calendar-" + width);
    await click("Apply dates");
    await click("All assets");
    await click("All");
    assert.equal(await list.locator(".line").count(), 2);
    await p.locator('.dayWheel [aria-current="date"]').press("ArrowLeft");
    await p.keyboard.press("Enter");
    assert.equal(await list.locator(".line").count(), 1);
    await list.locator(".line").press("Enter");
    await p.getByText(/Verified · .12.500001 USDC/).waitFor();
    await p.keyboard.press("Escape");
    await click("Home");
    await click("Send");
    const sendDialog = p.getByRole("dialog");
    const destination = sendDialog.getByLabel("Recipient address");
    await destination.fill("0x" + "2".repeat(64));
    await sendDialog.getByLabel("USDC amount").fill("1");
    await sendDialog
      .getByRole("button", { name: "SUI", exact: true })
      .press("Enter");
    const nativeAmount = sendDialog.getByLabel("SUI amount");
    assert.equal(await nativeAmount.inputValue(), "");
    assert.equal(await destination.inputValue(), "0x" + "2".repeat(64));
    await nativeAmount.fill("0.0000000001");
    await click("Review payment");
    await sendDialog.getByText(/up to nine decimal places/).waitFor();
    await click("USDC");
    assert.equal(await sendDialog.getByLabel("USDC amount").inputValue(), "");
    await click("SUI");
    await nativeAmount.fill("0.001");
    assert.doesNotMatch(await sendDialog.innerText(), /testnet/i);
    await shot("send-sui-" + width);
    await sendDialog
      .getByRole("button", { name: "XLM", exact: true })
      .press("Enter");
    assert.equal(await destination.inputValue(), "");
    await sendDialog.getByLabel("XLM amount").fill("1");
    await sendDialog.getByRole("button", { name: "ETH", exact: true }).click();
    assert.equal(await sendDialog.getByLabel("ETH amount").inputValue(), "");
    await sendDialog.getByRole("button", { name: "USDC", exact: true }).click();
    await sendDialog.getByRole("button", { name: /Change network/ }).click();
    await sendDialog
      .getByRole("button", { name: "Base", pressed: true })
      .waitFor();
    await sendDialog.getByRole("button", { name: "Sui", exact: true }).click();
    await sendDialog.getByLabel("USDC amount").waitFor();
    await shot("send-picker-" + width);
    await p.keyboard.press("Escape");
    await click("Send");
    await sendDialog.getByLabel("USDC amount").waitFor();
    await p.keyboard.press("Escape");
    await p.route("**/api/v1/swap/options", (route) =>
      route.fulfill({
        json: [
          {
            chain: "sui",
            chainName: "Sui",
            asset: "USDC",
            decimals: 6,
          },
          { chain: "sui", chainName: "Sui", asset: "SUI", decimals: 9 },
          { chain: "sui", chainName: "Sui", asset: "AUSD", decimals: 6 },
          { chain: "base", chainName: "Base", asset: "USDC", decimals: 6 },
          { chain: "btc", chainName: "Bitcoin", asset: "BTC", decimals: 8 },
          { chain: "stellar", chainName: "Stellar", asset: "XLM", decimals: 7 },
          { chain: "eth", chainName: "Ethereum", asset: "ETH", decimals: 18 },
          { chain: "arb", chainName: "Arbitrum", asset: "ETH", decimals: 18 },
          {
            chain: "stellar",
            chainName: "Stellar",
            asset: "USDC",
            decimals: 7,
          },
          {
            chain: "base",
            chainName: "Base",
            asset: "ETH",
            decimals: 18,
          },
        ],
      }),
    );
    await p.route("**/api/v1/swap/quote", (route) => {
      const body = route.request().postDataJSON();
      if (body.from.chain === "stellar" || body.to.chain === "stellar") {
        const forward = body.from.chain === "stellar";
        assert.match(
          forward ? body.refundTo : body.to.address,
          /^G[A-Z2-7]{55}$/,
        );
        assert.match(
          forward ? body.to.address : body.refundTo,
          /^0x[a-f0-9]{64}$/,
        );
        assert.equal(body.amount, "1");
        return route.fulfill({
          json: { expected: "0.9837", minimum: "0.973863", fee: "0.001" },
        });
      }
      assert.equal(body.amount, "10.000000001");
      assert.equal(body.from.asset, "SUI");
      assert.equal(body.to.asset, "USDC");
      assert.equal(body.refundTo, body.to.address);
      return route.fulfill({
        json: { expected: "5.655527", minimum: "5.598971", fee: "0" },
      });
    });
    await click("Swap");
    const swap = p.getByRole("dialog");
    await swap.waitFor();
    await p.screenshot({ path: dir + "/swap-open-" + width + ".png" });
    assert.equal(await swap.getByRole("link").count(), 0);
    assert.equal(await swap.getByRole("combobox").count(), 2);
    await swap.getByLabel("SUI amount").fill("10.000000001");
    await swap.getByText("≈ 5.655527 USDC").waitFor();
    await p.screenshot({ path: dir + "/quick-swap-" + width + ".png" });
    await swap.getByLabel("SUI amount").fill("0");
    assert.equal(await swap.getByText("≈ 5.655527 USDC").count(), 0);
    const flip = swap.getByRole("button", { name: "Reverse swap" });
    await flip.press("Enter");
    await swap.getByLabel("USDC amount").waitFor();
    assert.equal(await swap.getByLabel("You receive").inputValue(), "sui:SUI");
    await shot("reverse-" + width);
    const offered = await swap
      .getByLabel("You send")
      .locator("option")
      .evaluateAll((rows) =>
        rows.map((row) => (row as HTMLOptionElement).value).sort(),
      );
    assert.deepEqual(
      offered,
      [
        "sui:SUI",
        "sui:USDC",
        "stellar:XLM",
        "stellar:USDC",
        "btc:BTC",
        "base:ETH",
        "eth:ETH",
        "inj:INJ",
      ].sort(),
    );
    assert(
      await swap
        .getByLabel("You send")
        .locator('option[value="inj:INJ"]')
        .isDisabled(),
    );
    await swap.getByLabel("You receive").selectOption("base:ETH");
    assert.equal(
      await swap.getByLabel(/refund address|destination address/i).count(),
      0,
    );
    await swap.getByLabel("You send").selectOption("stellar:USDC");
    await swap.getByLabel("You receive").selectOption("sui:USDC");
    const crossAmount = swap.getByLabel("Amount", { exact: true });
    await crossAmount.fill("1");
    const loadWallets = swap.getByRole("button", { name: "Load my wallets" });
    if (await loadWallets.isVisible()) await loadWallets.press("Enter");
    await swap.getByText("≈ 0.9837 USDC").waitFor();
    assert.equal(await swap.getByRole("textbox").count(), 1);
    await shot("stellar-sui-" + width);
    await crossAmount.fill("0");
    assert.equal(await swap.getByText("≈ 0.9837 USDC").count(), 0);
    await flip.press("Enter");
    await crossAmount.fill("1");
    await swap.getByText("≈ 0.9837 USDC").waitFor();
    await shot("sui-stellar-" + width);
    await p.keyboard.press("Escape");

    await p.route("**/api/v1/bank/init", (route) =>
      route.fulfill({ status: 404, body: "DNS_HOSTNAME_RESOLVED_PRIVATE" }),
    );
    await click("Add money");
    await p.getByText(/Bank service unavailable on this site/).waitFor();
    await shot("bank-offline-" + width);
    await p.unroute("**/api/v1/bank/init");
    await p.keyboard.press("Escape");
    const storageKey = await p.evaluate(
      () =>
        "treyl.bank.orders." +
        JSON.parse(sessionStorage.getItem("treyl.activePasskey.v1")!).address,
    );
    for (const [direction, currency] of [
      ["Add money", "NGN"],
      ["Cash out", "USDC"],
    ]) {
      await click(direction);
      const dialog = p.getByRole("dialog");
      if (direction === "Add money")
        await dialog.getByText("Add $1.00").waitFor();
      assert.doesNotMatch(
        await dialog.innerText(),
        /Current wallet|0x[a-f0-9]{64}/i,
      );
      await shot("confirm-" + currency + "-" + width);
      if (direction === "Add money") await click("Add $1.00");
      await p
        .getByText(
          direction === "Add money"
            ? "Couldn’t check your verification status."
            : "Couldn’t load the bank list.",
          { exact: true },
        )
        .waitFor();
      if (direction === "Cash out") {
        await p.route("**/api/v1/bank/banks", (route) =>
          route.fulfill({ json: [{ Name: "Example", Code: "001" }] }),
        );
        await p.route("**/api/v1/bank/payout-networks", (route) =>
          route.fulfill({
            json: [
              {
                chain: "stellar",
                chainName: "Stellar",
                asset: "USDC",
                decimals: 7,
              },
            ],
          }),
        );
        await p.route("**/api/v1/bank/payout-quote", (route) =>
          route.fulfill({ json: { expectedNgn: 1500, minNgn: 1490 } }),
        );
        await click("Try again");
        await p.getByLabel("Amount in USDC").fill("1");
        await p.getByText("₦1,500", { exact: true }).waitFor();
        assert(await p.getByRole("button", { name: "Continue" }).isDisabled());
        await p.getByLabel("Pay to").fill("001");
        await p.getByLabel("Pay to").press("Enter");
        await p.getByLabel("Account number").fill("1234567890");
        assert(await p.getByRole("button", { name: "Continue" }).isEnabled());
      }
      await shot(currency + "-" + width);
      await p.keyboard.press("Escape");
    }
    await p.route("**/api/v1/bank/customer", (route) =>
      route.fulfill({ json: false }),
    );
    let verifyStatus = 422;
    const phones: string[] = [];
    await p.route("**/api/v1/bank/verify", (route) => {
      phones.push(route.request().postDataJSON().phone);
      return route.fulfill({ status: verifyStatus });
    });
    await click("Add money");
    await click("Add $1.00");
    await p.getByLabel("First name").fill("Example");
    await p.getByLabel("Last name").fill("Person");
    await p.getByLabel("Email").fill("person@example.com");
    await p.getByLabel("Phone").fill("12345");
    await p.getByLabel("NIN", { exact: true }).fill("00000000000");
    await click("Verify identity");
    await p.getByText(/Enter a Nigerian mobile number/).waitFor();
    assert.equal(phones.length, 0);
    await p.getByLabel("Phone").fill("0801 234 5678");
    for (const [status, message] of [
      [422, /couldn’t be verified with these details/],
      [423, /already verified on another account/],
      [503, /temporarily unavailable/],
    ] as const) {
      verifyStatus = status;
      await p.getByLabel("NIN", { exact: true }).fill("00000000000");
      await click("Verify identity");
      await p.getByText(message).waitFor();
      assert.equal(await p.getByLabel("First name").inputValue(), "Example");
      assert.equal(await p.getByLabel("NIN", { exact: true }).inputValue(), "");
    }
    assert.deepEqual(phones, Array(3).fill("08012345678"));
    await shot("verify-" + width);
    await p.keyboard.press("Escape");
    await p.unroute("**/api/v1/bank/customer");
    let awaitingApproval = true;
    await p.route("**/api/v1/bank/customer", (route) =>
      route.fulfill({ json: awaitingApproval ? "pending" : true }),
    );
    const refs: string[] = [];
    await p.route("**/api/v1/bank/orders", (route) => {
      refs.push(route.request().postDataJSON().ref);
      return route.fulfill({ status: 502 });
    });
    await click("Add money");
    await click("Add $1.00");
    await p.getByText(/Verification submitted/).waitFor();
    assert.equal(await p.getByLabel("You send · NGN").count(), 0);
    awaitingApproval = false;
    await click("Check status");
    await p.getByText(/Transfer instructions could not be verified/).waitFor();
    assert.equal(refs.length, 1);
    await click("Check existing deposit");
    await p.getByText(/Transfer instructions could not be verified/).waitFor();
    assert.equal(refs.length, 2);
    assert.equal(refs[0], refs[1]);
    await p.keyboard.press("Escape");
    await p.route("**/api/v1/bank/status", (route) =>
      route.fulfill({
        json:
          width === 390
            ? {
                status: "pending",
                details: { amountNgn: 1090, ExpiresAt: "2025-01-01T00:00:00Z" },
              }
            : { status: "pending", windowClosed: true, details: null },
      }),
    );
    await click("Add money");
    await p.getByText(/Payment window closed/).waitFor();
    assert.equal(await p.getByText("Recover deposit instructions").count(), 0);
    await shot("closed-" + width);
    await click("Archive unpaid request");
    await click("Keep tracking");
    assert.equal(
      await p.evaluate((key) => localStorage.getItem(key), storageKey),
      refs[0],
    );
    await click("Archive unpaid request");
    await Promise.all([
      p.waitForEvent("load"),
      click("I didn’t pay · Archive request"),
    ]);
    await wallet.waitFor();
    assert.equal(
      await p.evaluate((key) => localStorage.getItem(key), storageKey),
      null,
    );
    assert.equal(
      await p.evaluate(
        (key) => localStorage.getItem(key),
        storageKey + ".closed." + refs[0],
      ),
      refs[0],
    );
    const details = {
      Wallet: storageKey.split(".").pop(),
      Bank: "Example Bank",
      AccountName: "Test merchant",
      AccountNumber: "1234567890",
      amountNgn: 1533,
      ExpiresAt: new Date(Date.now() + 120000).toISOString(),
    };
    await p.route("**/api/v1/bank/orders", (route) => {
      refs.push(route.request().postDataJSON().ref);
      return route.fulfill({ json: details });
    });
    await p.route("**/api/v1/bank/status", (route) =>
      route.fulfill({ json: { status: "pending", details } }),
    );
    await click("Add money");
    await click("Add $1.00");
    await p.getByText(/Example Bank/).waitFor();
    await p.getByText("₦1,533").waitFor();
    assert.notEqual(refs[2], refs[0]);
    await p.keyboard.press("Escape");
    await click("Add money");
    await p.getByText(/Example Bank/).waitFor();
    assert.equal(refs.length, 3);
    for (const [status, pattern] of [
      ["pending", /Wallet destination unverified/],
      ["received", /Transfer processing/],
      ["settlement_review", /Wallet credit needs review/],
    ] as const) {
      await p.keyboard.press("Escape");
      await p.route("**/api/v1/bank/status", (r) =>
        r.fulfill({
          json: { status, details: { ...details, Wallet: undefined } },
        }),
      );
      await click("Add money");
      await p.getByText(pattern).waitFor();
      assert.doesNotMatch(
        await p.locator("body").innerText(),
        /Example Bank|1234567890|USDC received in your wallet/,
      );
      await shot(status + "-" + width);
    }
    await p.keyboard.press("Escape");
    await click("Profile");
    assert.equal(await p.getByText(/Move account/i).count(), 0);
    await shot("profile-" + width);
    await p.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async () => {} },
      }),
    );
    await click("Copy");
    await p.getByText("Address copied", { exact: true }).waitFor();
    await p.getByRole("button", { name: /Cards Personal/ }).click();
    await p.getByRole("heading", { name: "Cards" }).waitFor();
    await shot("cards-" + width);
    await click("Home");
    await click("Profile");
    await p.getByLabel("Display name on this device").fill("Example");
    const key = await p.evaluate(() =>
      Object.keys(localStorage).find((k) => k.startsWith("treyl.public.")),
    );
    assert(key);
    const original = await p.evaluate(
      () =>
        JSON.parse(sessionStorage.getItem("treyl.activePasskey.v1")!).address,
    );
    await click("Sign out");
    assert(await p.evaluate((k) => localStorage.getItem(k), key));
    assert.equal(await wallet.count(), 0);
    await click("Open wallet");
    await p.getByRole("button", { name: "Use passkey" }).waitFor();
    assert.equal(
      await p.getByRole("button", { name: /Create.*wallet/i }).count(),
      0,
    );
    await shot("returning-wallet-" + width);
    assert.equal(
      await p.getByText("Check against a wallet address").count(),
      0,
    );
    await click("Use passkey");
    await wallet.waitFor();
    await click("Together");
    await p.getByLabel("Bill name").fill("Friday dinner");
    await p.getByLabel("Total · USDC").fill("60");
    await p.getByText("$20.00", { exact: true }).waitFor();
    await shot("together-" + width);
    if (await p.getByText("Save draft", { exact: true }).count()) {
      await p.getByLabel("Recipient address").fill("0x" + "1".repeat(64));
      const link = await p.getByLabel("Payment link for $20.00").inputValue();
      assert.equal(
        link,
        root + "/?network=mainnet&pay=0x" + "1".repeat(64) + "&amount=20.00",
      );
      await shot("together-links-" + width);
      await click("Save draft");
      await p.getByText(/Draft saved on this device/).waitFor();
      await click("Home");
      await click("Together");
      await click("Restore draft");
      assert.equal(await p.getByLabel("Total · USDC").inputValue(), "60");
      await click("Delete saved copy");
    }
    await click("Home");
    await click("Toggle theme");
    assert.equal(await p.locator(".themeCurtain").count(), 0);
    assert.equal(await p.locator(".app.dark").count(), 1);
    await shot("dark-" + width);
    await click("Home");
    await click("Toggle theme");
    await click("Profile");
    assert.equal(
      await p.getByLabel("Display name on this device").inputValue(),
      "Example",
    );
    await click("Forget wallet on this browser");
    await shot("forget-" + width);
    await click("Cancel");
    assert(await p.evaluate((k) => localStorage.getItem(k), key));
    const other = await p.context().newPage();
    await other.goto(root);
    await other.evaluate(
      (session) => sessionStorage.setItem("treyl.activePasskey.v1", session),
      await p.evaluate(() => sessionStorage.getItem("treyl.activePasskey.v1")!),
    );
    await other.addInitScript(() => {
      new MutationObserver((changes) => {
        for (const change of changes)
          for (const node of change.addedNodes)
            if (
              node instanceof Element &&
              (node.matches(".landingPage") ||
                node.querySelector(".landingPage"))
            )
              document.documentElement.dataset.landingSeen = "yes";
      }).observe(document, { childList: true, subtree: true });
    });
    await other.reload();
    const otherWallet = other.getByRole("navigation", {
      name: "Wallet navigation",
    });
    await otherWallet.waitFor();
    assert.equal(
      await other.locator("html").getAttribute("data-landing-seen"),
      null,
    );
    await other.goto(root + "/?wallet=Home");
    await other.reload();
    await otherWallet.waitFor();
    assert.equal(
      await other.locator("html").getAttribute("data-landing-seen"),
      null,
    );
    await click("Forget wallet on this browser");
    await click("Forget wallet");
    await otherWallet.waitFor({ state: "detached" });
    await other.close();
    assert.equal(await wallet.count(), 0);
    assert.equal(await p.evaluate((k) => localStorage.getItem(k), key), null);
    await p.reload();
    await click("Open wallet");
    await click("Use passkey");
    await wallet.waitFor();
    assert.equal(
      await p.evaluate(
        () =>
          JSON.parse(sessionStorage.getItem("treyl.activePasskey.v1")!).address,
      ),
      original,
    );
    await click("Profile");
    assert.equal(
      await p.getByLabel("Display name on this device").inputValue(),
      "",
    );
    assert.deepEqual(errors, []);
    await context.close();
  }
} finally {
  await browser.close();
}
