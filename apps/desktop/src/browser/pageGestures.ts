// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ipcMain, type IpcMainInvokeEvent, type Session, type WebContents } from "electron";
import { PAGE_GESTURES_CHANNEL } from "./pageGesturesCalls.ts";

// The person's swipe between pages, and a Mac mouse's back and forward
// buttons, as the tab's page sees them (pageGestures.preload.ts). Electron
// leaves Chromium's own swipe between pages off for every page (read in
// Electron 44.10.1: `WebContents::CanOverscrollContent` answers false), and
// hands a Mac's mouse buttons to no one but the page, so the page's main
// frame asks here, as a swipe begins, which way the tab can go, and tells
// here when the person swiped or pressed far enough.

/** A way a tab goes in its history. */
export type HistoryWay = "back" | "forward";

const Way = Schema.Literals(["back", "forward"]);
const Message = Schema.Union([
  Schema.TaggedStruct("ask", {}),
  Schema.TaggedStruct("go", { way: Way }),
]);
const decodeMessage = Schema.decodeUnknownOption(Message);

/** Which ways the person can take the tab from its page now. */
export interface GestureWays {
  readonly back: boolean;
  readonly forward: boolean;
}

/** Hears the tabs' pages' swipes and buttons, as long as the scope lives. */
export const servePageGestures = Effect.fn("DesktopBrowser.pageGestures")(function* (options: {
  readonly preload: string;
  /** Which ways the tab whose page `contents` is can go for the person now; null for no tab's page. */
  readonly ways: (contents: WebContents) => GestureWays | null;
  /** The person took the tab whose page `contents` is that way. */
  readonly go: (contents: WebContents, way: HistoryWay) => void;
}) {
  const prepared = new Map<Session, string>();
  const said = (event: IpcMainInvokeEvent, message: unknown): GestureWays | null => {
    const contents = event.sender;
    const main = contents.mainFrame;
    // The main frame's document now: one it left behind in another process may still say something.
    if (event.processId !== main.processId || event.frameId !== main.routingId) return null;
    const decoded = decodeMessage(message);
    if (Option.isNone(decoded)) return null;
    const ways = options.ways(contents);
    if (decoded.value._tag === "ask" || ways === null) return ways;
    if (ways[decoded.value.way]) options.go(contents, decoded.value.way);
    return null;
  };
  ipcMain.handle(PAGE_GESTURES_CHANNEL, said);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      ipcMain.removeHandler(PAGE_GESTURES_CHANNEL);
      for (const [session, id] of prepared) session.unregisterPreloadScript(id);
      prepared.clear();
    }),
  );
  return {
    /** Has the main frame of every page of `session` watch for the person's swipes. */
    prepare: (session: Session) => {
      if (prepared.has(session)) return;
      prepared.set(
        session,
        session.registerPreloadScript({
          type: "frame",
          id: "j3-page-gestures",
          filePath: options.preload,
        }),
      );
    },
  };
});
