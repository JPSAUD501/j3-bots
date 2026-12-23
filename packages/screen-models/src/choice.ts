// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which of the models an account offers run a bot on the screen: the ones
 * that find a point on a picture and answer soon enough to be watched, of
 * those the engine lists for it. A model no account lists is never tried.
 */

/** A Claude model's family and version, from its id: `claude-sonnet-5-6`, with or without a date after it. */
const CLAUDE = /^claude-(sonnet|opus)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?$/;

/**
 * The newest Sonnet offered, else the newest Opus, which finds a point as
 * well and takes longer; null when neither is. Never a Haiku, which misses.
 */
export const claudeModel = (offered: ReadonlyArray<string>): string | null => {
  const newest = (family: string) =>
    offered
      .flatMap((id) => {
        const [, its, major, minor] = CLAUDE.exec(id) ?? [];
        return its === family ? [{ id, version: Number(major) * 100 + Number(minor ?? 0) }] : [];
      })
      .reduce<{ readonly id: string; readonly version: number } | null>(
        (best, model) => (best === null || model.version > best.version ? model : best),
        null,
      );
  return (newest("sonnet") ?? newest("opus"))?.id ?? null;
};

/** Takes the person's own voice, and sees. */
const HEARING = "gpt-6.3-astra";
/** Sees, and answers in about half the time of the one that hears. */
const QUICK = "gpt-6.1-terra";

/** The Codex models of one conversation: which answers a turn with speech, if any does, and every other. */
export interface CodexModels {
  readonly hearing: string | null;
  readonly seeing: string;
}

/** The models a Codex account runs a bot on the screen with, or null when it offers neither. */
export const codexModels = (offered: ReadonlyArray<string>): CodexModels | null => {
  const hearing = offered.includes(HEARING) ? HEARING : null;
  const seeing = offered.includes(QUICK) ? QUICK : hearing;
  return seeing === null ? null : { hearing, seeing };
};
