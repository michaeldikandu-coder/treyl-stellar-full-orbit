import { chromium } from "playwright";
import { PasskeyKeypair } from "@mysten/sui/keypairs/passkey";

// WebAuthn is confined to a clean, offline browser profile. No user passkey access.
export async function virtualPublisher() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<title>Disposable localhost test</title>",
      }),
    );
    await page.goto("http://localhost:3200");
    const cdp = await page.context().newCDPSession(page);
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
    const credential = await page.evaluate(async () => {
      const created = (await navigator.credentials.create({
        publicKey: {
          rp: { name: "Local Treyl fixture" },
          user: {
            name: "Tester",
            displayName: "Tester",
            id: crypto.getRandomValues(new Uint8Array(16)),
          },
          pubKeyCredParams: [{ alg: -7, type: "public-key" }],
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          authenticatorSelection: {
            residentKey: "required",
            userVerification: "required",
          },
        },
      })) as PublicKeyCredential;
      return {
        key: [
          ...new Uint8Array(
            (
              created.response as AuthenticatorAttestationResponse
            ).getPublicKey()!,
          ),
        ],
        id: [...new Uint8Array(created.rawId)],
      };
    });
    const signer = await PasskeyKeypair.getPasskeyInstance({
      async create() {
        return {
          rawId: new Uint8Array(credential.id).buffer,
          response: {
            getPublicKey: () => new Uint8Array(credential.key).buffer,
          },
        } as PublicKeyCredential & {
          response: AuthenticatorAttestationResponse;
        };
      },
      async get(bytes, id) {
        const assertion = await page.evaluate(
          async ({ challenge, id }) => {
            const reply = (await navigator.credentials.get({
              publicKey: {
                userVerification: "required",
                challenge: new Uint8Array(challenge),
                allowCredentials: [
                  { type: "public-key", id: new Uint8Array(id) },
                ],
              },
            })) as PublicKeyCredential;
            const r = reply.response as AuthenticatorAssertionResponse;
            return {
              authenticatorData: [...new Uint8Array(r.authenticatorData)],
              clientDataJSON: [...new Uint8Array(r.clientDataJSON)],
              signature: [...new Uint8Array(r.signature)],
            };
          },
          { challenge: [...bytes], id: [...id!] },
        );
        return {
          response: {
            authenticatorData: new Uint8Array(assertion.authenticatorData)
              .buffer,
            clientDataJSON: new Uint8Array(assertion.clientDataJSON).buffer,
            signature: new Uint8Array(assertion.signature).buffer,
          },
        } as PublicKeyCredential & { response: AuthenticatorAssertionResponse };
      },
    });
    return { signer, close: () => browser.close() };
  } catch (e) {
    await browser.close();
    throw e;
  }
}
