// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the decisions are written as the app quits, after which no fiber runs.
import * as NodeFS from "node:fs";
import type { SiteDecision, SitePermission } from "@j3-bots/desktop-bridge";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { app } from "electron";
import {
  type AppsKept,
  appsOf,
  type Decisions,
  decisionsOf,
  keepsApp,
  MAX_APPS_PER_SITE,
  SiteDecisionsFile,
  withDecision,
} from "./permissions.ts";

// What the person decided for each site, and which links of other apps it
// opens without asking (decision 0162): for the shared tabs, kept between
// launches in one file; for a private partition, in memory, gone with it.

const decodeFile = Schema.decodeUnknownOption(Schema.fromJsonString(SiteDecisionsFile));
const encodeFile = Schema.encodeSync(Schema.fromJsonString(SiteDecisionsFile));

/** How long decisions gather before they are written. */
const WRITE_DELAY = Duration.seconds(1);

/** One set of decisions: the shared tabs', or a private partition's. */
export interface SiteBook {
  readonly decisions: () => Decisions;
  readonly decide: (origin: string, permission: SitePermission, decision: SiteDecision) => void;
  /** The schemes each site opens in their app without asking. */
  readonly apps: () => AppsKept;
  /** `origin` opens links of `scheme` without asking from now on: not past `MAX_APPS_PER_SITE`. */
  readonly keepApp: (origin: string, scheme: string) => void;
  /** `origin` asks again before it opens links of `scheme`. */
  readonly dropApp: (origin: string, scheme: string) => void;
  /** Forgets all of `origin`'s: its decisions and its links. */
  readonly forget: (origin: string) => void;
}

/** Decisions kept in memory only, as a private partition keeps them. */
export const makeMemoryBook = (): SiteBook => {
  let decisions: Decisions = new Map();
  let apps: AppsKept = new Map();
  const withApps = (origin: string, schemes: ReadonlyArray<string>) => {
    const next = new Map(apps);
    if (schemes.length === 0) next.delete(origin);
    else next.set(origin, schemes);
    apps = next;
  };
  return {
    decisions: () => decisions,
    decide: (origin, permission, decision) => {
      decisions = withDecision(decisions, origin, permission, decision);
    },
    apps: () => apps,
    keepApp: (origin, scheme) => {
      const kept = apps.get(origin) ?? [];
      if (!keepsApp(scheme) || kept.includes(scheme) || kept.length >= MAX_APPS_PER_SITE) return;
      withApps(origin, [...kept, scheme]);
    },
    dropApp: (origin, scheme) =>
      withApps(
        origin,
        (apps.get(origin) ?? []).filter((kept) => kept !== scheme),
      ),
    forget: (origin) => {
      const next = new Map(decisions);
      next.delete(origin);
      decisions = next;
      withApps(origin, []);
    },
  };
};

/** The shared tabs' decisions, kept in `file` for as long as the scope lives, written once more as it ends. */
export const makeSiteBook = (
  file: string,
): Effect.Effect<SiteBook, never, Scope.Scope | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const book = makeMemoryBook();
    const kept = yield* fs.readFileString(file).pipe(
      Effect.map(decodeFile),
      Effect.orElseSucceed(() => Option.none<SiteDecisionsFile>()),
    );
    if (Option.isSome(kept)) {
      for (const [origin, rules] of decisionsOf(kept.value))
        for (const { permission, decision } of rules) book.decide(origin, permission, decision);
      for (const [origin, schemes] of appsOf(kept.value))
        for (const scheme of schemes) book.keepApp(origin, scheme);
    }
    const text = () => {
      const decisions = book.decisions();
      const apps = book.apps();
      return encodeFile({
        sites: [...new Set([...decisions.keys(), ...apps.keys()])].map((origin) => ({
          origin,
          rules: decisions.get(origin) ?? [],
          apps: apps.get(origin) ?? [],
        })),
      });
    };
    let writing = false;
    const save = Effect.gen(function* () {
      writing = false;
      const next = `${file}.next`;
      yield* fs.writeFileString(next, text());
      yield* fs.rename(next, file);
    }).pipe(
      Effect.catch((error) => Effect.logWarning("Keeping the sites' decisions failed", error)),
    );
    const write = Effect.andThen(Effect.sleep(WRITE_DELAY), save);
    // A decision still waiting to be written as the app quits is written then: Electron
    // ends the process on quit without closing this scope, so not in a fiber.
    const saveNow = () => {
      if (!writing) return;
      writing = false;
      try {
        NodeFS.writeFileSync(`${file}.next`, text());
        NodeFS.renameSync(`${file}.next`, file);
      } catch {
        // The decisions since the last write are lost; the file before them stays whole.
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
    const changed = () => {
      if (writing) return;
      writing = true;
      runFork(write);
    };
    return {
      decisions: book.decisions,
      decide: (origin, permission, decision) => {
        book.decide(origin, permission, decision);
        changed();
      },
      apps: book.apps,
      keepApp: (origin, scheme) => {
        book.keepApp(origin, scheme);
        changed();
      },
      dropApp: (origin, scheme) => {
        book.dropApp(origin, scheme);
        changed();
      },
      forget: (origin) => {
        book.forget(origin);
        changed();
      },
    };
  });
