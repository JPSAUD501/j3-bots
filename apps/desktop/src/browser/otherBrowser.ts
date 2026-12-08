// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The other browser is started detached and outlives the app, which only Node's own spawn does.
import * as NodeChildProcess from "node:child_process";
import type { OtherBrowser } from "@j3-bots/desktop-bridge";
import type { ProtectedMediaState } from "@j3-bots/desktop-bridge/protectedMedia";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { shell } from "electron";
import type { VmpSignature } from "../vmpSignature.ts";
import { offersAnotherBrowser } from "./protectedVideo.ts";
import type { DesktopTab } from "./tab.ts";

// Another browser on the computer, for a page whose protected video cannot
// play in this one (protectedVideo.ts): the person's Chrome, else Edge, else
// the system's default browser, unless that is this app. Each is started as
// the person would start it, with the page's address as its one argument
// after `--`, which ends Chromium's switches, so no address is ever read as
// one. A private tab's page opens only in Chrome's or Edge's own private
// window (`--incognito`, `--inprivate`): the system's default browser has no
// way to be asked for one, so a private tab is never handed to it, as
// nothing of a private window is ever kept.

/** A Chromium browser installed on the computer: which, and its executable. */
export interface InstalledBrowser {
  readonly kind: "chrome" | "edge";
  readonly path: string;
}

/** Where the computer keeps programs: the variables the lookup reads. */
export interface ProgramPlaces {
  readonly PATH?: string | undefined;
  readonly ProgramFiles?: string | undefined;
  readonly "ProgramFiles(x86)"?: string | undefined;
  readonly LOCALAPPDATA?: string | undefined;
  readonly HOME?: string | undefined;
}

/** The names Chrome's and Edge's packages put on Linux's path, the stable channel first. */
const LINUX_NAMES: ReadonlyArray<InstalledBrowser> = [
  { kind: "chrome", path: "google-chrome-stable" },
  { kind: "chrome", path: "google-chrome" },
  { kind: "edge", path: "microsoft-edge-stable" },
  { kind: "edge", path: "microsoft-edge" },
];

/**
 * Where Chrome's and then Edge's executable may be, in the order looked
 * at: their installers' own places on Windows (for every user, then for
 * this one) and macOS (the system's Applications, then the person's), and
 * the folders of the path on Linux.
 */
export const browserCandidates = (
  platform: NodeJS.Platform,
  places: ProgramPlaces,
  path: Pick<Path.Path, "join">,
): ReadonlyArray<InstalledBrowser> => {
  const under = (
    roots: ReadonlyArray<string | undefined>,
    kind: InstalledBrowser["kind"],
    ...rest: ReadonlyArray<string>
  ) =>
    roots
      .filter((root): root is string => root !== undefined && root !== "")
      .map((root) => ({ kind, path: path.join(root, ...rest) }));
  switch (platform) {
    case "win32": {
      const programs = [places.ProgramFiles, places["ProgramFiles(x86)"]];
      return [
        ...under(
          [...programs, places.LOCALAPPDATA],
          "chrome",
          "Google",
          "Chrome",
          "Application",
          "chrome.exe",
        ),
        ...under(
          [...programs, places.LOCALAPPDATA],
          "edge",
          "Microsoft",
          "Edge",
          "Application",
          "msedge.exe",
        ),
      ];
    }
    case "darwin": {
      const applications = [
        "/Applications",
        places.HOME === undefined || places.HOME === ""
          ? undefined
          : path.join(places.HOME, "Applications"),
      ];
      return [
        ...under(applications, "chrome", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
        ...under(applications, "edge", "Microsoft Edge.app", "Contents", "MacOS", "Microsoft Edge"),
      ];
    }
    case "linux": {
      const folders = (places.PATH ?? "").split(":").filter((folder) => folder !== "");
      return LINUX_NAMES.flatMap((name) =>
        folders.map((folder) => ({ kind: name.kind, path: path.join(folder, name.path) })),
      );
    }
    default:
      return [];
  }
};

/** The first of `candidates` that is a file on the computer. */
export const findBrowser = Effect.fn("OtherBrowser.find")(function* (
  candidates: ReadonlyArray<InstalledBrowser>,
) {
  const fs = yield* FileSystem.FileSystem;
  for (const candidate of candidates) {
    const info = yield* fs.stat(candidate.path).pipe(Effect.option);
    if (info._tag === "Some" && info.value.type === "File") return candidate;
  }
  return null;
});

/**
 * The browser a tab's page may go on in: the one found, else the system's
 * default where this app is not it; a private tab only in one found.
 */
export const otherBrowserFor = (options: {
  readonly found: InstalledBrowser | null;
  readonly private: boolean;
  /** Whether this app is the system's web browser (defaultBrowser.ts). */
  readonly appIsDefault: "yes" | "no" | "unknown";
}): OtherBrowser | null => {
  if (options.found !== null) return options.found.kind;
  if (options.private || options.appIsDefault === "yes") return null;
  return "default";
};

/**
 * A page's address the other browser may be handed: a whole `http:` or
 * `https:` address with no user name or password in it, as the app takes
 * one from the system (security.md, "The system's web browser"); otherwise
 * `null`.
 */
export const webPageAddress = (url: string): string | null => {
  const parsed = URL.parse(url);
  if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  return parsed.href;
};

/** The arguments that open `address` in `browser`: in its own private window for a private tab. */
export const launchArguments = (
  browser: InstalledBrowser["kind"],
  address: string,
  inPrivate: boolean,
): ReadonlyArray<string> => [
  ...(inPrivate ? [browser === "chrome" ? "--incognito" : "--inprivate"] : []),
  "--",
  address,
];

/** The other browser's executable could not be started. */
class OtherBrowserFailed extends Schema.TaggedError<OtherBrowserFailed>()("OtherBrowserFailed", {
  detail: Schema.String,
}) {}

/**
 * Opens `address` in `browser`: a Chromium browser started detached, which
 * hands it to the browser already running, or the system's default browser
 * through Electron. What fails is logged; the person sees the browser come,
 * or not.
 */
const openInOtherBrowser = (options: {
  readonly browser: InstalledBrowser | "default";
  readonly address: string;
  readonly private: boolean;
}): Effect.Effect<void> => {
  const { browser, address } = options;
  if (browser === "default") {
    if (options.private) return Effect.void;
    return Effect.tryPromise({
      try: () => shell.openExternal(address),
      catch: (cause) => new OtherBrowserFailed({ detail: String(cause).slice(0, 500) }),
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning("The system's browser did not open the page", error),
      ),
    );
  }
  return Effect.callback<void, OtherBrowserFailed>((resume) => {
    const failed = (cause: unknown) =>
      resume(Effect.fail(new OtherBrowserFailed({ detail: String(cause).slice(0, 500) })));
    try {
      const child = NodeChildProcess.spawn(
        browser.path,
        [...launchArguments(browser.kind, address, options.private)],
        { detached: true, stdio: "ignore", windowsHide: false },
      );
      child.once("error", failed);
      child.once("spawn", () => {
        child.unref();
        resume(Effect.void);
      });
    } catch (cause) {
      failed(cause);
    }
  }).pipe(Effect.catch((error) => Effect.logWarning("The other browser did not start", error)));
};

/** What of a tab the offer reads. */
type OfferedTab = Pick<DesktopTab, "private" | "automated" | "protectedVideo" | "contents">;

/** Another browser for the tabs whose protected video failed for this build's sake. */
interface OtherBrowsers {
  /** The browser `tab`'s page may go on in now; `null` when none is offered. */
  readonly of: (tab: OfferedTab) => OtherBrowser | null;
  /** Opens `tab`'s page there, as the person asked; nothing when none is offered now. */
  readonly open: (tab: OfferedTab) => Effect.Effect<void>;
}

/** What the lookup found: once a run, the first time a page needs it. */
interface LookedUp {
  readonly found: InstalledBrowser | null;
  readonly appIsDefault: "yes" | "no" | "unknown";
}

/** The services the lookup uses. */
type LookUpServices = FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner;

/**
 * The offer of another browser, for as long as the scope lives: it follows
 * the CDM's state, and looks for a browser the first time a page offers one.
 * `changed` is called whenever an offer may have changed.
 */
export const makeOtherBrowsers = Effect.fn("OtherBrowsers.make")(function* (options: {
  readonly protectedMedia: SubscriptionRef.SubscriptionRef<ProtectedMediaState>;
  /** The package's VMP signature (vmpSignature.ts). */
  readonly signature: VmpSignature;
  /** Whether this app is the system's web browser (defaultBrowser.ts). */
  readonly appIsDefault: Effect.Effect<"yes" | "no" | "unknown", never, LookUpServices>;
  readonly changed: () => void;
}) {
  const { signature } = options;
  const path = yield* Path.Path;
  const runFork = Effect.runForkWith(yield* Effect.context<LookUpServices>());
  let cdm = yield* SubscriptionRef.get(options.protectedMedia);
  yield* SubscriptionRef.changes(options.protectedMedia).pipe(
    Stream.runForEach((now) =>
      Effect.sync(() => {
        cdm = now;
        options.changed();
      }),
    ),
    Effect.forkScoped,
  );
  let looked: LookedUp | "looking" | null = null;
  const lookUp = Effect.gen(function* () {
    const found = yield* findBrowser(browserCandidates(process.platform, process.env, path));
    // Only asked when no browser was found, as only the default stands in then.
    const appIsDefault = found === null ? yield* options.appIsDefault : ("no" as const);
    looked = { found, appIsDefault };
    options.changed();
  });
  const offered = (tab: OfferedTab) =>
    !tab.automated() &&
    offersAnotherBrowser({
      failure: tab.protectedVideo.failure(),
      cdm,
      platform: process.platform,
      signature,
    });
  const known = (): LookedUp | null => {
    if (looked === null) {
      looked = "looking";
      runFork(lookUp);
    }
    return looked === "looking" ? null : looked;
  };
  const of = (tab: OfferedTab): OtherBrowser | null => {
    if (!offered(tab)) return null;
    const now = known();
    return now === null
      ? null
      : otherBrowserFor({ found: now.found, private: tab.private, appIsDefault: now.appIsDefault });
  };
  return {
    of,
    open: (tab) =>
      Effect.suspend(() => {
        const now = known();
        const address = webPageAddress(tab.contents.getURL());
        if (now === null || of(tab) === null || address === null) return Effect.void;
        return openInOtherBrowser({
          browser: now.found ?? "default",
          address,
          private: tab.private,
        });
      }),
  } satisfies OtherBrowsers;
});
