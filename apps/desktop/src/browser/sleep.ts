// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

// Which tabs sleep, and when, as Chrome's Memory Saver and its discarding of
// tabs when memory runs low (read on Chromium's main branch in December 2026:
// `memory_saver_mode_policy.cc`, `discard_eligibility_policy.cc`). A tab
// sleeps four hours after the person last had it in front of them, Chrome's
// medium setting; and when the computer runs low on memory, the tabs unused
// longest go first, one at a time, until it no longer does, none of them seen
// in the last ten minutes. What a tab does for someone keeps it awake, a video
// in picture in picture too, asked of the page just before (`sleep` in
// host.ts). Unlike Chrome's, a page that plays a silent video stays awake, and
// a tab gone back to often sleeps as any other.

/** How often the tabs are looked at. Counted while the computer is awake: its own sleep uses no tab up. */
const LOOK_EVERY = Duration.minutes(1);
/** How many looks a tab goes unseen before it sleeps, and before it may when memory is low. */
const UNSEEN_LOOKS = 4 * 60;
const UNSEEN_LOOKS_LOW = 10;
/** How long the system takes to give back the memory of a page that went, before it is read again. */
const MEMORY_SETTLES = Duration.seconds(3);

/** Under this much memory left, in kilobytes, the computer runs low: 1 GB. J3 Bots' own measure, not Chrome's. */
const LOW_MEMORY = 1024 * 1024;

/** An awake tab, as its sleep is decided. */
export interface AwakeTab {
  readonly ref: BrowserTabRef;
  /** In front of an open window. */
  readonly inFront: boolean;
  /** Someone uses it from another screen, a bot is on it, or its help card waits: as in front. */
  readonly inUse: boolean;
  readonly audible: boolean;
  /** Its page does something for someone, or holds something that would be lost. */
  readonly needed: boolean;
  /** Its page may be waiting to tell the person something: it sleeps only when memory is low. */
  readonly tells: boolean;
}

/** What the tab's page holds, beside what its window shows of it. */
export interface PageHeld {
  /** Someone wrote in it, or in a frame within it, or gave it a file. */
  readonly edited: boolean;
  /** It is still sending something, as a file: what is not sent yet would be lost. */
  readonly sending: boolean;
  /** It holds a device, or captures something. */
  readonly holding: boolean;
  /** Someone watches it, a step of the server's runs on it, or its picture is taken. */
  readonly watched: boolean;
  /** It shows a PDF: the place in it would be lost. */
  readonly pdf: boolean;
  /** It is in a window of its own, with no strip: an installed app's, or a pop-up. */
  readonly alone: boolean;
  /** An extension asked to keep it awake. */
  readonly keptAwake: boolean;
  /** A bot asked the person for help on it: a sign-in half done would start over. */
  readonly helpWaits: boolean;
  /** It came as the answer to a form sent: opened again, its site would be asked for something else. */
  readonly sent: boolean;
  /** A page opened the other, as a site opens a sign-in in a pop-up, and may still speak to it. */
  readonly opener: boolean;
}

/** Whether `tab`, shared, must stay awake whatever the memory. */
export const pageNeeded = (tab: DesktopBrowserTab, held: PageHeld): boolean =>
  held.edited ||
  held.sending ||
  held.holding ||
  held.watched ||
  held.pdf ||
  held.alone ||
  held.keptAwake ||
  held.helpWaits ||
  held.sent ||
  held.opener ||
  // Only a site's page opens again as it was: a private tab's would leave with its sign-ins.
  tab.private ||
  !/^https?:/.test(tab.url) ||
  tab.failed !== null ||
  tab.pending !== null ||
  tab.pinned ||
  tab.loading ||
  tab.held ||
  tab.botOn ||
  tab.media?.playing === true ||
  tab.reader === "on" ||
  tab.devTools !== null ||
  // Something waits for the person's answer.
  tab.asking !== null ||
  tab.signIn !== null ||
  tab.dialog !== null ||
  tab.passkey !== null ||
  tab.loginOffer !== null ||
  tab.formOffer !== null ||
  tab.cardOffer !== null;

/** Whether the computer runs low on memory, by what the system says of it. */
export const memoryLow = (memory: {
  readonly free: number;
  readonly available?: number;
  readonly fileBacked?: number;
  readonly purgeable?: number;
}): boolean =>
  // Linux and macOS count apart what they would free on asking; Windows counts it as free.
  (memory.available ?? memory.free + (memory.fileBacked ?? 0) + (memory.purgeable ?? 0)) <
  LOW_MEMORY;

/** Puts the tabs unused for long to sleep, for as long as it runs. */
export const sleepUnused = (options: {
  readonly tabs: () => ReadonlyArray<BrowserTabRef>;
  /** The tab as it is now; none once it is gone, or asleep. */
  readonly tab: (ref: BrowserTabRef) => AwakeTab | null;
  readonly memoryLow: () => boolean;
  /** Puts the tab to sleep if it still may, as `may` says at the last moment: answers whether it sleeps. */
  readonly sleep: (tab: BrowserTabRef, may: () => boolean) => Effect.Effect<boolean>;
}): Effect.Effect<never> =>
  Effect.suspend(() => {
    /** How many looks each tab has gone unseen, and those heard at the last one. */
    let unseen = new Map<BrowserTabRef, number>();
    let heard = new Set<BrowserTabRef>();
    const mayNow = (ref: BrowserTabRef, low: boolean) => {
      const tab = options.tab(ref);
      return tab !== null && !tab.inFront && !tab.audible && !tab.needed && (low || !tab.tells);
    };
    const look = Effect.gen(function* () {
      const tabs = options.tabs().flatMap((ref) => options.tab(ref) ?? []);
      unseen = new Map(
        tabs.map((tab) => [tab.ref, tab.inFront || tab.inUse ? 0 : (unseen.get(tab.ref) ?? 0) + 1]),
      );
      const quiet = tabs.filter((tab) => !tab.audible && !heard.has(tab.ref));
      heard = new Set(tabs.flatMap((tab) => (tab.audible ? [tab.ref] : [])));
      const waited = quiet
        .map((tab) => ({ ref: tab.ref, looks: unseen.get(tab.ref) ?? 0 }))
        .toSorted((a, b) => b.looks - a.looks);
      for (const { ref, looks } of waited) {
        if (looks < UNSEEN_LOOKS_LOW) return;
        const low = looks < UNSEEN_LOOKS || !mayNow(ref, false);
        if (low && !options.memoryLow()) continue;
        if (!mayNow(ref, low)) continue;
        const sleeps = yield* options
          .sleep(ref, () => mayNow(ref, low))
          .pipe(
            // The others go on falling asleep though one fails.
            Effect.catchDefect((defect) =>
              Effect.as(Effect.logError("A tab failed as it was put to sleep", defect), false),
            ),
          );
        // Its page objects to leaving: asked again only after another wait, as asking disturbs it.
        if (!sleeps) unseen.set(ref, 0);
        else if (low) yield* Effect.sleep(MEMORY_SETTLES);
      }
    });
    return Effect.forever(Effect.andThen(Effect.sleep(LOOK_EVERY), look));
  });
