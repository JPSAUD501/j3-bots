// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserExtensionId, type BrowserHostStatus, type EngineStatus } from "@j3-bots/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import { CHROME_WEB_STORE_PUBLISHER, SiteMode, SwitchableSite } from "@j3-bots/browser/extensions";
import { ServerConfig } from "../../config.ts";
import { Layout } from "../../Layout.ts";
import { Host } from "../../system/Host.ts";
import { chromePlatformOf, ensureChrome } from "./chrome.ts";
import { ensureBundledExtensions } from "./extensions.ts";
import { type FollowedExtensions, makeFollowedExtensions } from "./storeExtensions.ts";
import type { BrowserHostNeeds } from "./hostNeeds.ts";
import { launchServerHost, type ServerHost } from "./ServerHost.ts";

/**
 * Why the server's own browser cannot run:
 *
 * - `sandbox`, `libraries`: the host must be set up first; `j3-bots doctor`
 *   says how.
 * - `download`: the pinned Chrome for Testing could not be downloaded or
 *   was not the pinned one.
 * - `platform`: Chrome for Testing has no build for this system.
 * - `failed`: it would not start, for another reason.
 * - `off`: this server runs no browser of its own: the desktop app that
 *   started it set `J3_BROWSER_SERVER_HOST=off` (local mode, decision 0110).
 */
export class ServerBrowserUnavailable extends Schema.TaggedError<ServerBrowserUnavailable>()(
  "ServerBrowserUnavailable",
  {
    reason: Schema.Literals(["sandbox", "libraries", "download", "platform", "failed", "off"]),
  },
) {}

/** The server's own browser, started when a tab needs it (decision 0110). */
export class ServerBrowser extends Context.Service<
  ServerBrowser,
  {
    /**
     * Starts the browser, downloading it first on its first use, for as long
     * as the scope lives. It runs a page host with no tab yet.
     */
    readonly launch: Effect.Effect<ServerHost, ServerBrowserUnavailable, Scope.Scope>;
    /**
     * Whether the browser can run on this host, now and on every change:
     * checked as the server starts and after each start of the browser,
     * which may download it or find its sandbox blocked. Always ready off
     * Linux, where it needs no setup; none in local mode.
     */
    readonly hostStatus: Stream.Stream<Option.Option<BrowserHostStatus>>;
    /**
     * The extensions from the Chrome Web Store the person's desktops run,
     * which the browser runs too from its next start (decision 0129), and
     * the changes the person said yes to on bots' cards, for the desktops.
     */
    readonly storeExtensions: Omit<FollowedExtensions, "ready">;
  }
>()("@j3-bots/server/browser/server/ServerBrowser") {}

/**
 * The engine's status as clients get it, with whether the server's own
 * browser can run here: the status's `browser` is the server's browser's.
 */
export const withBrowser = (
  status: EngineStatus,
  browser: Option.Option<BrowserHostStatus>,
): EngineStatus => {
  const { browser: _engine, ...rest } = status;
  return Option.match(browser, {
    onNone: () => rest,
    onSome: (current) => ({ ...rest, browser: current }),
  });
};

/**
 * The sites a bot turned an extension off for in the browser, with the
 * extension's own switch (decision 0129), and the mode each had before. Its
 * profile is emptied at every start, and the extension's choice with it, so
 * the server keeps them, in `<home>/browser/extensions/sites.json`, and
 * turns each off again once the browser has started. A site turned back on
 * takes the mode it had, and is no longer kept.
 */
const SiteOff = Schema.Struct({
  extension: BrowserExtensionId,
  site: SwitchableSite,
  mode: Schema.NullOr(SiteMode),
});
type SiteOff = typeof SiteOff.Type;
/** The most sites kept. */
const MAX_SITES_OFF = 1_000;
// Read entry by entry: one that names no site of its own, as `all-urls` does not, is dropped
// rather than turned, and does not take the others with it.
const decodeSitesFile = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(Schema.Unknown).check(Schema.isMaxLength(MAX_SITES_OFF))),
);
const decodeSiteOff = Schema.decodeUnknownOption(SiteOff);
const encodeSitesOff = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(SiteOff)));
const sameSite =
  (a: { readonly extension: BrowserExtensionId; readonly site: SwitchableSite }) =>
  (b: SiteOff): boolean =>
    a.extension === b.extension && a.site === b.site;

/** What the browser needs from this host, as the status says it. */
const hostStatusOf = (needs: BrowserHostNeeds): BrowserHostStatus => {
  const missing = [
    ...(needs.sandbox === "none" ? [] : (["sandbox"] as const)),
    ...(needs.missingLibraries.length > 0 ? (["libraries"] as const) : []),
    ...(needs.noFonts ? (["fonts"] as const) : []),
  ];
  return missing.length === 0 ? { _tag: "ready" } : { _tag: "setup-required", needs: missing };
};

/** The pinned Chrome for Testing, under the server's home, with the extensions that come with it. */
export const layer = Layer.effect(
  ServerBrowser,
  Effect.gen(function* () {
    const { home } = yield* ServerConfig;
    const files = yield* Layout;
    const client = yield* HttpClient.HttpClient;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const host = yield* Host;
    const platform = chromePlatformOf(process.platform, process.arch);
    // Set by the desktop app for the server it starts on the person's own
    // computer: there, tabs run only in the app.
    const off = Option.isSome(
      yield* Config.option(Config.Literal("off", "J3_BROWSER_SERVER_HOST")),
    );

    /**
     * Whether the browser found its sandbox blocked when it last started,
     * until it next starts: what the files the host check reads cannot show
     * without root (`SandboxBlock`).
     */
    const sandboxRefused = yield* Ref.make(false);
    const hostStatus = yield* SubscriptionRef.make(Option.none<BrowserHostStatus>());
    const checkHost = Effect.gen(function* () {
      if (off) return;
      if (host.platform !== "linux") {
        return yield* SubscriptionRef.set(hostStatus, Option.some({ _tag: "ready" }));
      }
      const needs = yield* host.browserNeeds({
        home,
        sandboxRefused: yield* Ref.get(sandboxRefused),
      });
      yield* SubscriptionRef.set(hostStatus, Option.some(hostStatusOf(needs)));
    });
    yield* Effect.forkScoped(checkHost);
    /** Checks the host again once a start of the browser shows what it lacked, or that it lacks nothing. */
    const learnStart = (refusedSandbox: boolean) =>
      Ref.set(sandboxRefused, refusedSandbox).pipe(Effect.andThen(checkHost));
    const followed = yield* makeFollowedExtensions({
      home,
      files,
      client,
      publisher: CHROME_WEB_STORE_PUBLISHER,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );

    const sitesFile = path.join(home, "browser", "extensions", "sites.json");
    /** One reader or writer of the sites at a time, and one turn of a switch with it. */
    const sitesLock = yield* Semaphore.make(1);
    const sitesOff: Effect.Effect<ReadonlyArray<SiteOff>> = fs.readFileString(sitesFile).pipe(
      Effect.flatMap(decodeSitesFile),
      Effect.map((entries) => entries.flatMap((entry) => Option.toArray(decodeSiteOff(entry)))),
      Effect.orElseSucceed(() => []),
    );
    const keepSites = Effect.fn("ServerBrowser.keepSites")(
      function* (next: ReadonlyArray<SiteOff>) {
        yield* fs.makeDirectory(path.dirname(sitesFile), { recursive: true, mode: 0o700 });
        yield* files.writeFile(
          sitesFile,
          new TextEncoder().encode(yield* encodeSitesOff(next.slice(-MAX_SITES_OFF))),
        );
      },
      Effect.catch((cause) =>
        Effect.logWarning("The sites an extension is off for were not kept", cause),
      ),
    );
    /**
     * Turns off again the sites kept for the extensions `launched` runs, one
     * at a time, each only should it still be kept as its turn comes: a bot
     * may turn one back on meanwhile. Those of an extension it no longer
     * runs are forgotten.
     */
    const turnKeptOff = Effect.fn("ServerBrowser.turnKeptOff")(
      function* (launched: ServerHost) {
        const runs = new Set(
          (yield* launched.readExtensions({ site: null })).map((extension) => extension.id),
        );
        const kept = yield* sitesLock.withPermits(1)(
          Effect.gen(function* () {
            const all = yield* sitesOff;
            const running = all.filter((off) => runs.has(off.extension));
            if (running.length !== all.length) yield* keepSites(running);
            return running;
          }),
        );
        for (const off of kept)
          yield* sitesLock.withPermits(1)(
            Effect.gen(function* () {
              if (!(yield* sitesOff).some(sameSite(off))) return;
              yield* launched.turnSite({
                extension: off.extension,
                site: off.site,
                to: { on: false },
              });
            }).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("A site an extension was off for could not be turned off", cause),
              ),
            ),
          );
      },
      Effect.catch((cause) =>
        Effect.logWarning("The sites an extension was off for were not turned off again", cause),
      ),
    );
    /**
     * The launched browser, turning the kept sites off again behind it, and
     * keeping each site a bot turns, with the mode it had.
     */
    const withSites = Effect.fn("ServerBrowser.withSites")(function* (launched: ServerHost) {
      yield* Effect.forkScoped(turnKeptOff(launched));
      return {
        ...launched,
        extensionSite: (input) =>
          sitesLock.withPermits(1)(
            Effect.gen(function* () {
              const kept = yield* sitesOff;
              const had = kept.find(sameSite(input));
              const before = yield* launched.turnSite({
                extension: input.extension,
                site: input.site,
                to: input.on ? { on: true, mode: had?.mode ?? null } : { on: false },
              });
              const others = kept.filter((off) => !sameSite(input)(off));
              yield* keepSites(
                input.on
                  ? others
                  : [
                      ...others,
                      { extension: input.extension, site: input.site, mode: had?.mode ?? before },
                    ],
              );
            }),
          ),
      } satisfies ServerHost;
    });

    return ServerBrowser.of({
      hostStatus: SubscriptionRef.changes(hostStatus),
      storeExtensions: {
        heard: followed.heard,
        forget: followed.forget,
        devices: followed.devices,
        follows: followed.follows,
        mostWaiting: followed.mostWaiting,
        cardToAdd: followed.cardToAdd,
        keptCard: followed.keptCard,
        decide: followed.decide,
        changesFor: followed.changesFor,
        changed: followed.changed,
      },
      launch: Effect.gen(function* () {
        if (off) return yield* new ServerBrowserUnavailable({ reason: "off" });
        if (Option.isNone(platform))
          return yield* new ServerBrowserUnavailable({ reason: "platform" });
        const executable = yield* ensureChrome({
          home,
          platform: platform.value,
          files,
          client,
        }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.tapError((cause) =>
            Effect.logWarning("The server's browser is not installed", cause),
          ),
          Effect.mapError(
            (cause) =>
              new ServerBrowserUnavailable({
                reason: cause.reason === "platform" ? "platform" : "download",
              }),
          ),
        );
        // uBlock Origin Lite, which comes with it, and the extensions from the store the person's
        // desktops run (decision 0129); without one, should it not be ready.
        const bundled = yield* ensureBundledExtensions({ home, files, client }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        );
        const extensions = [...bundled, ...(yield* followed.ready)];
        // Its profile, which holds the sign-ins written into it as it runs: under the home, where a
        // start empties what a crash left, not in the system's temporary folder.
        const profile = yield* files
          .writable(path.join(home, "browser", "profile"))
          .pipe(Effect.mapError(() => new ServerBrowserUnavailable({ reason: "failed" })));
        return yield* launchServerHost({
          executable,
          platform: platform.value,
          profile,
          extensions,
        }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.tap(() => learnStart(false)),
          Effect.tapError((cause) =>
            cause.reason === "other" ? Effect.void : learnStart(cause.reason === "sandbox"),
          ),
          Effect.tapError((cause) =>
            Effect.logWarning("The server's browser did not start", cause),
          ),
          Effect.mapError(
            (cause) =>
              new ServerBrowserUnavailable({
                reason: cause.reason === "other" ? "failed" : cause.reason,
              }),
          ),
          Effect.flatMap(withSites),
        );
      }),
    });
  }),
);
