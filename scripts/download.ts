// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalFetch:off globalConsole:off globalTimers:off -- a build step run with node, outside the app.

// Downloads for the build: a pinned archive from a release or nodejs.org,
// asked again when the answer looks passing. Under many jobs at once
// GitHub's release downloads have answered 618, and 5xx, for a file that
// came whole moments later; a missing file (404) or a refusal is no less
// missing the next time, so it fails at once.

/** What one attempt at a download came to, when it was not the file. */
export type Miss =
  /** The server answered with a status that is not a success. */
  | { readonly _tag: "answered"; readonly status: number }
  /** No answer, or one cut off: the connection failed or the attempt timed out. */
  | { readonly _tag: "unreachable" };

/** Attempts in all, the first included. */
export const DOWNLOAD_ATTEMPTS = 5;

/** The wait after the first miss; each next one doubles it. */
const FIRST_WAIT_MS = 1_000;

/** How long one attempt may take, its body included, before it counts as unreachable. */
const ATTEMPT_TIMEOUT_MS = 120_000;

/**
 * Whether a status may come out otherwise if asked again: a timeout (408), a
 * rate limit (429), a server's error, or a status past the standard ones,
 * as GitHub's 618.
 */
const passing = (status: number): boolean => status === 408 || status === 429 || status >= 500;

/**
 * How long to wait before asking again after attempt `attempt` (counting
 * from 1) came to `miss`, or null to give up: at once for an answer that
 * would not change, and after the last attempt.
 */
export const retryDelay = (miss: Miss, attempt: number): number | null => {
  if (attempt >= DOWNLOAD_ATTEMPTS) return null;
  if (miss._tag === "answered" && !passing(miss.status)) return null;
  return FIRST_WAIT_MS * 2 ** (attempt - 1);
};

const said = (miss: Miss): string =>
  miss._tag === "answered" ? `answered ${miss.status}` : "could not be reached";

/**
 * The bytes at `url`, asked again as `retryDelay` says. What they must be,
 * as a pinned size and hash, is the caller's to check.
 */
export const download = async (url: string): Promise<Uint8Array> => {
  for (let attempt = 1; ; attempt++) {
    let miss: Miss;
    let cause: unknown;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS) });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      miss = { _tag: "answered", status: response.status };
    } catch (error) {
      miss = { _tag: "unreachable" };
      cause = error;
    }
    const wait = retryDelay(miss, attempt);
    if (wait === null) {
      const tries = attempt === 1 ? "" : ` (${attempt} attempts)`;
      throw new Error(`${url} ${said(miss)}${tries}.`, { cause });
    }
    console.log(`${url} ${said(miss)}; asking again in ${wait / 1_000} s.`);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
};
