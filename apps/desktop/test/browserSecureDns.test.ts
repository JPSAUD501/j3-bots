// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the app's settings file is read as the app wrote it.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication } from "playwright-core";
import { launch, linkTo, mainWindow, pairFromLink, STEP } from "./electron.ts";

// Secure DNS in the desktop app (decision 0161), as the person sets it in
// Settings → Browser → Privacy and security: a service picked from the list is the one
// Electron's resolver asks, and is kept for the computer; an address that is
// not https: is refused, and changes nothing; turned off, the computer's
// resolver alone is asked. What the app hands `app.configureHostResolver` is
// what is checked: no DNS-over-HTTPS service is asked, nothing leaves the
// computer. Needs the web client built and a display (`xvfb-run`), as the
// smoke does.

/** What the app has handed Electron's resolver since `recordResolver`, as JSON. */
const resolverCalls = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(() => JSON.stringify(Reflect.get(globalThis, "resolverCalls") ?? [])),
  );

/** Records what the app hands `app.configureHostResolver` from now on, and still hands it on. */
const recordResolver = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ app }) => {
      const calls: Array<unknown> = [];
      Reflect.set(globalThis, "resolverCalls", calls);
      const configure = app.configureHostResolver.bind(app);
      app.configureHostResolver = (options) => {
        calls.push(options);
        configure(options);
      };
    }),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("secure DNS in the desktop app", (it) => {
  it.effect(
    "asks the service picked in Settings, keeps it, refuses an address that is not https:, and asks the computer alone once off",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("dns-bot"),
          draft: { name: "DNS Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-dns-" });
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code })]);
        const main = yield* mainWindow(app);
        yield* pairFromLink(main);
        yield* Effect.promise(() =>
          main.getByText(bot.profile.name).first().click({ timeout: STEP }),
        );
        yield* recordResolver(app);
        const handed = (expected: ReadonlyArray<unknown>) =>
          resolverCalls(app).pipe(
            Effect.repeat({
              until: (calls) => calls === JSON.stringify(expected),
              schedule: Schedule.spaced("100 millis"),
            }),
            Effect.timeout(STEP),
            Effect.catch(() =>
              resolverCalls(app).pipe(Effect.flatMap((calls) => Effect.die(`handed ${calls}`))),
            ),
          );
        const quad9 = {
          secureDnsMode: "secure",
          secureDnsServers: ["https://dns.quad9.net/dns-query"],
        };

        yield* Effect.promise(async () => {
          await main.getByRole("button", { name: "Settings" }).click({ timeout: STEP });
          await main
            .getByRole("navigation", { name: "Settings sections" })
            .getByRole("button", { name: "Browser" })
            .click({ timeout: STEP });
          await main.getByRole("button", { name: "Privacy and security" }).click({ timeout: STEP });
          await main
            .getByRole("combobox", { name: "Look up with" })
            .selectOption({ label: "Quad9 (9.9.9.9)" }, { timeout: STEP });
        });
        yield* handed([quad9]);
        const kept: unknown = JSON.parse(
          NodeFS.readFileSync(
            NodePath.join(profile, "J3 Bots Development", "desktop.json"),
            "utf8",
          ),
        );
        assert.deepNestedInclude(kept, {
          browserConnections: {
            secureDns: { _tag: "service", template: "https://dns.quad9.net/dns-query" },
          },
        });

        // Another service at a plain address: refused, and the resolver keeps Quad9.
        yield* Effect.promise(async () => {
          await main
            .getByRole("combobox", { name: "Look up with" })
            .selectOption({ label: "Another service" }, { timeout: STEP });
          await main
            .getByRole("textbox", { name: "The service’s address" })
            .fill("http://dns.example/dns-query", { timeout: STEP });
          await main.getByRole("button", { name: "Use", exact: true }).click({ timeout: STEP });
          await main
            .getByRole("alert")
            .filter({ hasText: "Enter the service’s https:// address." })
            .waitFor({ timeout: STEP });
        });
        assert.strictEqual(yield* resolverCalls(app), JSON.stringify([quad9]));

        // Off: the computer's resolver alone.
        yield* Effect.promise(() =>
          main.getByRole("switch", { name: "Use secure DNS" }).click({ timeout: STEP }),
        );
        yield* handed([quad9, { secureDnsMode: "off", secureDnsServers: [] }]);
      }),
    180_000,
  );
});
