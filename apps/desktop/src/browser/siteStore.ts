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
import { type Decisions, decisionsOf, SiteDecisionsFile, withDecision } from "./permissions.ts";

// What the person decided for each site: for the shared tabs, kept between
// launches in one file; for a private partition, in memory, gone with it.

const decodeFile = Schema.decodeUnknownOption(Schema.fromJsonString(SiteDecisionsFile));
const encodeFile = Schema.encodeSync(Schema.fromJsonString(SiteDecisionsFile));

/** How long decisions gather before they are written. */
const WRITE_DELAY = Duration.seconds(1);

/** One set of decisions: the shared tabs', or a private partition's. */
export interface SiteBook {
  readonly decisions: () => Decisions;
  readonly decide: (origin: string, permission: SitePermission, decision: SiteDecision) => void;
  readonly forget: (origin: string) => void;
}

/** Decisions kept in memory only, as a private partition keeps them. */
export const makeMemoryBook = (): SiteBook => {
  let decisions: Decisions = new Map();
  return {
    decisions: () => decisions,
    decide: (origin, permission, decision) => {
      decisions = withDecision(decisions, origin, permission, decision);
    },
    forget: (origin) => {
      const next = new Map(decisions);
      next.delete(origin);
      decisions = next;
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
      Effect.map((text) => Option.map(decodeFile(text), decisionsOf)),
      Effect.orElseSucceed(() => Option.none<Decisions>()),
    );
    if (Option.isSome(kept)) {
      for (const [origin, rules] of kept.value)
        for (const { permission, decision } of rules) book.decide(origin, permission, decision);
    }
    const text = () =>
      encodeFile({
        sites: [...book.decisions()].map(([origin, rules]) => ({ origin, rules })),
      });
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
      forget: (origin) => {
        book.forget(origin);
        changed();
      },
    };
  });
