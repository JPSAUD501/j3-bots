// SPDX-License-Identifier: AGPL-3.0-or-later
// What a page has without asking follows T3 Code v0.1.13,
// apps/desktop/src/preview/BrowserSession.ts (`ALLOWED_PREVIEW_PERMISSIONS`, MIT License,
// Copyright (c) 2026 T3 Tools Inc.; see apps/desktop/NOTICE). Changed here: what T3 Code
// asks the person about is decided by the rules below.
import {
  type AskedPermission,
  type SiteDecision,
  type SiteDevice,
  type SitePermission,
  SiteRule,
} from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { appScheme } from "./policy.ts";

// What a page of the desktop's browser may have (decision 0115): what it
// has without asking, what the person decides for its site, what is chosen
// each time, and what it never has while a bot drives its tab.

/** What a request from a page asks for, as Electron names it. */
export type PageAsk =
  /** Granted without asking: full screen and pointer lock in its view, writing to the clipboard. */
  | { readonly _tag: "page" }
  /** Some of what the person decides for the site. */
  | { readonly _tag: "site"; readonly permissions: ReadonlyArray<AskedPermission> }
  /** Never granted: what the browser does not offer a page. */
  | { readonly _tag: "never" };

/**
 * What a page may have without asking: writing to the clipboard, full
 * screen and pointer lock inside its view, reaching the machine's own
 * loopback, which Electron allows anyway and some sign-in widgets query
 * first, and the motion sensors, which Chrome gives a site unless the
 * person blocks it.
 */
const PAGE = new Set([
  "clipboard-sanitized-write",
  "fullscreen",
  "pointerLock",
  "loopback-network",
  "sensors",
]);

/**
 * The person's decisions, by Electron's name of what a page asks. A page's
 * fonts are not among them: Electron only checks `local-fonts`, never asks
 * for it, so a site would have no moment to be asked in, and has none.
 */
const SITE: Readonly<Record<string, AskedPermission>> = {
  geolocation: "location",
  notifications: "notifications",
  "clipboard-read": "clipboard",
  midi: "midi",
  midiSysex: "midi",
  "window-management": "windows",
  "idle-detection": "idle",
};

/**
 * What a request for `permission` asks: for `media`, the camera for video
 * and the microphone for audio, as `mediaTypes` lists them.
 */
export const askOf = (
  permission: string,
  mediaTypes?: ReadonlyArray<"video" | "audio" | "unknown">,
): PageAsk => {
  if (PAGE.has(permission)) return { _tag: "page" };
  if (permission === "media") {
    const types = new Set(mediaTypes ?? []);
    const permissions: Array<AskedPermission> = [];
    if (types.has("video")) permissions.push("camera");
    if (types.has("audio")) permissions.push("microphone");
    // A request for neither, or for something else besides, is none the person can answer.
    return permissions.length === 0 || types.has("unknown")
      ? { _tag: "never" }
      : { _tag: "site", permissions };
  }
  const decided = SITE[permission];
  return decided === undefined ? { _tag: "never" } : { _tag: "site", permissions: [decided] };
};

/** The devices a page asks to use by Electron's names, for its checks. */
export const deviceOf = (permission: string): SiteDevice | null =>
  permission === "hid" || permission === "usb" || permission === "serial" ? permission : null;

/** Whatever a page may use that the person answers for: decided for the site, or chosen each time. */
export type Use = AskedPermission | "screen" | SiteDevice;

/**
 * What a page never has while a bot drives its tab, whatever the person
 * decided for its site: what would let the bot see, hear or locate the
 * person, read what they copied, tell when they are away, or reach their
 * devices. Notifications go on: they come named with the site
 * (`siteNotification`). So do windows on all the displays, which tell the
 * page about the computer's screens, not the person.
 */
const NEVER_WHILE_BOT: ReadonlySet<Use> = new Set<Use>([
  "camera",
  "microphone",
  "screen",
  "location",
  "clipboard",
  "midi",
  "idle",
  "hid",
  "usb",
  "serial",
]);

/** What a page has only while the person has its tab in front of them, on screen. */
const ONLY_IN_SIGHT: ReadonlySet<Use> = new Set<Use>([
  "camera",
  "microphone",
  "screen",
  "location",
]);

/** What is chosen each time: no decision is kept for the site. */
const CHOSEN: ReadonlySet<Use> = new Set<Use>(["screen", "hid", "usb", "serial"]);

/** Where a request comes from: whether a bot drives its tab, whether the person sees it, and whether it is private. */
export interface Situation {
  /** A bot is on the tab (decision 0112). */
  readonly botOn: boolean;
  /** The tab is in front of its place, and its window on the person's screen. */
  readonly inSight: boolean;
  /** A private tab: it sends no notifications, which the system would keep. */
  readonly private: boolean;
}

/** What becomes of a request: granted, refused, or asked of the person. */
export type Ruling = "grant" | "refuse" | "ask";

/** The ruling on a request for `use`, given what the person decided for its site and where it comes from. */
export const rule = (
  use: Use,
  decision: SiteDecision | undefined,
  situation: Situation,
): Ruling => {
  if (situation.botOn && NEVER_WHILE_BOT.has(use)) return "refuse";
  if (situation.private && use === "notifications") return "refuse";
  if (!situation.inSight && ONLY_IN_SIGHT.has(use)) return "refuse";
  if (decision === "block") return "refuse";
  if (decision === "allow" && !CHOSEN.has(use)) return "grant";
  // Only the person answers, and only while they see the tab and no bot drives it.
  return situation.botOn || !situation.inSight ? "refuse" : "ask";
};

/** The ruling on a request for several at once, as the camera and the microphone come: one refused refuses it. */
export const ruleAll = (
  uses: ReadonlyArray<Use>,
  decisionOf: (use: Use) => SiteDecision | undefined,
  situation: Situation,
): Ruling => {
  const rulings = uses.map((use) => rule(use, decisionOf(use), situation));
  if (rulings.length === 0 || rulings.includes("refuse")) return "refuse";
  return rulings.includes("ask") ? "ask" : "grant";
};

/**
 * Whether a page holds `use` now, as it checks before asking: only what
 * would be granted without asking. Electron has no "would ask": a site the
 * person has not decided for reads as refused until they do.
 */
export const holds = (use: Use, decision: SiteDecision | undefined, situation: Situation) =>
  !CHOSEN.has(use) && rule(use, decision, situation) === "grant";

/**
 * Whether a page may go on holding `use`, given to it earlier in its
 * document, as its tab and its site's decision are now: what the person
 * chose for it while no bot is on, and what they allowed for the site.
 * Being out of sight takes nothing away. A page that may not is reloaded,
 * since a browser ends what a document holds only with the document.
 */
export const keeps = (use: Use, decision: SiteDecision | undefined, botOn: boolean) =>
  !(botOn && NEVER_WHILE_BOT.has(use)) && (CHOSEN.has(use) || decision === "allow");

/** The origin a page's decisions are kept for: only an `http` or `https` one. */
export const siteOrigin = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && (parsed.protocol === "https:" || parsed.protocol === "http:")
    ? parsed.origin
    : null;
};

/**
 * The address of a site that asks for a certificate of the person's. Electron
 * names it by its host and port alone, `site.example:443`, though its typings
 * say a URL (**verified** on Linux, Electron 44.11.6): parsed as it comes, a
 * host is taken for a scheme, and every site for the same one, of no host.
 * Only a secure connection asks for a certificate.
 */
export const certificateAsker = (hostAndPort: string) => `https://${hostAndPort}`;

// ---------------------------------------------------------------------------
// A link for another app (decision 0166)

/** A page's ask to open a link of `scheme` in another app, and where it comes from. */
export interface AppAsk {
  readonly scheme: string;
  /**
   * The app the system opens such links in, by name; empty when it has
   * none. Asked only of what the person's own use may open: the system
   * answers it from another process.
   */
  readonly app: () => string;
  /** This app opens such links itself: the system would hand the link back. Asked as `app` is. */
  readonly ours: () => boolean;
  /** A bot is on the tab (decision 0112). */
  readonly botOn: boolean;
  /** The person used the page or the tab just before, and no bot's hand on it since. */
  readonly personLed: boolean;
  /**
   * The person used it since the tab last handed a link over or asked to:
   * each use opens one at most, as Chrome lets a page ask once per gesture.
   */
  readonly freshUse: boolean;
  /** The person told the page's site to open such links without asking. */
  readonly always: boolean;
}

/**
 * What becomes of a page's ask to open a link in another app: opened,
 * asked of the person first, or refused. Only the person's own use of the
 * page opens one, never a bot's, whatever they allowed for the site; a
 * scheme with no app, or this app's own, opens nothing. `mailto:` opens
 * without asking, as in Chrome, where every system has an app for it.
 */
export const ruleApp = (ask: AppAsk): "open" | "ask" | "refuse" => {
  if (ask.botOn || !ask.personLed || !ask.freshUse) return "refuse";
  if (ask.app() === "" || ask.ours()) return "refuse";
  return ask.always || ask.scheme === "mailto" ? "open" : "ask";
};

/** How many schemes a site keeps opening without asking; beyond, it asks each time. */
export const MAX_APPS_PER_SITE = 32;

/** The longest scheme a site keeps opening without asking: a longer one asks each time. */
const MAX_KEPT_SCHEME = 64;

/** Whether the site may be told to open links of `scheme` without asking. */
export const keepsApp = (scheme: string) =>
  scheme.length <= MAX_KEPT_SCHEME && appScheme(`${scheme}:`) === scheme;

// ---------------------------------------------------------------------------
// The decisions kept for the shared tabs, in a file of the app's

/** What the person decided, by origin. */
export const SiteDecisionsFile = Schema.Struct({
  sites: Schema.Array(
    Schema.Struct({
      origin: Schema.String.check(Schema.isMaxLength(8192)),
      rules: Schema.Array(SiteRule),
      /** The schemes whose links the site opens in their app without asking. A file before them has none. */
      apps: Schema.Array(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
    }),
  ),
});
export type SiteDecisionsFile = typeof SiteDecisionsFile.Type;

/** The decisions for each origin, kept in memory as they are used. */
export type Decisions = ReadonlyMap<string, ReadonlyArray<SiteRule>>;

/** The decisions a file holds, an origin of no site left out. */
export const decisionsOf = (file: SiteDecisionsFile): Decisions =>
  new Map(
    file.sites.flatMap(({ origin, rules }) =>
      siteOrigin(origin) === origin && rules.length > 0 ? [[origin, rules] as const] : [],
    ),
  );

/** The schemes each origin opens in their app without asking, by origin. */
export type AppsKept = ReadonlyMap<string, ReadonlyArray<string>>;

/** The schemes a file keeps for each site, what is not a site's origin or such a scheme left out. */
export const appsOf = (file: SiteDecisionsFile): AppsKept =>
  new Map(
    file.sites.flatMap(({ origin, apps }) => {
      const kept = [...new Set(apps.filter(keepsApp))];
      return siteOrigin(origin) === origin && kept.length > 0
        ? [[origin, kept.slice(0, MAX_APPS_PER_SITE)] as const]
        : [];
    }),
  );

/** The decisions with `permission` decided as `decision` for `origin`. */
export const withDecision = (
  decisions: Decisions,
  origin: string,
  permission: SitePermission,
  decision: SiteDecision,
): Decisions => {
  const rules = (decisions.get(origin) ?? []).filter((rule) => rule.permission !== permission);
  return new Map(decisions).set(origin, [...rules, { permission, decision }]);
};
