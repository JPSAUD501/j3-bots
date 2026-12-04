// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReleaseNotes, ReleaseNumber } from "@j3-bots/i18n/release-notes";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Cell, type Readable } from "../Store.ts";
import type { ServerUpdateView } from "../update/ServerUpdate.ts";

// "What's new", the same on every client (decision 0124): the notes of the
// releases the person can use, up to the one their server runs, as far as
// the notes shipped with this app go; the page opening by itself once after
// an update, unless they turned that off or the update came by itself
// (decision 0158), which a quiet line says instead; and the mark that points
// to it until it is opened. It follows the server's version as this device last
// saw it, kept on the device, since the server is what an update brings the
// features to, and grows as an updated app brings newer notes. Each platform
// supplies where it is kept, and when the page may open (not over the first
// run, a pairing or the update prompt).

/**
 * What a device keeps: the server's version it last saw, the newest release
 * whose notes it showed, and whether they open by themselves after an update.
 */
export interface WhatsNewSeen {
  readonly server: string | null;
  readonly opened: ReleaseNumber | null;
  readonly openAfterUpdate: boolean;
}

/** Where a device keeps `WhatsNewSeen`; a store that fails keeps it for this launch only. */
export interface WhatsNewStore {
  /** What the device kept; null when it kept nothing it can read, as a new device. */
  readonly read: () => WhatsNewSeen | null;
  readonly write: (seen: WhatsNewSeen) => void;
}

const SeenJson = Schema.fromJsonString(
  Schema.Struct({
    server: Schema.NullOr(Schema.String),
    opened: Schema.NullOr(
      Schema.TemplateLiteral([Schema.Number, ".", Schema.Number, ".", Schema.Number]),
    ),
    // Kept from 0.19.0 on; a device from before kept none, and opens them.
    openAfterUpdate: Schema.optionalKey(Schema.Boolean),
  }),
);
const decodeSeen = Schema.decodeUnknownOption(SeenJson);
const encodeSeen = Schema.encodeSync(SeenJson);

/**
 * A `WhatsNewStore` over a platform's string storage: `get` and `set` may
 * throw, as a browser's storage does when it is refused, and what they keep
 * may be anything; either reads as a new device.
 */
export const whatsNewStore = (storage: {
  readonly get: () => string | null;
  readonly set: (value: string) => void;
}): WhatsNewStore => ({
  read: () => {
    try {
      return Option.match(decodeSeen(storage.get()), {
        onNone: () => null,
        onSome: ({ server, opened, openAfterUpdate }) => ({
          server,
          opened,
          openAfterUpdate: openAfterUpdate ?? true,
        }),
      });
    } catch {
      return null;
    }
  },
  write: (seen) => {
    try {
      storage.set(encodeSeen(seen));
    } catch {
      // Kept for this launch only.
    }
  },
});

/**
 * The notes of the releases to show, which load apart from the client's
 * first load: `waiting` until they are needed and while they load, `read`
 * once loaded, `unread` when they could not be, until What's new is opened
 * again.
 */
export type WhatsNewNotes =
  | { readonly _tag: "waiting" }
  | { readonly _tag: "read"; readonly releases: ReadonlyArray<ReleaseNotes> }
  | { readonly _tag: "unread" };

export interface WhatsNewView {
  /** The releases up to the server's, newest first. Empty: there is nothing to show, and no place for it. */
  readonly versions: ReadonlyArray<ReleaseNumber>;
  /** The release the mark names until What's new is opened; null for no mark. */
  readonly mark: ReleaseNumber | null;
  /**
   * The releases the page opens on, newest first: those it had not shown
   * when it was last opened, every one skipped, or the newest alone when all
   * were shown. The others are there below them, closed.
   */
  readonly fresh: ReadonlyArray<ReleaseNumber>;
  /** The page opens by itself once after an update: the person's choice, on by default. */
  readonly openAfterUpdate: boolean;
  /**
   * Something is new and the person wants the page to open by itself: it
   * should, once nothing is in front. Never while updates come by
   * themselves: the mark's quiet line says so instead.
   */
  readonly opensItself: boolean;
  /** The notes of `versions`' releases, in their order. */
  readonly notes: WhatsNewNotes;
}

type Numbers = readonly [number, number, number];

/** `x.y.z` of a version, whatever its pre-release: a candidate or a nightly leads to it. */
const numbersOf = (version: string): Numbers | null => {
  const found = /^(\d+)\.(\d+)\.(\d+)(?:[-+]|$)/.exec(version);
  return found === null ? null : [Number(found[1]), Number(found[2]), Number(found[3])];
};

/** Negative, zero or positive as `a` is older than, the same as or newer than `b`. */
const compare = (a: Numbers, b: Numbers): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** Where the notes are: not asked for, loading, loaded, or failed to load. */
type Loaded =
  | { readonly _tag: "idle" | "loading" | "failed" }
  | { readonly _tag: "loaded"; readonly catalog: ReadonlyArray<ReleaseNotes> };

/** The releases with notes no newer than `server`, newest first. */
const shownUpTo = (
  versions: ReadonlyArray<ReleaseNumber>,
  server: string | null,
): ReadonlyArray<ReleaseNumber> => {
  const ceiling = server === null ? null : numbersOf(server);
  if (ceiling === null) return [];
  return versions
    .flatMap((version) => {
      const numbers = numbersOf(version);
      return numbers !== null && compare(numbers, ceiling) <= 0 ? [{ version, numbers }] : [];
    })
    .sort((a, b) => compare(b.numbers, a.numbers))
    .map(({ version }) => version);
};

/** The releases of `shown` newer than `opened`, newest first. */
const newerThan = (
  shown: ReadonlyArray<ReleaseNumber>,
  opened: ReleaseNumber | null,
): ReadonlyArray<ReleaseNumber> => {
  const numbers = opened === null ? null : numbersOf(opened);
  return shown.filter((version) => {
    const own = numbersOf(version);
    return numbers === null || (own !== null && compare(own, numbers) > 0);
  });
};

const notesOf = (versions: ReadonlyArray<ReleaseNumber>, loaded: Loaded): WhatsNewNotes => {
  switch (loaded._tag) {
    case "idle":
    case "loading":
      return { _tag: "waiting" };
    case "failed":
      return { _tag: "unread" };
    case "loaded":
      return {
        _tag: "read",
        releases: versions.flatMap(
          (version) => loaded.catalog.find((release) => release.version === version) ?? [],
        ),
      };
  }
};

/** A release as the mark names it: `0.14` for `0.14.0`, `0.14.1` as it is. */
export const releaseName = (version: ReleaseNumber): string => version.replace(/\.0$/, "");

/** The version the server runs, as this client last read it; null before it read one. */
const runningVersion = (view: ServerUpdateView): string | null => {
  switch (view._tag) {
    case "unread":
      return null;
    case "unreachable":
      return view.last?.current.version ?? null;
    case "status":
      return view.status.current.version;
    case "restarting":
    case "lost":
      return view.last.current.version;
  }
};

export interface WhatsNew {
  readonly view: Readable<WhatsNewView>;
  /**
   * The page opened, by itself or from its place: it opens on what it had not
   * shown, the mark goes until a newer release with notes reaches the person,
   * and the notes load if they have not.
   */
  readonly open: () => void;
  /** Whether the page opens by itself after an update, on this device. */
  readonly setOpenAfterUpdate: (on: boolean) => void;
}

export interface WhatsNewDeps {
  /** The server's updates as this client reads them, which say the version it runs. */
  readonly server: Readable<ServerUpdateView>;
  readonly store: WhatsNewStore;
  /** Every release with notes, as this app ships them. */
  readonly versions: ReadonlyArray<ReleaseNumber>;
  /** Their notes, loaded once a mark is up or What's new is opened. */
  readonly load: () => Promise<ReadonlyArray<ReleaseNotes>>;
  /**
   * Whether updates come by themselves here (decision 0158): the server's
   * automatic updates, or, for the desktop app's own server, the app's.
   */
  readonly quiet: Readable<boolean>;
}

export const makeWhatsNew = (deps: WhatsNewDeps): WhatsNew => {
  const kept = deps.store.read();
  // A device that kept nothing is new to J3 Bots, or to this server: there is
  // nothing it has missed, so it takes what the server runs as seen.
  let welcomed = kept !== null;
  let seen: WhatsNewSeen = kept ?? { server: null, opened: null, openAfterUpdate: true };
  let loaded: Loaded = { _tag: "idle" };
  let fresh: ReadonlyArray<ReleaseNumber> = [];
  const viewOf = (): WhatsNewView => {
    const versions = shownUpTo(deps.versions, seen.server);
    const unseen = newerThan(versions, seen.opened);
    const mark = unseen[0] ?? null;
    return {
      versions,
      mark,
      fresh: fresh.length > 0 ? fresh : versions.slice(0, 1),
      openAfterUpdate: seen.openAfterUpdate,
      opensItself: mark !== null && seen.openAfterUpdate && !deps.quiet.get(),
      notes: notesOf(versions, loaded),
    };
  };
  const view = new Cell(viewOf());
  const show = (): void => view.set(viewOf());
  const load = (): void => {
    if (loaded._tag === "loading" || loaded._tag === "loaded") return;
    loaded = { _tag: "loading" };
    show();
    deps.load().then(
      (catalog) => {
        loaded = { _tag: "loaded", catalog };
        show();
      },
      () => {
        loaded = { _tag: "failed" };
        show();
      },
    );
  };
  // Another window, or another app on the same storage, may have written
  // since this one read it: what it wrote stands, but for what this changes.
  const keep = (change: Partial<WhatsNewSeen>): void => {
    seen = { ...(deps.store.read() ?? seen), ...change };
    deps.store.write(seen);
    show();
  };
  const follow = (): void => {
    const server = runningVersion(deps.server.get());
    if (server !== null && !welcomed) {
      welcomed = true;
      keep({ server, opened: shownUpTo(deps.versions, server)[0] ?? null });
    } else if (server !== null && server !== seen.server) keep({ server });
    if (view.get().mark !== null) load();
  };
  deps.server.subscribe(follow);
  deps.quiet.subscribe(show);
  follow();
  return {
    view,
    open: () => {
      const { versions, mark } = view.get();
      if (versions.length > 0) load();
      // Opened again with nothing new, it opens on what it opened on before;
      // a release that came since joins those.
      if (mark === null) return;
      const newer = newerThan(versions, seen.opened);
      fresh = [...newer, ...fresh.filter((version) => !newer.includes(version))];
      keep({ opened: mark });
    },
    setOpenAfterUpdate: (on) => keep({ openAfterUpdate: on }),
  };
};
