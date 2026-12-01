// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PressedKey } from "@j3-bots/desktop-bridge";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ipcMain, type IpcMainEvent, type Session, type WebContents } from "electron";
import { PAGE_KEYS_CHANNEL } from "./pageKeysCalls.ts";

// A tab's page hears the browser's shortcuts first, as in Chrome: one its
// script takes (`preventDefault` on the key's `keydown`) is the page's, and
// the browser acts on one only if the page leaves it. Chrome keeps a few for
// itself, which the page never hears (`shortcutIsReserved`). Electron hands
// the main process a key before the page has it, and never says what the page
// did with it, so each tab's main frame says so itself (pageKeys.preload.ts),
// and a shortcut waits here for its word. Only the main frame says: a page
// whose frame within has the keys, or a document that has not said it
// listens, as one whose sandbox runs no preload, does not hear the browser's
// shortcuts first. A key never goes unanswered: one the page does not answer
// in time, as when a list's popup had the keys, and those of a document that
// went, are the browser's.

/**
 * How long a shortcut waits for the page's word before the browser acts on
 * it. A page answers within a few milliseconds of the key; one still busy
 * past this hears its key late, and may act on it with the browser.
 */
const ANSWER_WITHIN = Duration.millis(500);

/**
 * How long a key the browser acted on unanswered still counts as one the
 * page has: the page leaves it, to the app's menu too, as it gets to it, and
 * its word comes after that (app.ts keeps the menu off while it counts). A
 * page that never answers keeps the menu's keys off no longer than this.
 */
const LATE_WITHIN = Duration.seconds(3);

const Message = Schema.Union([
  Schema.TaggedStruct("listening", {}),
  Schema.TaggedStruct("key", {
    taken: Schema.Boolean,
    key: Schema.String,
    code: Schema.String,
    ctrl: Schema.Boolean,
    meta: Schema.Boolean,
    shift: Schema.Boolean,
    alt: Schema.Boolean,
  }),
]);
const decodeMessage = Schema.decodeUnknownOption(Message);

const samePress = (a: PressedKey, b: PressedKey) =>
  a.key === b.key &&
  a.code === b.code &&
  a.ctrl === b.ctrl &&
  a.meta === b.meta &&
  a.shift === b.shift &&
  a.alt === b.alt;

/** What the browser does with a shortcut once the page has had it. */
interface Answers {
  /** The page left it, or did not answer in time. */
  readonly act: () => void;
  /** The page took it as its own. */
  readonly taken: () => void;
}

interface Waiting extends Answers {
  readonly pressed: PressedKey;
}

/**
 * What a tab's page said: whether its document listens, the shortcuts it
 * has, oldest first, and those the browser acted on as their time ran out,
 * whose word has not come yet.
 */
interface Heard {
  listening: boolean;
  readonly waiting: Array<Waiting>;
  readonly late: Array<Waiting>;
}

interface PageKeys {
  /** Has the pages of a session of the browser's say what they do with their keys. */
  readonly prepare: (session: Session) => void;
  /**
   * Hands `pressed` to the page of `contents` first, if its main frame has the
   * keys and its document listens, and answers it as the page does. False if
   * the page does not hear it first, and the browser is to act on it now.
   */
  readonly offer: (contents: WebContents, pressed: PressedKey, answers: Answers) => boolean;
  /**
   * Whether the page of `contents` has a shortcut it has not said a word on:
   * one that waits, or one the browser acted on as its time ran out.
   */
  readonly waiting: (contents: WebContents) => boolean;
}

/** Hears what the tabs' pages do with their keys, as long as the scope lives. */
export const servePageKeys = Effect.fn("DesktopBrowser.pageKeys")(function* (options: {
  readonly preload: string;
}) {
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const tabs = new WeakMap<WebContents, Heard>();
  const prepared = new Map<Session, string>();

  /** Acts on the first `count` shortcuts waiting in `heard`, which its page left or never had. */
  const release = (heard: Heard, count: number) => {
    for (const shortcut of heard.waiting.splice(0, count)) shortcut.act();
  };

  const heardOf = (contents: WebContents): Heard => {
    const known = tabs.get(contents);
    if (known !== undefined) return known;
    const heard: Heard = { listening: false, waiting: [], late: [] };
    tabs.set(contents, heard);
    // Another document, which has not said it listens yet; the one before
    // left the keys it had not answered, and will not leave any later.
    contents.on("did-navigate", () => {
      heard.listening = false;
      heard.late.splice(0);
      release(heard, heard.waiting.length);
    });
    return heard;
  };

  /** `shortcut`'s time ran out: the browser acts on it and those before it, and they count as late. */
  const timedOut = (heard: Heard, shortcut: Waiting) => {
    const at = heard.waiting.indexOf(shortcut);
    if (at === -1) return;
    const due = heard.waiting.splice(0, at + 1);
    heard.late.push(...due);
    for (const each of due) each.act();
  };

  const said = (event: IpcMainEvent, message: unknown) => {
    const contents = event.sender;
    const main = contents.mainFrame;
    // The main frame's document now: one it left behind in another process may still say something.
    if (event.processId !== main.processId || event.frameId !== main.routingId) return;
    const decoded = decodeMessage(message);
    if (Option.isNone(decoded)) return;
    const heard = heardOf(contents);
    if (decoded.value._tag === "listening") {
      heard.listening = true;
      return;
    }
    const answer = decoded.value;
    const matches = (shortcut: Waiting) => samePress(shortcut.pressed, answer);
    // The word on a key the browser already acted on, as its time ran out:
    // the page has had it now, and it counts no more. The words come in the
    // order of the keys, and the late ones are the oldest. A word names its
    // key, not its press: nothing Electron hands the hook reaches the page's
    // event to tell two presses apart. So the late word on a press that
    // counts no more, past `LATE_WITHIN`, settles the next press of the same
    // key with its own answer, before the page has said a word on that one;
    // the next press's word then finds nothing and says nothing. It takes a
    // page busy past both waits and the same shortcut again meanwhile.
    const late = heard.late.findIndex(matches);
    if (late !== -1) {
      heard.listening = true;
      const shortcut = heard.late.splice(0, late + 1).at(-1);
      if (answer.taken) shortcut?.taken();
      return;
    }
    const at = heard.waiting.findIndex(matches);
    // A key it heard first, or none it was handed: no word on its keys.
    if (at === -1) return;
    heard.listening = true;
    // Those before it, and the late ones, never reached the page.
    heard.late.splice(0);
    release(heard, at);
    const [shortcut] = heard.waiting.splice(0, 1);
    if (shortcut === undefined) return;
    if (answer.taken) shortcut.taken();
    else shortcut.act();
  };
  ipcMain.on(PAGE_KEYS_CHANNEL, said);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      ipcMain.removeListener(PAGE_KEYS_CHANNEL, said);
      for (const [session, id] of prepared) session.unregisterPreloadScript(id);
      prepared.clear();
    }),
  );

  const pageKeys: PageKeys = {
    prepare: (session) => {
      if (prepared.has(session)) return;
      prepared.set(
        session,
        session.registerPreloadScript({
          type: "frame",
          id: "j3-page-keys",
          filePath: options.preload,
        }),
      );
    },
    offer: (contents, pressed, answers) => {
      const main = contents.mainFrame;
      // No frame has the focus yet, as when the keys came to the tab with no click in its
      // page: Chromium gives them to the main frame then.
      const focused = contents.focusedFrame ?? main;
      const heard = heardOf(contents);
      if (!heard.listening || focused !== main) return false;
      const shortcut: Waiting = { ...answers, pressed };
      heard.waiting.push(shortcut);
      runFork(
        Effect.sleep(ANSWER_WITHIN).pipe(
          Effect.andThen(Effect.sync(() => timedOut(heard, shortcut))),
          Effect.andThen(Effect.sleep(LATE_WITHIN)),
          Effect.andThen(
            Effect.sync(() => {
              const at = heard.late.indexOf(shortcut);
              if (at !== -1) heard.late.splice(at, 1);
            }),
          ),
        ),
      );
      return true;
    },
    waiting: (contents) => {
      const heard = tabs.get(contents);
      return heard !== undefined && heard.waiting.length + heard.late.length > 0;
    },
  };
  return pageKeys;
});
