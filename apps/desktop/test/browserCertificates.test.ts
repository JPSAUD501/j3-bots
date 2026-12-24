// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId, ServerOrigin, type SharedBrowserTab } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication } from "playwright-core";
import {
  bubbleOf,
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// A site that asks for a certificate of the person's (decision 0159), as the
// person meets it: the picker hangs from a chip at the start of the address,
// over the page, with the certificates that fit, the one sent holds for the site, and a prompt on a tab a bot
// comes on stays for the person, whose Cancel sends none and holds too. The
// site's request is Electron's `select-client-certificate` on the tab, raised
// by the test with certificates of its own: a real one would need a
// certificate in the system's store, which a CI runner has not. Needs the web
// client built and a display (`xvfb-run`), as the smoke does.

const PAGE = `<!doctype html><html><head><title>Fake Intranet</title></head>
<body><h1>Fake Intranet</h1></body></html>`;

/**
 * Raises the request of `url` for a certificate on the tab showing `site`,
 * offering one made up for each name, and keeps what the app sends, by its
 * fingerprint or `none`, in the main process's `sentCertificates`.
 */
const asks = (app: ElectronApplication, site: string, url: string, names: ReadonlyArray<string>) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { site, url, names }) => {
        const page = webContents
          .getAllWebContents()
          .find((contents) => contents.getURL().startsWith(site));
        if (page === undefined) return false;
        const principal = (name: string): Electron.CertificatePrincipal => ({
          commonName: name,
          organizations: [],
          organizationUnits: [],
          locality: "",
          state: "",
          country: "",
        });
        const made = (name: string, issuer: string): Electron.Certificate => {
          const certificate: Electron.Certificate = {
            data: "",
            fingerprint: `sha256/${name}`,
            subject: principal(name),
            subjectName: name,
            issuer: principal(issuer),
            issuerName: issuer,
            get issuerCert(): Electron.Certificate {
              return certificate;
            },
            serialNumber: "01",
            validStart: 1_700_000_000,
            validExpiry: 1_900_000_000,
          };
          return certificate;
        };
        const kept: unknown = Reflect.get(globalThis, "sentCertificates");
        const sent = Array.isArray(kept)
          ? kept.filter((value): value is string => typeof value === "string")
          : [];
        Reflect.set(globalThis, "sentCertificates", sent);
        page.emit(
          "select-client-certificate",
          { preventDefault: () => undefined },
          url,
          names.map((name) => made(name, "Fake Staff CA")),
          (certificate?: Electron.Certificate) => sent.push(certificate?.fingerprint ?? "none"),
        );
        return true;
      },
      { site, url, names },
    ),
  ).pipe(
    Effect.filterOrFail(
      (raised) => raised,
      () => "no tab shows the site",
    ),
    Effect.orDie,
  );

const sentCertificates = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate((): ReadonlyArray<string> => {
      const kept: unknown = Reflect.get(globalThis, "sentCertificates");
      return Array.isArray(kept)
        ? kept.filter((value): value is string => typeof value === "string")
        : [];
    }),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("a site that asks for a certificate in the desktop app's browser", (it) => {
  it.effect(
    "asks the person with Chrome's picker, keeps the answer for the site, and keeps the prompt for the person as a bot comes on",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("certificates-bot"),
          draft: { name: "Intranet Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-certificates-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const site = yield* fakeSite(PAGE);
        const browser = yield* Server.Browser;

        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        const sent = (count: number) =>
          sentCertificates(app).pipe(
            Effect.repeat({
              until: (all) => all.length >= count,
              schedule: Schedule.spaced("100 millis"),
            }),
            Effect.timeout(STEP),
          );
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        const page = yield* openBrowser(app, main);
        yield* Effect.promise(async () => {
          const address = page.getByRole("combobox", { name: "Search or type an address" });
          await address.first().click({ timeout: STEP });
          await page.keyboard.insertText(`${site}/`);
          await page.keyboard.press("Enter");
          await page.getByRole("tab", { name: "Fake Intranet" }).waitFor({ timeout: STEP });
        });

        // The picker lists each certificate with its issuer, the first chosen, as Chrome's does.
        yield* asks(app, site, "https://staff.test/", ["Ana Souza", "Ana at the lab"]);
        const prompt = (yield* bubbleOf(app, "site")).getByRole("dialog", {
          name: /asks for a certificate to identify you$/,
        });
        yield* Effect.promise(async () => {
          await prompt.waitFor({ timeout: STEP });
          const first = prompt.getByRole("radio", { name: /^Ana Souza/ });
          await first.waitFor({ timeout: STEP });
          assert.strictEqual(await first.getAttribute("aria-checked"), "true");
          assert.include(await first.textContent(), "Fake Staff CA");
          await prompt.getByRole("radio", { name: /^Ana at the lab/ }).click({ timeout: STEP });
          await prompt.getByRole("button", { name: "Send" }).click({ timeout: STEP });
          await prompt.waitFor({ state: "hidden", timeout: STEP });
        });
        assert.deepStrictEqual(yield* sent(1), ["sha256/Ana at the lab"]);

        // The same site asks again: what the person sent goes, with nothing asked.
        yield* asks(app, site, "https://staff.test/", ["Ana Souza", "Ana at the lab"]);
        assert.deepStrictEqual(yield* sent(2), ["sha256/Ana at the lab", "sha256/Ana at the lab"]);
        assert.isFalse(yield* Effect.promise(() => prompt.isVisible()));

        // Another site asks, and a bot comes on the tab: the prompt stays for the person.
        // The address the person typed held the tab for them until the server published
        // that their hold ended, 10 s on (`BROWSER_PERSON_HOLD_MS`).
        yield* asks(app, site, "https://vpn.test/", ["Ana Souza"]);
        yield* Effect.promise(() => prompt.waitFor({ timeout: STEP }));
        const tab = yield* browser.all.pipe(
          Stream.map(({ tabs }) =>
            tabs.find((tab) => tab.url.startsWith(site) && tab.heldBy === null),
          ),
          Stream.filter((tab): tab is SharedBrowserTab => tab !== undefined),
          Stream.runHead,
          Effect.flatMap(Effect.fromOption),
          Effect.timeout(STEP),
        );
        yield* browser.tools.act(Server.by(bot.id), tab.ref, { action: "click", locator: "h1" });
        assert.isTrue(yield* Effect.promise(() => prompt.isVisible()));

        // Cancel sends none, and that holds for the site too.
        yield* Effect.promise(async () => {
          await prompt.getByRole("button", { name: "Cancel" }).click({ timeout: STEP });
          await prompt.waitFor({ state: "hidden", timeout: STEP });
        });
        assert.strictEqual((yield* sent(3))[2], "none");
        yield* asks(app, site, "https://vpn.test/", ["Ana Souza"]);
        assert.strictEqual((yield* sent(4))[3], "none");
        assert.isFalse(yield* Effect.promise(() => prompt.isVisible()));
      }),
    { timeout: 180_000 },
  );
});
