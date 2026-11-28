// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the zoom is written as the app quits, after which no fiber runs.
import * as NodeFS from "node:fs";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { app } from "electron";

// The zoom the person chose for each site, kept between launches in one
// file. Chromium holds a zoom for a site's every page only while the app
// runs; the app gives it back to a site's first page after a launch.

/** How many sites keep a zoom: the ones zoomed last. */
const SITES_KEPT = 500;

const Percent = Schema.Int.check(Schema.isBetween({ minimum: 25, maximum: 500 }));
const Zooms = Schema.Struct({
  /** A zoom other than 100%, by the site's host name, the one zoomed last at the end. */
  sites: Schema.Array(Schema.Tuple([Schema.String.check(Schema.isMaxLength(253)), Percent])),
});
type Zooms = typeof Zooms.Type;

const decodeZooms = Schema.decodeUnknownOption(Schema.fromJsonString(Zooms));
const encodeZooms = Schema.encodeSync(Schema.fromJsonString(Zooms));

/** How long changes gather before the zoom is written. */
const WRITE_DELAY = Duration.seconds(2);

/** The host a page's zoom holds for, as Chromium keeps it: none for a page of no site. */
const zoomHostOf = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:")
    ? parsed.hostname
    : null;
};

export interface ZoomStore {
  /** The zoom kept for `url`'s site, in percent: 100 for one that keeps none. */
  readonly of: (url: string) => number;
  /** Keeps `percent` for `url`'s site, written to the file a moment later. */
  readonly zoomed: (url: string, percent: number) => void;
}

/** The zoom kept in `file`, for as long as the scope lives, written once more as it ends. */
export const makeZoomStore = (
  file: string,
): Effect.Effect<ZoomStore, never, Scope.Scope | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const read: Zooms = yield* fs.readFileString(file).pipe(
      Effect.map((text) => Option.getOrElse(decodeZooms(text), (): Zooms => ({ sites: [] }))),
      Effect.orElseSucceed((): Zooms => ({ sites: [] })),
    );
    const sites = new Map(read.sites);
    const encoded = () => encodeZooms({ sites: [...sites] });
    let writing = false;
    const save = Effect.gen(function* () {
      writing = false;
      yield* fs.writeFileString(`${file}.next`, encoded());
      yield* fs.rename(`${file}.next`, file);
    }).pipe(Effect.catch((error) => Effect.logWarning("Keeping the sites' zoom failed", error)));
    // A change still waiting as the app quits is written then: Electron ends the process
    // on quit without closing this scope, so not in a fiber.
    const saveNow = () => {
      if (!writing) return;
      writing = false;
      try {
        NodeFS.writeFileSync(`${file}.next`, encoded());
        NodeFS.renameSync(`${file}.next`, file);
      } catch {
        // The changes since the last write are lost; the file before them stays whole.
      }
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => app.on("will-quit", saveNow)),
      () =>
        Effect.sync(() => {
          app.off("will-quit", saveNow);
          saveNow();
        }),
    );
    return {
      of: (url) => {
        const host = zoomHostOf(url);
        return (host === null ? undefined : sites.get(host)) ?? 100;
      },
      zoomed: (url, percent) => {
        const host = zoomHostOf(url);
        if (host === null || (sites.get(host) ?? 100) === percent) return;
        sites.delete(host);
        if (percent !== 100) sites.set(host, percent);
        for (const old of [...sites.keys()].slice(0, -SITES_KEPT)) sites.delete(old);
        if (writing) return;
        writing = true;
        runFork(Effect.andThen(Effect.sleep(WRITE_DELAY), save));
      },
    };
  });
