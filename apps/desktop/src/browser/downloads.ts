// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Electron asks where a download goes, and tells how it goes, in callbacks that want an answer at once.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { BrowserTabRef } from "@j3-bots/contracts";
import {
  type BrowserWindowKind,
  DesktopDownload,
  type DesktopBrowserCommand,
  DownloadDanger,
  type DownloadSettings,
  DownloadState,
} from "@j3-bots/desktop-bridge";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import {
  app,
  type BrowserWindow,
  type DownloadItem,
  dialog,
  type NativeImage,
  type OpenDialogOptions,
  type Session,
  shell,
} from "electron";
import { DesktopSettings } from "../settings.ts";
import { freeName, insecureDownload, runnableFile, savedName } from "./files.ts";
import { makeKept } from "./kept.ts";
import { siteOrigin } from "./permissions.ts";

// The browser's downloads, as Chrome keeps them: where the person's go (the
// folder they picked, or a save dialog when they asked for one), the warning
// before a file that runs as a program or came over an insecure connection
// is kept, pausing, resuming, cancelling and retrying, carrying on after the
// app restarts where Chromium can, and the list of them kept on this
// computer until the person clears it. A bot's download is the server's
// (`host.ts`): it is listed here, and the person can only stop it. As in
// Chrome, each kind of window has its own list (decision 0169): a private
// window's downloads are listed only in the private windows, never kept, and
// forgotten with the last of them, their files left where they are.

/** How many downloads the list keeps between launches, the latest. */
const KEPT = 500;
/** How many the bubble lists at most. */
const BUBBLE = 20;
/** How long a download that ended stays in the bubble after it began. */
const RECENT_MS = 24 * 60 * 60 * 1000;
/** The longest address a download keeps; a longer one, as a `data:` address, is not kept. */
const MAX_URL = 8192;
/** How long a download an extension asked for may take to begin. */
const BEGIN_WAIT = Duration.seconds(30);

/**
 * What Chromium needs to carry on with a download where it stopped after the
 * app restarts (`session.createInterruptedDownload`): the file so far, the
 * addresses it came by, and what the site said of it, to ask for the rest.
 */
const Resume = Schema.Struct({
  urlChain: Schema.NonEmptyArray(Schema.String),
  mimeType: Schema.String,
  offset: Schema.Int,
  length: Schema.Int,
  lastModified: Schema.String,
  eTag: Schema.String,
  startTime: Schema.Finite,
});
type Resume = typeof Resume.Type;

/**
 * The list as it is kept between launches: each download as it was, where
 * its file is once it is the person's (`file`), where it is written while it
 * comes in (`path`), whether the person saw it end, and how to carry on with
 * it. One kept by an earlier version has only what that version kept.
 */
const KeptDownloads = Schema.Struct({
  downloads: Schema.Array(
    Schema.Struct({
      entry: Schema.Struct({
        id: DesktopDownload.fields.id,
        name: DesktopDownload.fields.name,
        url: Schema.optionalKey(DesktopDownload.fields.url),
        received: DesktopDownload.fields.received,
        total: DesktopDownload.fields.total,
        state: DownloadState,
        danger: Schema.optionalKey(Schema.NullOr(DownloadDanger)),
        by: DesktopDownload.fields.by,
        tab: DesktopDownload.fields.tab,
        at: DesktopDownload.fields.at,
        inDownloads: DesktopDownload.fields.inDownloads,
      }),
      file: Schema.NullOr(Schema.String),
      path: Schema.optionalKey(Schema.NullOr(Schema.String)),
      seen: Schema.optionalKey(Schema.Boolean),
      resume: Schema.optionalKey(Schema.NullOr(Resume)),
      /** When it ended, in milliseconds since the epoch. */
      ended: Schema.optionalKey(Schema.Int),
      mime: Schema.optionalKey(Schema.String),
      referrer: Schema.optionalKey(Schema.String),
      /** The extension that began it, by its id and name (`chrome.downloads.download`). */
      byExtension: Schema.optionalKey(Schema.Struct({ id: Schema.String, name: Schema.String })),
    }),
  ),
});

/** A download the list shows, with what is behind it. */
interface Download {
  /** The download, while this launch of the app runs it; `null` for one listed from before. */
  item: DownloadItem | null;
  entry: DesktopDownload;
  /** Where the file is, once it is the person's to open. */
  file: string | null;
  /** Where it is written, once that is known. */
  path: string | null;
  /** A private tab's: listed in the private windows while one is open, never kept. */
  readonly private: boolean;
  /** The person had the bubble open since it began, or since it ended. */
  seen: boolean;
  /** The session it came in, which Retry downloads it again in; `null` for one listed from before. */
  session: Session | null;
  resume: Resume | null;
  /** The person discarded it: it goes from the list once its download stops. */
  discarded: boolean;
  /** When it ended, in milliseconds since the epoch, once it did. */
  ended: number | null;
  /** The type of its file, as the site said. */
  mime: string;
  /** The page it was begun from. */
  referrer: string;
  /** The addresses it came by, the first asked for, the last the file's. */
  chain: ReadonlyArray<string>;
  /** The extension that began it. */
  byExtension: DownloadExtension | null;
}

/** An extension, as a download it began names it. */
interface DownloadExtension {
  readonly id: string;
  readonly name: string;
}

/**
 * A download of the person's, as an extension sees it (`chrome.downloads`):
 * its entry, where its file is written (`path`), and what Chrome tells of it
 * besides.
 */
export interface DownloadRecord {
  readonly entry: DesktopDownload;
  readonly path: string | null;
  readonly ended: number | null;
  readonly mime: string;
  readonly referrer: string;
  readonly firstUrl: string;
  readonly finalUrl: string;
  readonly byExtension: DownloadExtension | null;
}

/** What `chrome.downloads.download` asks for: where from, and how the file is named. */
interface DownloadAsked {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** A name, or a path under the downloads folder, `null` for the site's own. */
  readonly filename: string | null;
  /** What to do when a file of that name is there: another name, over it, or ask. */
  readonly conflict: "uniquify" | "overwrite" | "prompt";
  /** Ask where to save it, or never, or as the person's setting says (`null`). */
  readonly saveAs: boolean | null;
  readonly by: DownloadExtension;
}

/** How a download an extension asked for went: begun, under its id, or why it did not. */
type DownloadBegun =
  | { readonly _tag: "begun"; readonly id: string }
  | { readonly _tag: "failed"; readonly error: string };

/** Where a person's download comes from. */
export interface DownloadSource {
  readonly tab: BrowserTabRef | null;
  readonly private: boolean;
  readonly session: Session;
  /** The address of the page that began it. */
  readonly page: string;
}

/** The commands of the downloads (`DesktopBrowserCommand`). */
export type DownloadCommand = Extract<
  DesktopBrowserCommand,
  {
    readonly _tag:
      | "openDownload"
      | "showDownload"
      | "pauseDownload"
      | "resumeDownload"
      | "cancelDownload"
      | "retryDownload"
      | "keepDownload"
      | "discardDownload"
      | "removeDownload"
      | "dragDownload"
      | "seeDownloads"
      | "clearDownloads"
      | "chooseDownloadFolder"
      | "askWhereToSave";
  }
>;

export interface Downloads {
  /** A person's download begins: it goes where they asked, warned about when it should be, and listed. */
  readonly person: (item: DownloadItem, from: DownloadSource) => void;
  /** A bot's download begins on `tab`, which the server keeps: listed. */
  readonly bot: (item: DownloadItem, tab: BrowserTabRef) => void;
  /**
   * A bot's download, too large for the server, is now the person's: at
   * `file`, in their downloads; `null` when it could not be put there.
   */
  readonly handedOver: (item: DownloadItem, file: string | null) => void;
  /**
   * The next download of `url`, which the person begins in `tab`, asks where
   * to save it: the page's Save link as… and Save image as….
   */
  readonly saveAs: (url: string, tab: BrowserTabRef) => void;
  /**
   * The tab the person began, tried again or resumed a download in whose
   * sites have yet to answer, to ask them there what `site` asks: the one from
   * `site`, or the last, as a download may be sent on to any site.
   */
  readonly askedIn: (site: string) => BrowserTabRef | null;
  /**
   * Carries out a command from a window of `kind`, on that kind's downloads
   * alone: the person's from the window they gave it in, or an extension's,
   * from none.
   */
  readonly command: (
    asked: DownloadCommand,
    kind: BrowserWindowKind,
    from: CommandedFrom | null,
  ) => void;
  /** Forgets the shared downloads that ended and began since `since` (`null`: all of them); the files stay. */
  readonly forget: (since: number | null) => void;
  /**
   * The last private window closed: its downloads still coming in stop, as
   * Chrome cancels them, and every private one is forgotten; the files of
   * those that ended stay.
   */
  readonly forgetPrivate: () => void;
  /** How many private downloads still come in, or wait to: what closing the last private window cancels. */
  readonly privateComing: () => number;
  /** Whether one that `tab`'s page began still comes in, or waits to. */
  readonly comingFrom: (tab: BrowserTabRef) => boolean;
  /** The ones the bubble of a window of `kind` lists, the latest first. */
  readonly bubble: (kind: BrowserWindowKind) => ReadonlyArray<DesktopDownload>;
  /** One of `kind` began or ended since the person last had the bubble open in a window of that kind. */
  readonly unseen: (kind: BrowserWindowKind) => boolean;
  /** Moves whenever one of `kind` is added, ends or is taken off the list. */
  readonly revision: (kind: BrowserWindowKind) => number;
  /** Every download of `kind` listed whose name or address holds the words of `text`, the latest first. */
  readonly find: (text: string, kind: BrowserWindowKind) => ReadonlyArray<DesktopDownload>;
  readonly settings: () => DownloadSettings;
  /** The person's downloads, never a private tab's or a bot's, the oldest first. */
  readonly records: () => ReadonlyArray<DownloadRecord>;
  /** Begins a download an extension asked for, in the shared tabs' session. */
  readonly begin: (asked: DownloadAsked) => Promise<DownloadBegun>;
  /** Deletes the file of the download `id`, which ended complete: answers whether it is gone. */
  readonly removeFile: (id: string) => Promise<boolean>;
  /** Tells `listener` each change to the list, until the answer is called. */
  readonly watch: (listener: () => void) => () => void;
}

/** The window a command came from, and the tab in front in it, if any. */
interface CommandedFrom {
  readonly window: BrowserWindow;
  readonly tab: BrowserTabRef | null;
}

/** A download the person set going, by its address, and the tab they did it in. */
interface SetGoing {
  readonly url: string;
  readonly tab: BrowserTabRef;
}

/** Whether `download` is still coming in, or waits to be: what the list never drops. */
const live = (download: Download) =>
  download.entry.state === "progressing" ||
  (download.item !== null && download.entry.state === "paused");

/** The kind of window that lists `download`. */
const kindOf = (download: Download): BrowserWindowKind => (download.private ? "private" : "shared");

/** An address short enough to keep, or none. */
const keptUrl = (url: string) => (url.length <= MAX_URL ? url : "");

/** The words of `text`, as a search finds them. */
const wordsOf = (text: string) => text.toLocaleLowerCase().split(/\s+/).filter(Boolean);

/**
 * The browser's downloads, kept in `file`, for as long as the scope lives.
 * `shared` is the session of the shared tabs, which a download carried over
 * from before the app restarted resumes in. `icon` is what a file dragged out
 * of the window shows under the pointer.
 */
export const makeDownloads = (options: {
  readonly file: string;
  readonly shared: Session;
  readonly icon: NativeImage;
  readonly now: () => number;
  readonly changed: () => void;
}): Effect.Effect<Downloads, never, Scope.Scope | FileSystem.FileSystem | DesktopSettings> =>
  Effect.gen(function* () {
    const settings = yield* DesktopSettings;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());
    const platform = process.platform;
    const downloads = new Map<string, Download>();
    const revisions: Record<BrowserWindowKind, number> = { shared: 0, private: 0 };

    const kept = yield* makeKept(options.file, KeptDownloads, { downloads: [] });
    // The list as an earlier launch left it: one still coming in then was cut short by the quit.
    for (const listed of kept.get().downloads) {
      const { entry, file, path, seen, resume } = listed;
      const stopped = entry.state === "progressing" || entry.state === "paused";
      downloads.set(entry.id, {
        item: null,
        entry: {
          ...entry,
          url: entry.url ?? "",
          speed: 0,
          danger: entry.danger ?? null,
          state: stopped ? "interrupted" : entry.state,
          resumable: (resume ?? null) !== null,
        },
        file,
        path: path ?? null,
        private: false,
        seen: seen ?? true,
        session: null,
        resume: resume ?? null,
        discarded: false,
        ended: listed.ended ?? null,
        mime: listed.mime ?? resume?.mimeType ?? "",
        referrer: listed.referrer ?? "",
        chain: resume?.urlChain ?? (entry.url === undefined ? [] : [entry.url]),
        byExtension: listed.byExtension ?? null,
      });
    }
    const keep = () =>
      kept.set({
        downloads: [...downloads.values()]
          .filter((download) => !download.private)
          .slice(-KEPT)
          .map(({ entry, file, path, seen, resume, ended, mime, referrer, byExtension }) => ({
            entry,
            file,
            path,
            seen,
            resume,
            mime,
            referrer,
            ...(ended === null ? {} : { ended }),
            ...(byExtension === null ? {} : { byExtension }),
          })),
      });
    const watchers = new Set<() => void>();
    /** The list changed: what it shows, and what the downloads page of `listed` lists when given. */
    const changed = (listed: BrowserWindowKind | null) => {
      if (listed !== null) revisions[listed] += 1;
      keep();
      options.changed();
      for (const watcher of watchers) watcher();
    };
    /** The downloads of `kind`. */
    const ofKind = (kind: BrowserWindowKind) =>
      [...downloads.values()].filter((download) => kindOf(download) === kind);

    const current = yield* settings.get;
    let folder = current.downloadFolder;
    let ask = current.askWhereToSave;
    /** The folder the person picked, while it is there; the system's downloads folder otherwise. */
    const folderNow = () =>
      folder !== null && NodeFS.existsSync(folder) ? folder : app.getPath("downloads");
    const changeSettings = (
      change: (now: { readonly folder: string | null; readonly ask: boolean }) => {
        readonly folder: string | null;
        readonly ask: boolean;
      },
    ) =>
      runFork(
        settings
          .update((now) => {
            const next = change({ folder: now.downloadFolder, ask: now.askWhereToSave });
            return { ...now, downloadFolder: next.folder, askWhereToSave: next.ask };
          })
          .pipe(
            Effect.tap((now) =>
              Effect.sync(() => {
                folder = now.downloadFolder;
                ask = now.askWhereToSave;
                options.changed();
              }),
            ),
            Effect.catch((error) =>
              Effect.logWarning("Keeping where the browser's downloads go failed", error),
            ),
          ),
      );

    /** The downloads set going that have not begun yet, and whether each asks where to save it. */
    const coming: Array<SetGoing & { readonly saveAs: boolean }> = [];
    /** The downloads from before the app restarted that the person resumed, by where they are written. */
    const resuming = new Map<
      string,
      { readonly download: Download; readonly tab: BrowserTabRef | null }
    >();
    /** The downloads set going again whose sites have yet to answer. */
    const goingOn = new Set<SetGoing>();
    /** Has `item` carry on, as the person asked in `tab`, or an extension in none. */
    const carryOn = (item: DownloadItem, tab: BrowserTabRef | null) => {
      const cut = item.getState() === "interrupted";
      // It tells at once that it goes on, and next once its site answered, or it failed.
      item.resume();
      if (!cut || tab === null) return;
      const going = { url: item.getURL(), tab };
      goingOn.add(going);
      const answered = () => {
        goingOn.delete(going);
        item.off("updated", answered);
        item.off("done", answered);
      };
      item.on("updated", answered);
      item.on("done", answered);
    };

    const mint = () => Buffer.from(SecureRandom.randomBytesUnsafe(12)).toString("base64url");

    /** What `item` says of itself now, in `download`'s entry. */
    const read = (download: Download, item: DownloadItem) => {
      const path = item.getSavePath();
      if (path !== "") download.path = path;
      const state = item.getState();
      const paused = state === "progressing" && item.isPaused();
      download.entry = {
        ...download.entry,
        name: (path === "" ? download.entry.name : NodePath.basename(path)).slice(0, 1024),
        url: keptUrl(item.getURL()),
        received: Math.max(0, item.getReceivedBytes()),
        total: Math.max(0, item.getTotalBytes()),
        speed:
          state === "progressing" && !paused
            ? Math.max(0, Math.round(item.getCurrentBytesPerSecond()))
            : 0,
        state: paused ? "paused" : state,
        resumable: state === "interrupted" && item.canResume(),
      };
      const chain = item.getURLChain();
      const first = chain[0];
      if (chain.length > 0) download.chain = chain;
      download.mime = item.getMimeType();
      // Only what the next launch can carry on with: the person's, while it is not done.
      download.resume =
        first !== undefined &&
        path !== "" &&
        download.entry.by === "person" &&
        !download.private &&
        (state === "progressing" || state === "interrupted")
          ? {
              urlChain: [first, ...chain.slice(1)],
              mimeType: item.getMimeType(),
              offset: download.entry.received,
              length: download.entry.total,
              lastModified: item.getLastModifiedTime(),
              eTag: item.getETag(),
              startTime: item.getStartTime(),
            }
          : null;
    };

    /** Follows `item` for `download`, from now until it ends. */
    const follow = (download: Download, item: DownloadItem) => {
      download.item = item;
      read(download, item);
      item.on("updated", () => {
        const before = download.entry.state;
        read(download, item);
        // A warning waits for the person: what came in meanwhile stays paused.
        if (download.entry.danger !== null && download.entry.state === "progressing") item.pause();
        changed(download.entry.state !== before ? kindOf(download) : null);
      });
      item.once("done", (_event, state) => {
        // Turned down in the save dialog, so never placed, or discarded: as if it never began.
        if ((state === "cancelled" && item.getSavePath() === "") || download.discarded) {
          downloads.delete(download.entry.id);
          changed(kindOf(download));
          return;
        }
        read(download, item);
        download.ended = options.now();
        if (state === "completed" && download.entry.by === "person")
          download.file = item.getSavePath();
        // How it ended is news, unless the bubble is open to see it, which says so as it closes.
        download.seen = false;
        changed(kindOf(download));
      });
    };

    /** Lists a new download, the latest. */
    const add = (
      item: DownloadItem,
      by: "person" | "bot",
      tab: BrowserTabRef | null,
      from: {
        readonly private: boolean;
        readonly session: Session | null;
        readonly page: string;
        readonly byExtension: DownloadExtension | null;
      },
      danger: DownloadDanger | null,
    ) => {
      const id = mint();
      const download: Download = {
        item,
        file: null,
        path: null,
        private: from.private,
        seen: false,
        session: from.session,
        resume: null,
        discarded: false,
        ended: null,
        mime: item.getMimeType(),
        referrer: from.page,
        chain: item.getURLChain(),
        byExtension: from.byExtension,
        entry: {
          id,
          name: item.getFilename().slice(0, 1024),
          url: keptUrl(item.getURL()),
          received: 0,
          total: Math.max(0, item.getTotalBytes()),
          speed: 0,
          state: "progressing",
          danger,
          resumable: false,
          by,
          tab,
          at: Math.floor(item.getStartTime() * 1000),
          inDownloads: by === "person",
        },
      };
      downloads.set(id, download);
      // Past what is kept, the oldest that ended go.
      const ended = [...downloads.values()].filter((each) => !live(each));
      for (const old of ended.slice(0, Math.max(0, downloads.size - KEPT))) {
        downloads.delete(old.entry.id);
      }
      follow(download, item);
      changed(kindOf(download));
      return download;
    };

    /** The downloads extensions asked for that have not begun yet, the first asked first. */
    const begun: Array<{
      readonly asked: DownloadAsked;
      readonly answer: (begun: DownloadBegun) => void;
    }> = [];
    const begin = (asked: DownloadAsked) =>
      runPromise(
        Effect.gen(function* () {
          const done = yield* Deferred.make<DownloadBegun>();
          const waiting = {
            asked,
            answer: (answer: DownloadBegun) => Deferred.doneUnsafe(done, Exit.succeed(answer)),
          };
          begun.push(waiting);
          options.shared.downloadURL(asked.url, { headers: { ...asked.headers } });
          // One that never arrives, as an address nothing answers, failed on the network.
          return yield* Deferred.await(done).pipe(
            Effect.timeoutOption(BEGIN_WAIT),
            Effect.map(
              Option.getOrElse((): DownloadBegun => ({ _tag: "failed", error: "NETWORK_FAILED" })),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                const at = begun.indexOf(waiting);
                if (at !== -1) begun.splice(at, 1);
              }),
            ),
          );
        }),
      );

    const person = (item: DownloadItem, from: DownloadSource) => {
      // One from before the app restarted, which the person resumed: it carries on where it was.
      if (item.getState() === "interrupted") {
        const asked = resuming.get(item.getSavePath());
        if (asked !== undefined) {
          const { download: resumed, tab } = asked;
          resuming.delete(item.getSavePath());
          resumed.session = from.session;
          follow(resumed, item);
          if (resumed.entry.danger === null) carryOn(item, tab);
          changed(kindOf(resumed));
          return;
        }
      }
      const first = item.getURLChain()[0] ?? item.getURL();
      const insecure = insecureDownload(from.page, item.getURL());
      const at = coming.findIndex((each) => each.url === first);
      const saveAs = at !== -1 && coming.splice(at, 1)[0]?.saveAs === true;
      // One an extension began: named, placed and asked for as it said.
      const waiting = begun.findIndex((each) => each.asked.url === first);
      const extension = waiting === -1 ? null : (begun.splice(waiting, 1)[0] ?? null);
      const wanted = extension?.asked ?? null;
      const name = wanted?.filename ?? savedName(item.getFilename());
      const into = folderNow();
      // An insecure one is warned about before anything else, the save dialog too.
      const conflicting =
        wanted?.conflict === "prompt" && NodeFS.existsSync(NodePath.join(into, name));
      const asking = !insecure && ((wanted?.saveAs ?? (saveAs || ask)) || conflicting);
      if (asking) {
        item.setSaveDialogOptions({ defaultPath: NodePath.join(into, name) });
      } else if (wanted?.conflict === "overwrite") {
        item.setSavePath(NodePath.join(into, name));
      } else {
        // A name with folders in it keeps them: the free name is the file's own.
        const folder = NodePath.join(into, NodePath.dirname(name));
        NodeFS.mkdirSync(folder, { recursive: true });
        item.setSavePath(
          NodePath.join(
            folder,
            freeName(NodePath.basename(name), (candidate) =>
              NodeFS.existsSync(NodePath.join(folder, candidate)),
            ),
          ),
        );
      }
      // A file the person chose where to save in the dialog is one they meant to keep, as in Chrome.
      const danger: DownloadDanger | null = insecure
        ? "insecure"
        : !asking && runnableFile(name, platform)
          ? "file"
          : null;
      const download = add(
        item,
        "person",
        from.tab,
        { ...from, byExtension: wanted?.by ?? null },
        danger,
      );
      if (danger !== null) item.pause();
      extension?.answer({ _tag: "begun", id: download.entry.id });
    };

    const bot = (item: DownloadItem, tab: BrowserTabRef) => {
      add(item, "bot", tab, { private: false, session: null, page: "", byExtension: null }, null);
    };

    const handedOver = (item: DownloadItem, file: string | null) => {
      const download = [...downloads.values()].find((each) => each.item === item);
      if (download === undefined) return;
      download.file = file;
      // One that could not be put there is lost: the list says it did not finish.
      download.entry =
        file === null
          ? { ...download.entry, state: "interrupted", resumable: false }
          : {
              ...download.entry,
              inDownloads: true,
              name: NodePath.basename(file).slice(0, 1024),
              danger: runnableFile(file, platform) ? "file" : null,
            };
      changed(kindOf(download));
    };

    /** Deletes the file `path` names, off the main thread, as a discarded or cancelled one leaves none. */
    const remove = (path: string | null) => {
      if (path === null) return;
      runFork(
        Effect.promise(() => NodeFS.promises.rm(path, { force: true }).catch(() => undefined)),
      );
    };

    /** Asks Chromium to carry on with `download`, from before the app restarted, where it stopped. */
    const resumeKept = (download: Download, tab: BrowserTabRef | null) => {
      const { resume, path } = download;
      if (resume === null || path === null) return;
      resuming.set(path, { download, tab });
      options.shared.createInterruptedDownload({
        path,
        urlChain: [...resume.urlChain],
        mimeType: resume.mimeType,
        offset: resume.offset,
        length: resume.length,
        lastModified: resume.lastModified,
        eTag: resume.eTag,
        startTime: resume.startTime,
      });
    };

    /** The file of a download the person may open: theirs, there, and not waiting on a warning. */
    const openable = (download: Download) =>
      download.entry.inDownloads &&
      download.entry.state === "completed" &&
      download.entry.danger === null &&
      download.file !== null
        ? download.file
        : null;

    const command = (
      asked: DownloadCommand,
      kind: BrowserWindowKind,
      from: CommandedFrom | null,
    ) => {
      const window = from?.window ?? null;
      const tab = from?.tab ?? null;
      switch (asked._tag) {
        case "seeDownloads": {
          const theirs = ofKind(kind);
          if (theirs.every((download) => download.seen)) return;
          for (const download of theirs) download.seen = true;
          return changed(null);
        }
        case "clearDownloads":
          for (const download of ofKind(kind)) {
            if (!live(download)) downloads.delete(download.entry.id);
          }
          return changed(kind);
        case "askWhereToSave":
          return changeSettings((now) => ({ ...now, ask: asked.ask }));
        case "chooseDownloadFolder": {
          const choosing: OpenDialogOptions = {
            defaultPath: folderNow(),
            properties: ["openDirectory", "createDirectory"],
          };
          runFork(
            Effect.promise(() =>
              window === null || window.isDestroyed()
                ? dialog.showOpenDialog(choosing)
                : dialog.showOpenDialog(window, choosing),
            ).pipe(
              Effect.andThen(({ canceled, filePaths }) => {
                const chosen = filePaths[0];
                if (canceled || chosen === undefined) return Effect.void;
                return Effect.sync(() => changeSettings((now) => ({ ...now, folder: chosen })));
              }),
            ),
          );
          return;
        }
        default:
          break;
      }
      const download = downloads.get(asked.id);
      // A window acts on the downloads it lists alone.
      if (download === undefined || kindOf(download) !== kind) return;
      const { item } = download;
      const mine = download.entry.by === "person";
      switch (asked._tag) {
        case "openDownload": {
          const file = openable(download);
          if (file !== null) void shell.openPath(file);
          return;
        }
        case "showDownload": {
          const file = openable(download);
          if (file !== null) shell.showItemInFolder(file);
          return;
        }
        case "dragDownload": {
          const file = openable(download);
          if (file === null || window === null || window.isDestroyed()) return;
          if (NodeFS.existsSync(file)) window.webContents.startDrag({ file, icon: options.icon });
          return;
        }
        case "pauseDownload":
          if (mine && item !== null && download.entry.state === "progressing") item.pause();
          return;
        case "resumeDownload":
          if (!mine || download.entry.danger !== null) return;
          if (item !== null && (download.entry.state === "paused" || download.entry.resumable)) {
            carryOn(item, tab);
          } else if (item === null && download.entry.state === "interrupted") {
            resumeKept(download, tab);
          }
          return;
        case "cancelDownload":
          if (item !== null && live(download)) return item.cancel();
          // One from before the app restarted: it stops here, and what came of it goes.
          if (item === null && mine && download.entry.state === "interrupted") {
            remove(download.path);
            download.resume = null;
            download.entry = { ...download.entry, state: "cancelled", resumable: false };
            changed(kindOf(download));
          }
          return;
        case "retryDownload": {
          const { url } = download.entry;
          const ended =
            download.entry.state === "cancelled" || download.entry.state === "interrupted";
          if (!mine || !ended || url === "" || live(download)) return;
          if (download.private && download.session === null) return;
          remove(download.path);
          downloads.delete(download.entry.id);
          changed(kindOf(download));
          if (tab !== null) coming.push({ url, tab, saveAs: false });
          (download.session ?? options.shared).downloadURL(url);
          return;
        }
        case "keepDownload":
          if (download.entry.danger === null) return;
          download.entry = { ...download.entry, danger: null };
          // It carries on, from where the warning paused it, or the quit stopped it.
          if (item !== null && download.entry.state !== "completed") carryOn(item, tab);
          else if (item === null && download.entry.state === "interrupted")
            resumeKept(download, tab);
          return changed(kindOf(download));
        case "discardDownload":
          if (download.entry.danger === null) return;
          if (item !== null && live(download)) {
            download.discarded = true;
            item.cancel();
            return;
          }
          remove(download.entry.state === "completed" ? download.file : download.path);
          downloads.delete(download.entry.id);
          return changed(kind);
        case "removeDownload":
          if (live(download)) return;
          downloads.delete(download.entry.id);
          return changed(kind);
      }
    };

    const forget = (since: number | null) => {
      let forgot = false;
      for (const download of ofKind("shared")) {
        if (live(download) || (since !== null && download.entry.at < since)) continue;
        downloads.delete(download.entry.id);
        forgot = true;
      }
      if (forgot) changed("shared");
    };

    const forgetPrivate = () => {
      const theirs = ofKind("private");
      if (theirs.length === 0) return;
      for (const download of theirs) {
        downloads.delete(download.entry.id);
        // Discarded, as how it ends lists nothing again.
        download.discarded = true;
        if (download.item !== null && live(download)) download.item.cancel();
      }
      changed("private");
    };

    const latestFirst = (kind: BrowserWindowKind) => ofKind(kind).toReversed();

    return {
      person,
      bot,
      handedOver,
      saveAs: (url, tab) => {
        coming.push({ url, tab, saveAs: true });
      },
      askedIn: (site) => {
        const waiting = [...coming, ...goingOn];
        const origin = siteOrigin(site);
        const its = waiting.findLast(({ url }) => siteOrigin(url) === origin);
        return (its ?? waiting.at(-1))?.tab ?? null;
      },
      command,
      forget,
      forgetPrivate,
      privateComing: () => ofKind("private").filter(live).length,
      comingFrom: (tab) =>
        ofKind("shared").some((download) => download.entry.tab === tab && live(download)),
      bubble: (kind) => {
        const since = options.now() - RECENT_MS;
        return latestFirst(kind)
          .filter(
            (download) =>
              live(download) || download.entry.danger !== null || download.entry.at >= since,
          )
          .slice(0, BUBBLE)
          .map((download) => download.entry);
      },
      unseen: (kind) => ofKind(kind).some((download) => !download.seen),
      revision: (kind) => revisions[kind],
      find: (text, kind) => {
        const words = wordsOf(text);
        return latestFirst(kind)
          .map((download) => download.entry)
          .filter((entry) => {
            const haystack = `${entry.name} ${entry.url}`.toLocaleLowerCase();
            return words.every((word) => haystack.includes(word));
          });
      },
      settings: () => ({ folder: folderNow(), ask }),
      records: () =>
        [...downloads.values()]
          .filter((download) => download.entry.by === "person" && !download.private)
          .map((download) => ({
            entry: download.entry,
            path: download.file ?? download.path,
            ended: download.ended,
            mime: download.mime,
            referrer: download.referrer,
            firstUrl: download.chain[0] ?? download.entry.url,
            finalUrl: download.chain.at(-1) ?? download.entry.url,
            byExtension: download.byExtension,
          })),
      begin,
      removeFile: async (id) => {
        const download = downloads.get(id);
        const file = download === undefined ? null : openable(download);
        if (file === null) return false;
        const gone = await NodeFS.promises.rm(file, { force: true }).then(
          () => true,
          () => false,
        );
        if (gone) changed(null);
        return gone;
      },
      watch: (watcher) => {
        watchers.add(watcher);
        return () => watchers.delete(watcher);
      },
    };
  });
