// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserExtensionId } from "@j3-bots/contracts";
import type { ExtensionError } from "@j3-bots/desktop-bridge/extensions";

// The errors each extension reports, kept while the app runs, as Chrome's
// error console keeps them (Read in Chromium's `extensions/browser/
// error_map.cc`): the latest 100 of each extension, the same error again
// counted on the one before, which takes the latest place and keeps its id.
// Nothing is written to disk: an error says what happened in this run.

/** The most errors kept of one extension, as Chrome keeps. */
export const ERRORS_KEPT = 100;
const MESSAGE_MAX = 2_000;
const URL_MAX = 2_048;

/** An error as it is heard, before it is kept. */
export type HeardError = Omit<ExtensionError, "id" | "count">;

export interface ExtensionErrorBook {
  /** Keeps `error` for `extension`. */
  readonly add: (extension: BrowserExtensionId, error: HeardError) => void;
  /** `extension`'s errors, the latest first. */
  readonly of: (extension: BrowserExtensionId) => ReadonlyArray<ExtensionError>;
  readonly count: (extension: BrowserExtensionId) => number;
  /** Forgets one of `extension`'s errors, by its id, or all of them. */
  readonly clear: (extension: BrowserExtensionId, error: number | null) => void;
  /** Forgets `extension`'s errors from loading: it loaded since. */
  readonly loaded: (extension: BrowserExtensionId) => void;
}

const same = (a: HeardError, b: HeardError) =>
  a.from === b.from &&
  a.message === b.message &&
  a.page === b.page &&
  a.source?.url === b.source?.url &&
  a.source?.line === b.source?.line;

export const makeExtensionErrorBook = (): ExtensionErrorBook => {
  /** Each extension's errors, the oldest first. */
  const kept = new Map<BrowserExtensionId, Array<ExtensionError>>();
  let made = 0;
  return {
    add: (extension, heard) => {
      const error: HeardError = {
        from: heard.from,
        message: heard.message.slice(0, MESSAGE_MAX),
        source:
          heard.source === null
            ? null
            : { url: heard.source.url.slice(0, URL_MAX), line: heard.source.line },
        page: heard.page === null ? null : heard.page.slice(0, URL_MAX),
      };
      const list = kept.get(extension) ?? [];
      const before = list.findIndex((each) => same(each, error));
      const earlier = before === -1 ? undefined : list.splice(before, 1)[0];
      if (earlier === undefined && list.length >= ERRORS_KEPT) list.shift();
      list.push({
        ...error,
        id: earlier?.id ?? (made += 1),
        count: (earlier?.count ?? 0) + 1,
      });
      kept.set(extension, list);
    },
    of: (extension) => (kept.get(extension) ?? []).toReversed(),
    count: (extension) => kept.get(extension)?.length ?? 0,
    clear: (extension, error) => {
      if (error === null) {
        kept.delete(extension);
        return;
      }
      const list = kept.get(extension);
      if (list === undefined) return;
      const left = list.filter((each) => each.id !== error);
      if (left.length === 0) kept.delete(extension);
      else kept.set(extension, left);
    },
    loaded: (extension) => {
      const list = kept.get(extension);
      if (list === undefined) return;
      const left = list.filter((each) => each.from !== "load");
      if (left.length === 0) kept.delete(extension);
      else kept.set(extension, left);
    },
  };
};

/** The extension a `chrome-extension:` address is of, or `null` for any other address. */
export const extensionHostOf = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && parsed.protocol === "chrome-extension:" && parsed.host !== ""
    ? parsed.host
    : null;
};
