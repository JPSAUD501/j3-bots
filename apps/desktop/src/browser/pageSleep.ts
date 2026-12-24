// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ipcMain, type IpcMainEvent, type Session, type WebContents } from "electron";
import { PAGE_KEPT_CHANNEL } from "./pageSleepCalls.ts";
import { ISOLATED_WORLD } from "./worlds.ts";

// What a tab's page keeps in its `sessionStorage` across its tab's sleep
// (`sleep` in host.ts): Chrome keeps it for a tab it discards, and Electron
// drops it with the page. Read before the page goes, and given back to the
// page of the same site as the tab opens again. Only the main frame's: what a
// frame of another site kept there is lost.

/** What a page kept in its `sessionStorage`, and the origin it is for. */
export interface PageKept {
  readonly origin: string;
  readonly items: ReadonlyArray<readonly [string, string]>;
}

/** How long a page may take to say what it keeps: one that does not answer goes on awake. */
const READ_WITHIN = "2 seconds";

const READ = `(() => {
  try {
    return Object.entries(sessionStorage);
  } catch {
    return [];
  }
})()`;

const decodeItems = Schema.decodeUnknownOption(
  Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
);

export interface PageSleep {
  /** Has the pages of a session of the browser's ask for what they kept as they load. */
  readonly prepare: (session: Session) => void;
  /** What the page of `contents` keeps in its `sessionStorage`; none when it does not answer. */
  readonly read: (contents: WebContents) => Effect.Effect<Option.Option<PageKept>>;
  /** Gives `kept` back to the first page of its origin that `contents` loads. */
  readonly give: (contents: WebContents, kept: PageKept) => void;
}

/** Hears the tabs' pages about their sleep, as long as the scope lives. */
export const servePageSleep = Effect.fn("DesktopBrowser.pageSleep")(function* (options: {
  readonly preload: string;
}) {
  const giving = new WeakMap<WebContents, PageKept>();
  const prepared = new Map<Session, string>();

  const onKept = (event: IpcMainEvent) => {
    const kept = giving.get(event.sender);
    const given = kept !== undefined && event.senderFrame?.origin === kept.origin;
    if (given) giving.delete(event.sender);
    // Always answered: the page waits for it.
    event.returnValue = given ? kept.items : null;
  };
  ipcMain.on(PAGE_KEPT_CHANNEL, onKept);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      ipcMain.removeListener(PAGE_KEPT_CHANNEL, onKept);
      for (const [session, id] of prepared) session.unregisterPreloadScript(id);
      prepared.clear();
    }),
  );

  const pageSleep: PageSleep = {
    prepare: (session) => {
      if (prepared.has(session)) return;
      prepared.set(
        session,
        session.registerPreloadScript({
          type: "frame",
          id: "j3-page-sleep",
          filePath: options.preload,
        }),
      );
    },
    read: (contents) =>
      Effect.promise(async (): Promise<unknown> => {
        if (contents.isDestroyed()) return undefined;
        return contents
          .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.sleep, [{ code: READ }])
          .catch(() => undefined);
      }).pipe(
        Effect.timeoutOption(READ_WITHIN),
        Effect.map((answer) =>
          Option.flatMap(answer, decodeItems).pipe(
            Option.filter(() => !contents.isDestroyed()),
            Option.map((items) => ({ origin: contents.mainFrame.origin, items })),
          ),
        ),
      ),
    give: (contents, kept) => {
      if (kept.items.length > 0) giving.set(contents, kept);
    },
  };
  return pageSleep;
});
