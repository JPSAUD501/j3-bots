// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the made-up profile is written as Chromium writes its files
import * as NodeCrypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { CommandId, ServerOrigin } from "@j3-bots/contracts";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { _electron, type ElectronApplication } from "playwright-core";
import {
  ARGS,
  electronPath,
  environment,
  fakeSite,
  linkTo,
  mainWindow,
  pairFromLink,
  STEP,
} from "./electron.ts";

// Another browser's data brought into the development build's browser, and
// web links the system hands it, as the person sees them: the app finds a
// made-up Chromium profile in the user's configuration folder, Settings →
// Browser shows what it holds, and its bookmarks, its history and the
// sign-ins of the site the person picks come in; a web link a second launch
// is given, as the system starts its web browser, opens in a tab of the
// browser's window. The profile's cookies are encrypted with Chromium's
// fallback key, as where no key store was there, so no system prompt shows.
// Needs the web client built and a display (`xvfb-run`), as the smoke does.
// No real site, and nothing of the session running the check, is touched.

const SITE_PAGE = `<!doctype html><html><head><title>Fake News</title></head><body>news</body></html>`;
const DAY_MS = 86_400_000;
/** `ms` since the epoch as Chromium stores a time: microseconds since 1601. */
const chromiumTime = (ms: number) => (BigInt(ms) + 11_644_473_600_000n) * 1000n;

/** A value as Chromium encrypts it with its fallback key on Linux, in a database of version 24. */
const fallbackEncrypted = (domain: string, value: string) => {
  const key = NodeCrypto.pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1");
  const cipher = NodeCrypto.createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "));
  const digest = NodeCrypto.createHash("sha256").update(domain).digest();
  return Buffer.concat([
    Buffer.from("v10", "latin1"),
    cipher.update(Buffer.concat([digest, Buffer.from(value)])),
    cipher.final(),
  ]);
};

/** A made-up Chrome profile, "Ana", under `config`, as Chrome keeps it there on Linux. */
const writeChromeProfile = Effect.fn(function* (config: string, now: number) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const chrome = path.join(config, "google-chrome");
  const profile = path.join(chrome, "Default");
  yield* fs.makeDirectory(path.join(profile, "Network"), { recursive: true });
  yield* fs.writeFileString(
    path.join(chrome, "Local State"),
    JSON.stringify({ profile: { info_cache: { Default: { name: "Ana" } } } }),
  );
  yield* fs.writeFileString(
    path.join(profile, "Bookmarks"),
    JSON.stringify({
      roots: {
        bookmark_bar: {
          type: "folder",
          name: "Bookmarks bar",
          children: [{ type: "url", name: "Example Docs", url: "https://docs.example.com/" }],
        },
        other: {
          type: "folder",
          name: "Other bookmarks",
          children: [{ type: "url", name: "Example Shop", url: "https://shop.example.org/" }],
        },
      },
    }),
  );
  const history = new DatabaseSync(path.join(profile, "History"));
  history.exec(
    "CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, last_visit_time INTEGER, hidden INTEGER)",
  );
  const visit = history.prepare(
    "INSERT INTO urls (url, title, last_visit_time, hidden) VALUES (?, ?, ?, 0)",
  );
  visit.run("https://docs.example.com/", "Example Docs", chromiumTime(now - DAY_MS));
  visit.run("https://shop.example.org/cart", "Example Shop", chromiumTime(now - 2 * DAY_MS));
  visit.run("https://mail.example.net/", "Example Mail", chromiumTime(now - 3 * DAY_MS));
  history.close();
  const cookies = new DatabaseSync(path.join(profile, "Network", "Cookies"));
  cookies.exec(`
    CREATE TABLE meta (key TEXT, value TEXT);
    INSERT INTO meta VALUES ('version', '24');
    CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT,
      expires_utc INTEGER, has_expires INTEGER, is_secure INTEGER, is_httponly INTEGER,
      samesite INTEGER)`);
  const cookie = cookies.prepare("INSERT INTO cookies VALUES (?, ?, '', ?, '/', ?, 1, 1, 1, 1)");
  const later = chromiumTime(now + 30 * DAY_MS);
  cookie.run(".example.com", "sid", fallbackEncrypted(".example.com", "imported-session"), later);
  cookie.run(
    "shop.example.org",
    "cart",
    fallbackEncrypted("shop.example.org", "three-items"),
    later,
  );
  cookies.close();
});

/** The app's environment on `profile`, its home too, so no browser of the session running the check is found. */
const env = (profile: string) => ({ ...environment(profile), HOME: profile });

/** A second launch on `profile` with `args`, as the system starts the app for a web link. */
const launchAgainWith = (profile: string, ...args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(electronPath(), [...ARGS, ...args], {
        env: env(profile),
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      }),
    );
    return Number(yield* handle.exitCode);
  }).pipe(Effect.scoped, Effect.timeout(STEP));

/** The cookies the browser's shared sign-ins keep, by name. */
const sharedCookies = (app: ElectronApplication) =>
  app.evaluate(async ({ session }) =>
    (await session.fromPartition("persist:j3-browser").cookies.get({})).map(
      (cookie) => `${cookie.domain ?? ""} ${cookie.name}=${cookie.value}`,
    ),
  );

/** The pages the browser's views show, by the path of the window holding each: none for the shelf. */
const pagesShown = (app: ElectronApplication) =>
  app.evaluate(({ BaseWindow, BrowserWindow, WebContentsView }) =>
    BaseWindow.getAllWindows().flatMap((window) =>
      window.contentView.children.flatMap((view) =>
        view instanceof WebContentsView
          ? [
              {
                window:
                  window instanceof BrowserWindow
                    ? (URL.parse(window.webContents.getURL())?.pathname ?? "")
                    : "",
                url: view.webContents.getURL(),
              },
            ]
          : [],
      ),
    ),
  );

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("another browser's data and the system's web links", (it) => {
  it.effect(
    "brings in a profile's history and the sign-ins of the sites picked, and opens a web link the system hands over",
    () =>
      Effect.gen(function* () {
        const origin = yield* Server.origin;
        const bot = yield* (yield* Server.Bots).create({
          commandId: CommandId.make("import-bot"),
          draft: { name: "Import Bot", job: "" },
        });
        const { code } = yield* (yield* Server.Devices).startPairing;
        const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
        const fs = yield* FileSystem.FileSystem;
        const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-import-" });
        yield* writeChromeProfile(profile, yield* Clock.currentTimeMillis);
        const site = yield* fakeSite(SITE_PAGE);

        const app = yield* Effect.acquireRelease(
          Effect.promise(() =>
            _electron.launch({
              executablePath: electronPath(),
              args: [...ARGS, linkTo({ _tag: "pair", server, code })],
              // The home too, so no browser of the session running the check is found.
              env: env(profile),
              timeout: STEP,
            }),
          ),
          (app) => Effect.promise(() => app.close()),
        );
        const page = yield* mainWindow(app);
        const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) =>
          read.pipe(
            Effect.repeat({ until: done, schedule: Schedule.spaced("100 millis") }),
            Effect.timeout(STEP),
            Effect.tapError(() =>
              Effect.promise(() =>
                page
                  .screenshot({ path: `${import.meta.dirname}/../smoke-failure.png` })
                  .catch(() => undefined),
              ),
            ),
          );

        yield* pairFromLink(page);
        yield* Effect.promise(async () => {
          await page.getByText(bot.profile.name).first().waitFor({ timeout: STEP });
          await page.getByRole("button", { name: "Settings" }).click({ timeout: STEP });
          await page
            .getByRole("navigation", { name: "Settings sections" })
            .getByRole("button", { name: "Browser" })
            .click({ timeout: STEP });
          await page
            .getByRole("button", { name: "Bring in from another browser" })
            .click({ timeout: STEP });
          await page.getByRole("radio", { name: "Google Chrome · Ana" }).click({ timeout: STEP });
          await page.getByText("History: 3 pages").waitFor({ timeout: STEP });
          await page.getByText("Bookmarks: 2 bookmarks").waitFor({ timeout: STEP });
          await page.getByRole("button", { name: "Choose sites" }).click({ timeout: STEP });
          await page
            .getByText("Bots are signed in too", { exact: false })
            .waitFor({ timeout: STEP });
          await page.getByRole("checkbox", { name: "example.com" }).click({ timeout: STEP });
          await page
            .getByRole("button", { name: "Bring in", exact: true })
            .click({ timeout: STEP });
          await page.getByText("Added 3 pages to the history.").waitFor({ timeout: STEP });
          await page.getByText("Signed in to 1 site.").waitFor({ timeout: STEP });
          await page.getByText("Added 2 bookmarks.").waitFor({ timeout: STEP });
          // Nothing is left to bring: Bring in went, and focus, which was on it, is on what came.
          assert.strictEqual(
            await page.getByRole("button", { name: "Bring in", exact: true }).count(),
            0,
          );
          await page.waitForFunction(
            () =>
              document.activeElement?.getAttribute("role") === "status" &&
              document.activeElement.textContent?.includes("Added 3 pages to the history.") ===
                true,
            undefined,
            { timeout: STEP },
          );
        });

        // Only the site picked joined the shared sign-ins.
        const kept = yield* Effect.promise(() => sharedCookies(app));
        assert.include(kept, ".example.com sid=imported-session");
        assert.isFalse(kept.some((cookie) => cookie.includes("three-items")));

        // A web link the system starts the app with, as its web browser, opens in a tab of the
        // browser's own window, in the app already running.
        const link = `${site}/from-the-system`;
        assert.strictEqual(yield* launchAgainWith(profile, link), 0);
        yield* until(
          Effect.promise(() => pagesShown(app)),
          (shown) => shown.some((view) => view.window === "/browser" && view.url === link),
        );
        // Its window closes before the app does, as the browser's own check does.
        yield* Effect.promise(() =>
          app.evaluate(({ BrowserWindow }) => {
            for (const window of BrowserWindow.getAllWindows()) {
              if (URL.parse(window.webContents.getURL())?.pathname === "/browser") window.close();
            }
          }),
        );
      }).pipe(Effect.scoped),
    180_000,
  );
});
