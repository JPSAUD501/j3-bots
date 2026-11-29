// SPDX-License-Identifier: AGPL-3.0-or-later
import type { FolderEntry } from "@j3-bots/contracts";

// What arrived in a folder between two looks (decision 0130): the rules for
// a finished file, a rename and a file still being written, all here, so the
// desktop app and the server's own lister only list.

/** How long a new file's size and time must hold before it has arrived. */
export const HOLD_STILL_MS = 2_000;

/** What a browser or a download tool writes a file under until it is complete. */
const PARTIAL_ENDINGS = [
  ".crdownload",
  ".part",
  ".partial",
  ".download",
  ".opdownload",
  ".tmp",
  ".!qb",
];

/** What systems leave in folders, which is never a file the person put there. */
const SYSTEM_NAMES = new Set(["thumbs.db", "desktop.ini"]);

/**
 * Whether a name is no finished file of the person's: one a download is
 * written under, an office suite's lock file, a hidden name, or what a
 * system leaves in a folder. Such a file never arrives.
 */
export const isPassedOver = (name: string): boolean => {
  const lower = name.toLowerCase();
  return (
    lower.startsWith(".") ||
    lower.startsWith("~$") ||
    SYSTEM_NAMES.has(lower) ||
    PARTIAL_ENDINGS.some((ending) => lower.endsWith(ending))
  );
};

const patternOf = (pattern: string): RegExp =>
  new RegExp(
    `^${[...pattern]
      .map((character) =>
        character === "*"
          ? ".*"
          : character === "?"
            ? "."
            : character.replace(/[.+^${}()|[\]\\]/g, "\\$&"),
      )
      .join("")}$`,
    "isu",
  );

/** Whether `name` is one a routine with `patterns` wants: any name, without them. */
export const wanted = (name: string, patterns: ReadonlyArray<string>): boolean =>
  patterns.length === 0 || patterns.some((pattern) => patternOf(pattern).test(name));

/** A new file that has not held still yet: as it was, and when it was seen so. */
interface Settling extends FolderEntry {
  readonly seenAt: number;
}

/** Where a watch stands between looks. */
export interface Watched {
  /** The files the watch knows: none arrives again. Null before its first look. */
  readonly known: ReadonlyArray<FolderEntry> | null;
  /** New files the routine wants that have not held still yet. */
  readonly settling: ReadonlyArray<Settling>;
}

/** What a look found: where the watch stands now, and the files that arrived. */
export interface Looked extends Watched {
  readonly known: ReadonlyArray<FolderEntry>;
  readonly arrived: ReadonlyArray<FolderEntry>;
}

/**
 * The listing the watch saw at its last look, which a host that answers
 * `unchanged` still holds: what it knew, and what was settling.
 */
export const lastListing = (watched: Watched): ReadonlyArray<FolderEntry> => [
  ...(watched.known ?? []),
  ...watched.settling.map(({ seenAt: _, ...entry }) => entry),
];

const holdsStill = (was: Settling, now: FolderEntry): boolean =>
  was.size === now.size && was.modifiedMs === now.modifiedMs && was.identity === now.identity;

/**
 * Compares the folder's `entries` now with where the watch stood. A name the
 * watch knows never arrives, even once its file changes in place. A new name
 * arrives once it has held still for `HOLD_STILL_MS`, unless it is passed
 * over, not wanted, or a finished file renamed: one with the identity and
 * size of a name gone since. A file a partial name became, as a download
 * finishing, does arrive. The first look only sets what the watch knows.
 */
export const look = (
  watched: Watched,
  entries: ReadonlyArray<FolderEntry>,
  patterns: ReadonlyArray<string>,
  now: number,
): Looked => {
  if (watched.known === null) return { known: entries, settling: [], arrived: [] };
  const knownByName = new Map(watched.known.map((entry) => [entry.name, entry]));
  const listed = new Set(entries.map((entry) => entry.name));
  const gone = watched.known.filter((entry) => !listed.has(entry.name));
  const settlingByName = new Map(watched.settling.map((entry) => [entry.name, entry]));
  const known: Array<FolderEntry> = [];
  const settling: Array<Settling> = [];
  const arrived: Array<FolderEntry> = [];
  for (const entry of entries) {
    if (knownByName.has(entry.name) || isPassedOver(entry.name) || !wanted(entry.name, patterns)) {
      known.push(entry);
      continue;
    }
    const renamedFrom = gone.find(
      (was) => was.identity === entry.identity && was.size === entry.size,
    );
    if (renamedFrom !== undefined && !isPassedOver(renamedFrom.name)) {
      known.push(entry);
      continue;
    }
    const was = settlingByName.get(entry.name);
    if (was !== undefined && holdsStill(was, entry)) {
      if (now - was.seenAt >= HOLD_STILL_MS) {
        known.push(entry);
        arrived.push(entry);
      } else {
        settling.push(was);
      }
      continue;
    }
    settling.push({ ...entry, seenAt: now });
  }
  return { known, settling, arrived };
};
