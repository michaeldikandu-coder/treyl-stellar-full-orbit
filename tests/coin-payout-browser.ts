import { chromium } from "playwright";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
const dir =
  "evidence/" +
  new Date().toLocaleDateString("sv-SE", { timeZone: "Africa/Lagos" }) +
  "/coin-payout";
mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  for (const [width, height] of [
    [390, 844],
    [1440, 950],
  ]) {
    const context = await browser.newContext({ reducedMotion: "reduce" });
    const p = await context.newPage();
    p.setDefaultTimeout(25000);
    p.setDefaultNavigationTimeout(150000);
    await context.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === "localhost" && !u.pathname.startsWith("/api/"))
        return route.continue();
      return route.abort();
    });

    await p.route("**/api/v1/history/base/*", (r) => r.fulfill({ json: [] }));
    await p.route("https://horizon.stellar.org/**", (r) =>
      r.fulfill({ json: { _embedded: { records: [] } } }),
    );
    p.on("pageerror", (e) => console.error(e.name));
    const errors: Error[] = [];
    p.on("console", (m) => {
      if (m.type() === "warning") console.log(m.text().slice(0, 95));
    });
    p.on("pageerror", (e) => errors.push(e));
    await p.route("**/api/v1/activity/*", (r) => r.fulfill({ json: [] }));
    await p.route("**/api/v1/market/*", (r) =>
      r.fulfill({
        json: {
          micros: "500000",
          source: "Binance",
          asOf: Date.now(),
          cached: false,
        },
      }),
    );
    await p.route("**/api/v1/bank/*", (r) => r.abort());
    let prompts = 0;
    await p.route("**/api/v1/bank/challenge", (r) =>
      r.fulfill({ json: "1".repeat(64) }),
    );
    await p.route("**/api/v1/bank/authenticate", (r) => {
      prompts++;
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
    await p.goto(root + "/?wallet=Home", { waitUntil: "domcontentloaded" });
    const wallet = p.getByRole("navigation", { name: "Wallet navigation" });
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

    const rpc = /\/sui\.rpc\./;
    await p.route(rpc, async (r) => {
      const url = r.request().url();
      const headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-expose-headers": "grpc-status",
        "content-type": "application/grpc-web+proto",
        "grpc-status": "0",
      };
      if (r.request().method() === "OPTIONS") return r.fulfill({ headers });
      const frame = (kind: number, msg: Buffer) =>
        Buffer.concat([Buffer.from([kind, 0, 0, 0, msg.length]), msg]);
      const respond = (msg: Buffer) =>
        r.fulfill({
          headers,
          body: Buffer.concat([
            frame(0, msg),
            frame(128, Buffer.from("grpc-status: 0\r\n")),
          ]),
        });
      const chain = Buffer.from("4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S");
      if (url.endsWith("GetServiceInfo"))
        return respond(Buffer.concat([Buffer.from([10, chain.length]), chain]));
      if (url.endsWith("GetBalance")) {
        const usdc = r.request().postDataBuffer()?.includes("USDC");

        let amount = usdc ? 2000000 : 0;
        const bytes = [24];
        while (amount >= 128) {
          bytes.push(128 | (amount & 127));
          amount >>>= 7;
        }
        bytes.push(amount);
        return respond(Buffer.from([10, bytes.length, ...bytes]));
      }
      return r.abort();
    });
    await click("Create my first wallet");
    await wallet.waitFor();
    let created = 0,
      cancelled = 0,
      quoted = false;
    const details = {
      WalletFunding: false,
      RefundTo: "",
      ExpectedNgn: "2900",
      Chain: "sui",
      Asset: "USDC",
      Amount: "2",
      Address: "0x" + "a".repeat(64),
      AccountName: "Test recipient",
      AccountNumber: "7890",
      Memo: "",
      ExpiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    await p.route("**/api/v1/bank/banks", (r) =>
      r.fulfill({
        json: ["100004", "100033", "090405", "090267", "058", "044"].map(
          (Code, i) => ({
            Code,
            Name: [
              "OPay",
              "PalmPay",
              "Moniepoint",
              "Kuda",
              "GTBank",
              "Access Bank",
            ][i],
          }),
        ),
      }),
    );
    await p.route("**/api/v1/bank/payout-networks", (r) =>
      r.fulfill({
        json: [
          { chain: "sui", chainName: "Sui", asset: "USDC", decimals: 6 },
          {
            chain: "stellar",
            chainName: "Stellar",
            asset: "USDC",
            decimals: 7,
          },
          { chain: "example", chainName: "Example", asset: "EX", decimals: 4 },
        ],
      }),
    );
    await p.route("**/api/v1/bank/holder", (r) =>
      r.fulfill({ json: "Test recipient" }),
    );
    await p.route("**/api/v1/bank/payout-quote", (r) => {
      const { from } = r.request().postDataJSON();
      if (from.chain === "stellar") assert(!from.refundTo);
      if (from.amount === "1")
        return r.fulfill({
          status: 400,
          json: { code: "below_minimum", error: "Minimum is 2 USDC." },
        });
      quoted = true;
      return r.fulfill({ json: { expectedNgn: 2900, minNgn: 2860 } });
    });
    await p.route("**/api/v1/bank/payouts", (r) => {
      const body = r.request().postDataJSON();
      assert(
        quoted &&
          body.from.refundTo.startsWith("0x") &&
          !Object.hasOwn(body, "amountNgn"),
      );
      created++;
      details.WalletFunding = created === 1;
      details.RefundTo = body.from.refundTo;
      return r.fulfill({ json: details });
    });
    let phase = "awaiting_deposit";
    await p.route("**/api/v1/bank/activity", (r) =>
      r.fulfill({
        json:
          phase === "success"
            ? [
                {
                  ID: "test",
                  Kind: "payouts",
                  Asset: "USDC",
                  Value: "2888.50",
                  State: "Paid",
                  Timestamp: new Date().toISOString(),
                  Hash: "test",
                },
              ]
            : [],
      }),
    );
    await p.route("**/api/v1/bank/status", (r) =>
      r.fulfill({
        json: {
          status: phase,
          details:
            phase === "success" ? { ...details, paidNgn: "2888.5" } : details,
        },
      }),
    );
    await p.route("**/api/v1/bank/cancel-payout", (r) => {
      cancelled++;
      return r.fulfill({ json: true });
    });
    await p.evaluate(() => {
      const owner = JSON.parse(
        sessionStorage.getItem("treyl.activePasskey.v1")!,
      ).address;
      localStorage.setItem(
        "treyl.cash.convert.v1." + owner,
        JSON.stringify({ hash: "fixture" }),
      );
    });
    await click("Cash out");
    const dlg = p.getByRole("dialog");
    const picker = dlg.getByLabel("Payout coin");
    await picker.waitFor();
    assert.equal(await dlg.getByText(/Previous transfer/).count(), 0);
    assert.equal(await picker.locator("option").count(), 3);
    await picker.selectOption("stellar:USDC");
    await dlg.getByLabel("Amount in USDC").fill("1");
    await dlg.getByText("Minimum is 2 USDC.").waitFor();
    assert.equal(await dlg.getByText("Quote unavailable").count(), 1);
    assert.equal(await dlg.getByRole("alert").count(), 0);
    await shot("failure-" + width);
    await dlg.getByRole("button", { name: "Edit amount" }).press("Enter");
    assert.equal(await dlg.getByLabel("Amount in USDC").inputValue(), "1");
    await click("Sui");
    await shot("before-" + width);
    await click("Use all 2 USDC");
    await dlg.getByText("₦2,900", { exact: true }).waitFor();
    await dlg.getByText(/₦2,860/).waitFor();
    await dlg.getByRole("button", { name: "OPay", exact: true }).press("Enter");
    await dlg.getByLabel("Account number").fill("1234567890");
    assert.equal(prompts, 0);
    assert.equal(created, 0);
    await dlg.evaluate((e) => (e.scrollTop = 0));
    await shot("quote-" + width);
    let pendingRef = "";
    await p.route(
      "**/api/v1/bank/payouts",
      (r) => {
        pendingRef = r.request().postDataJSON().ref;
        return r.fulfill({ status: 503, json: {} });
      },
      { times: 1 },
    );
    await p.route(
      "**/api/v1/bank/status",
      (r) => r.fulfill({ json: { status: "pending", details: null } }),
      { times: 1 },
    );
    await dlg.getByRole("button", { name: "Cash out", exact: true }).click();
    await dlg.getByText("Payout unconfirmed. Don’t send funds.").waitFor();
    assert.equal(await dlg.getByRole("alert").count(), 0);
    await dlg.getByRole("button", { name: "Back", exact: true }).click();
    assert.equal(await dlg.getByLabel("Amount in USDC").inputValue(), "2");
    assert.equal(
      await dlg.getByLabel("Account number").inputValue(),
      "1234567890",
    );
    await dlg.getByText("₦2,900", { exact: true }).waitFor();
    await p.route(
      "**/api/v1/bank/payouts",
      (r) => {
        assert(pendingRef && r.request().postDataJSON().ref === pendingRef);
        return r.fallback();
      },
      { times: 1 },
    );
    await dlg.getByRole("button", { name: "Cash out", exact: true }).click();
    await dlg.getByText(/Test recipient/).waitFor();
    await dlg.getByRole("button", { name: "Cash out", exact: true }).waitFor();
    assert.equal(await dlg.getByText(details.Address).count(), 0);
    await dlg.getByText("0 SUI if eligible").waitFor();
    await shot("deposit-" + width);
    assert(await dlg.evaluate((e) => e.scrollWidth <= e.clientWidth));
    await p.keyboard.press("Escape");
    await dlg.getByText("Close and keep tracking").waitFor();
    await click("I haven’t sent funds · Cancel payout");
    await dlg.getByText("Cash out cancelled").waitFor();
    await shot("cancelled-" + width);
    await click("Done");
    await dlg.waitFor({ state: "hidden" });
    assert.equal(created, 1);
    assert.equal(cancelled, 1);
    {
      await click("Cash out");
      await dlg.getByLabel("Amount in USDC").fill("2");
      await click("OPay");
      await dlg.getByLabel("Account number").fill("1234567890");
      await dlg.getByRole("button", { name: "Cash out", exact: true }).click();
      await click("I’ve sent it");
      await dlg.getByText("Confirming payment").waitFor();
      await shot("waiting-" + width);
      assert.equal(await dlg.getByText(details.Address).count(), 0);
      phase = "converting";
      await dlg.getByText("Processing payout").waitFor();
      phase = "success";
      await dlg.getByText("Cash out successful").waitFor();
      await dlg.getByText("₦2,888.50").waitFor();
      await shot("paid-" + width);
      await click("Done");
      await p
        .locator(".feed .serviceLine")
        .getByText("₦2,888.50")
        .first()
        .waitFor();
      await p
        .locator(".feed .serviceLine")
        .first()
        .evaluate((el) =>
          el.scrollIntoView({ block: "center", behavior: "instant" }),
        );
      await shot("activity-" + width);
      assert.equal(created, 2);
      assert.equal(cancelled, 1);
    }
    await dlg.waitFor({ state: "hidden" });
    await p.evaluate(() => {
      const owner = JSON.parse(
        sessionStorage.getItem("treyl.activePasskey.v1")!,
      ).address;
      const key = "treyl.bank.payouts." + owner;
      if (localStorage.getItem(key))
        throw Error("Completed payout still active");
      const ref = "e".repeat(64);
      localStorage.setItem(key, ref);
      localStorage.setItem(key + ".coin." + ref, "1");
    });
    await p.route("**/api/v1/bank/status", (r) =>
      r.fulfill({ json: { status: "pending", details: null } }),
    );
    await click("Cash out");
    await dlg.getByLabel("Account number").waitFor();
    assert.equal(await dlg.getByText("Retry original payout").count(), 0);
    assert.doesNotMatch(
      await dlg.innerText(),
      /use the same amount|enter the original transfer details/i,
    );
    await shot("resume-" + width);
    await p.keyboard.press("Escape");
    await dlg.waitFor({ state: "hidden" });
    await p.route("**/api/v1/bank/status", (r) =>
      r.fulfill({
        json: { status: "failed", details: { ...details, refundReview: true } },
      }),
    );
    await click("Cash out");
    await dlg.getByText("Cash out failed").waitFor();
    assert.equal(await dlg.getByRole("alert").count(), 0);
    assert.equal(await dlg.getByText(details.Address).count(), 0);
    await shot("failed-" + width);
    await click("Done");
    assert.equal(created, 2);
    await dlg.waitFor({ state: "hidden" });
    const key = await p.evaluate(() => {
      const key =
        "treyl.bank.payouts." +
        JSON.parse(sessionStorage.getItem("treyl.activePasskey.v1")!).address;
      const id = "c".repeat(64);
      localStorage.setItem(key, id);
      localStorage.setItem(key + ".coin." + id, "1");
      return key;
    });
    await p.route("**/api/v1/bank/status", (r) =>
      r.fulfill({ json: { status: "expired", unfunded: true, details: null } }),
    );
    await click("Cash out");
    await dlg.getByLabel("Account number").waitFor();
    assert.equal(await p.evaluate((k) => localStorage.getItem(k), key), null);
    assert.equal(created, 2);
    await dlg.getByRole("button", { name: "OPay", exact: true }).waitFor();
    await shot("expired-reset-" + width);
    await p.keyboard.press("Escape");
    await dlg.waitFor({ state: "hidden" });
    await p.route("**/api/v1/swap/options", (r) =>
      r.fulfill({ json: [{ chain: "sui", asset: "SUI" }] }),
    );
    await p.route("**/api/v1/swap/sui/status", (r) =>
      r.fulfill({
        json: { deposit: "mock", minimum: "0.3", status: "awaiting_deposit" },
      }),
    );
    await p.evaluate(() => {
      const owner = JSON.parse(
        sessionStorage.getItem("treyl.activePasskey.v1")!,
      ).address;
      localStorage.setItem(
        "treyl:mainnet:swap:" + owner,
        JSON.stringify({
          id: "mock",
          amount: "0.6",
          from: "SUI",
          to: "USDC",
          digest: "test",
          minimum: "0.3",
          deposit: "mock",
        }),
      );
    });
    await click("Swap");

    await dlg.getByText("Confirming transfer").waitFor();
    assert.equal(await dlg.getByRole("link").count(), 0);
    await shot("swap-pending-" + width);
    await p.keyboard.press("Escape");
    await p.locator(".feed .serviceLine").getByText("0.6 SUI").waitFor();
    assert.equal(prompts, 1);
    assert.deepEqual(errors, []);
    console.log("passed", width);
    await context.close();
  }
} finally {
  await browser.close();
}
