// SPDX-License-Identifier: AGPL-3.0-or-later
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ipcMain,
  type IpcMainEvent,
  type Session,
  type WebContents,
  type WebFrameMain,
  type WindowOpenHandlerResponse,
} from "electron";
import { framesOf } from "./frames.ts";
import { PAGE_KEPT_CHANNEL } from "./pageSleepCalls.ts";
import { answerEmpty } from "./probe.ts";
import { adoptable, settled } from "./tab.ts";
import { ISOLATED_WORLD } from "./worlds.ts";

// What a tab's pages keep in their `sessionStorage` across its sleep (`sleep`
// in host.ts): Chrome keeps it for a tab it discards, for each origin the tab
// was on, as a sign-in that goes through another site needs, and Electron
// drops it with the page. Read before the page goes, and given back to the
// first page of each origin as the tab opens again. Only the main frame's:
// what a frame of another site kept there is lost.
//
// Only a page of an origin reaches what was kept for it, and the tab left all
// but one. Chromium gives a page opened by another, before it runs anything, a
// copy of all its tab keeps. So the page about to go opens a blank one, out of
// anyone's sight, which visits each origin with every request answered here:
// nothing is sent, no site's code runs, and the page is told of nothing
// (**Verified** on Linux, Electron 44: some 50 ms an origin). Reading each page
// as it is left would cost every page that, and miss what it keeps last.

/** What a tab's pages kept in their `sessionStorage`, by the origin it is for. */
export type PageKept = Map<string, ReadonlyArray<readonly [string, string]>>;

/** How long a page may take to say what it keeps: one that does not answer goes on awake. */
const READ_WITHIN = "2 seconds";
/** How long the visit of an origin the tab left may take, in a process of its own: no one waits for it. */
const VISIT_WITHIN = "10 seconds";

/** By its place: an item named as one of the storage's own members, as "key", is no property of it. */
const READ = `(() => {
  try {
    return Array.from({ length: sessionStorage.length }, (_, at) => {
      const name = sessionStorage.key(at);
      return [name, sessionStorage.getItem(name)];
    });
  } catch {
    return [];
  }
})()`;

/** Whether a frame shows something in the person's own floating window. */
const FLOATS = `document.pictureInPictureElement !== null ||
  (globalThis.documentPictureInPicture?.window ?? null) !== null`;

const decodeItems = Schema.decodeUnknownOption(
  Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
);

export interface PageSleep {
  /** Has the pages of a session of the browser's ask for what they kept as they load: not a private one, whose tabs never sleep. */
  readonly prepare: (session: Session) => void;
  /**
   * Follows the pages of a tab's `contents`, from before its first: the first
   * of each origin has what `kept` holds of that origin then given back.
   */
  readonly follow: (contents: WebContents, kept: PageKept) => void;
  /**
   * What the tab's pages keep, those it left included, and what still waits
   * to be given back; none when a page does not answer.
   */
  readonly read: (contents: WebContents) => Effect.Effect<Option.Option<PageKept>>;
  /**
   * Whether the page, or a frame of it, has something in picture in picture,
   * which would close with it: one that does not answer counts as if it had.
   */
  readonly floats: (contents: WebContents) => Effect.Effect<boolean>;
  /**
   * What answers a page that opens another by the name `name`, when it is the
   * one its tab's storage is read in: no tab of anyone's. `null` for any other.
   */
  readonly opens: (name: string) => WindowOpenHandlerResponse | null;
}

/** What `contents`' page keeps now; none when it does not answer. */
const readPage = (contents: WebContents) =>
  Effect.promise(async (): Promise<unknown> => {
    if (contents.isDestroyed()) return undefined;
    return contents
      .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.sleep, [{ code: READ }])
      .catch(() => undefined);
  }).pipe(
    Effect.timeoutOption(READ_WITHIN),
    Effect.map((answer) => Option.flatMap(answer, decodeItems)),
  );

/** What was kept for `origin`, as `copy` finds it. */
const readOrigin = Effect.fn("DesktopBrowser.readOriginKept")(function* (
  copy: WebContents,
  origin: string,
) {
  const came = yield* Effect.promise(() =>
    copy.loadURL(`${origin}/`).then(
      () => true,
      () => false,
    ),
  ).pipe(Effect.timeoutOption(VISIT_WITHIN));
  if (Option.isNone(came) || copy.isDestroyed()) return Option.none();
  // One the browser refuses now, or takes elsewhere, the tab could not go back to either.
  if (!came.value || copy.mainFrame.origin !== origin) return Option.some([]);
  return yield* readPage(copy);
});

/** Hears the tabs' pages about their sleep, as long as the scope lives. */
export const servePageSleep = Effect.fn("DesktopBrowser.pageSleep")(function* (options: {
  readonly preload: string;
}) {
  /** Each tab's page: what waits to be given back, and the origins it was on. */
  const followed = new WeakMap<
    WebContents,
    { readonly kept: PageKept; readonly visited: Set<string> }
  >();
  const prepared = new Map<Session, string>();

  const onKept = (event: IpcMainEvent) => {
    const page = followed.get(event.sender);
    const origin = event.senderFrame?.origin ?? "";
    const first = page !== undefined && /^https?:/.test(origin) && !page.visited.has(origin);
    // Always answered: the page waits for it.
    event.returnValue = first ? (page.kept.get(origin) ?? null) : null;
    if (first) page.visited.add(origin);
  };
  ipcMain.on(PAGE_KEPT_CHANNEL, onKept);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      ipcMain.removeListener(PAGE_KEPT_CHANNEL, onKept);
      for (const [session, id] of prepared) session.unregisterPreloadScript(id);
      prepared.clear();
    }),
  );

  const mintName = () => Buffer.from(SecureRandom.randomBytesUnsafe(16)).toString("base64url");
  /** What the names of the pages opened to be read in begin with, which no site can guess. */
  const copyName = `j3-${mintName()}-`;
  /** Whoever waits for one of them, by its name. */
  const copies = new Map<string, (copy: WebContents) => void>();
  /**
   * A blank page with a copy of all that `contents`' tab keeps, until the
   * scope ends; `null` when its page opens none.
   */
  const copyOf = Effect.fn("DesktopBrowser.copyKept")(function* (contents: WebContents) {
    const name = `${copyName}${mintName()}`;
    const copy = yield* Effect.callback<WebContents | null>((resume) => {
      copies.set(name, (opened) => resume(Effect.succeed(opened)));
      contents
        .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.sleep, [
          { code: `open("about:blank", "${name}") !== null` },
        ])
        .then(
          (opens) => {
            if (opens !== true) resume(Effect.succeed(null));
          },
          () => resume(Effect.succeed(null)),
        );
    }).pipe(
      Effect.timeoutOption(READ_WITHIN),
      Effect.map(Option.getOrNull),
      Effect.ensuring(Effect.sync(() => copies.delete(name))),
    );
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (copy !== null && !copy.isDestroyed()) copy.close();
      }),
    );
    return copy;
  });
  /** What the tab of `contents` keeps for `origins`, which it left; none when a visit brought no answer. */
  const readLeft = Effect.fn("DesktopBrowser.readLeftKept")(
    function* (contents: WebContents, origins: ReadonlyArray<string>) {
      const kept: PageKept = new Map();
      if (origins.length === 0) return Option.some(kept);
      const copy = yield* copyOf(contents);
      if (copy === null) return Option.none<PageKept>();
      // On its way to the blank page it was opened on, which another load would cut short.
      yield* Effect.timeoutOption(settled(copy), READ_WITHIN);
      // The page that opened it may stop meanwhile, and one thread runs them both.
      const empty = yield* Effect.timeoutOption(answerEmpty(copy), READ_WITHIN);
      if (Option.isNone(empty)) return Option.none<PageKept>();
      for (const origin of origins) {
        const items = yield* readOrigin(copy, origin);
        if (Option.isNone(items)) return Option.none<PageKept>();
        kept.set(origin, items.value);
      }
      return Option.some(kept);
    },
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning("What a tab's pages keep was not read: it stays awake", error),
        Option.none<PageKept>(),
      ),
    ),
    Effect.scoped,
  );

  const pageSleep: PageSleep = {
    prepare: (session) => {
      if (prepared.has(session) || !session.isPersistent()) return;
      prepared.set(
        session,
        session.registerPreloadScript({
          type: "frame",
          id: "j3-page-sleep",
          filePath: options.preload,
        }),
      );
    },
    follow: (contents, kept) => {
      followed.set(contents, { kept, visited: new Set() });
    },
    read: Effect.fn("DesktopBrowser.readKept")(function* (contents) {
      const page = followed.get(contents);
      if (page === undefined || contents.isDestroyed()) return Option.none();
      const { origin } = contents.mainFrame;
      const left = yield* readLeft(
        contents,
        [...page.visited].filter((each) => each !== origin),
      );
      if (Option.isNone(left)) return Option.none();
      // Last, as the page goes on keeping things meanwhile.
      const shown = yield* readPage(contents);
      if (Option.isNone(shown)) return Option.none();
      if (contents.isDestroyed() || contents.mainFrame.origin !== origin) return Option.none();
      const waiting = [...page.kept].filter(([each]) => !page.visited.has(each));
      const kept: PageKept = new Map([...waiting, ...left.value, [origin, shown.value]]);
      return Option.some(new Map([...kept].filter(([, items]) => items.length > 0)));
    }),
    floats: (contents) =>
      Effect.promise(async () => {
        if (contents.isDestroyed()) return false;
        // A frame that is gone by now shows nothing.
        const asks = async (frame: WebFrameMain): Promise<unknown> =>
          frame.executeJavaScript(FLOATS);
        const said = await Promise.all(
          framesOf(contents).map((frame) => asks(frame).catch(() => false)),
        );
        return said.includes(true);
      }).pipe(Effect.timeoutOption(READ_WITHIN), Effect.map(Option.getOrElse(() => true))),
    opens: (name) => {
      if (!name.startsWith(copyName)) return null;
      // Too late: no one waits for it any more.
      if (!copies.has(name)) return { action: "deny" };
      return {
        action: "allow",
        outlivesOpener: true,
        createWindow: (created) => {
          const copy = adoptable(created);
          if (copy === undefined) throw new Error("Electron handed no page over.");
          const opened = copies.get(name);
          if (opened === undefined) setImmediate(() => copy.close());
          else opened(copy);
          return copy;
        },
      };
    },
  };
  return pageSleep;
});
