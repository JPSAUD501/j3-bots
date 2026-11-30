// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PressedKey } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ipcMain,
  type IpcMainEvent,
  type Session,
  type WebContents,
  type WebFrameMain,
} from "electron";
import { PAGE_KEYS_CHANNEL } from "./pageKeysCalls.ts";

// A tab's page hears the browser's shortcuts first, as in Chrome: one its
// script takes (`preventDefault` on the key's `keydown`) is the page's, and
// the browser acts on one only if the page leaves it. Chrome keeps a few for
// itself, which the page never hears (`shortcutIsReserved`). Electron hands
// the main process a key before the page has it, and never says what the page
// did with it, so each tab's main frame says so itself (pageKeys.preload.ts),
// and a shortcut waits here for its word. Only the main frame says: a page
// whose frame within has the keys, or one that has not said it listens, does
// not hear the browser's shortcuts first.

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

interface PageKeys {
  /** Has the pages of a session of the browser's say what they do with their keys. */
  readonly prepare: (session: Session) => void;
  /**
   * Hands `pressed` to the page of `contents` first, if its main frame has the
   * keys and listens: `act` runs once the page leaves the key. False if the
   * page does not hear it first, and the browser is to act on it now.
   */
  readonly offer: (contents: WebContents, pressed: PressedKey, act: () => void) => boolean;
}

/** Hears what the tabs' pages do with their keys, as long as the scope lives. */
export const servePageKeys = Effect.fn("DesktopBrowser.pageKeys")(function* (options: {
  readonly preload: string;
}) {
  /** The main frame each tab's page listens in: another the tab navigated to has not said so yet. */
  const listening = new WeakMap<WebContents, WebFrameMain>();
  /** The shortcut each tab's page has, waiting for the page's word. */
  const waiting = new WeakMap<
    WebContents,
    { readonly pressed: PressedKey; readonly act: () => void }
  >();
  const prepared = new Map<Session, string>();

  const heard = (event: IpcMainEvent, message: unknown) => {
    const contents = event.sender;
    const frame = event.senderFrame;
    if (frame === null || frame !== contents.mainFrame) return;
    const said = decodeMessage(message);
    if (Option.isNone(said)) return;
    if (said.value._tag === "listening") {
      listening.set(contents, frame);
      return;
    }
    const shortcut = waiting.get(contents);
    if (shortcut === undefined || !samePress(shortcut.pressed, said.value)) return;
    waiting.delete(contents);
    if (!said.value.taken) shortcut.act();
  };
  ipcMain.on(PAGE_KEYS_CHANNEL, heard);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      ipcMain.removeListener(PAGE_KEYS_CHANNEL, heard);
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
    offer: (contents, pressed, act) => {
      const main = contents.mainFrame;
      // No frame has the focus yet, as when the keys came to the tab with no click in its
      // page: Chromium gives them to the main frame then.
      const focused = contents.focusedFrame ?? main;
      if (listening.get(contents) !== main || focused !== main) return false;
      waiting.set(contents, { pressed, act });
      return true;
    },
  };
  return pageKeys;
});
