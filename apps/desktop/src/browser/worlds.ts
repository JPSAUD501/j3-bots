// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The isolated worlds the main process runs scripts in, in a tab's page, by
 * their ids: one for each feature, so none sees or changes what another
 * left in its world. The page's own world is 0 and Electron's is 999. The
 * debugger's worlds, made by name (`forms.ts`, `logins.ts`), are apart.
 */
export const ISOLATED_WORLD = {
  /** The bots' pointers (`presence.ts`). */
  pointers: 1_710,
  /** The tab's icon, drawn from the site's file (`icons.ts`). */
  icons: 1_711,
  /** Audio, video and picture in picture (`media.ts`). */
  media: 1_712,
  /** Reader mode (`reader.ts`). */
  reader: 1_713,
  /** Save page as, reading the page's type (`savePage` in `app.ts`). */
  save: 1_714,
  /** Copy link to highlight, reading the page's text and selection (`textFragment.ts`). */
  highlight: 1_715,
  /** The way a field's text runs, as its menu sets it on a Mac (`writingDirection.ts`). */
  writing: 1_716,
  /** What a page keeps for its tab to sleep (`pageSleep.ts`). */
  sleep: 1_717,
  /** The text selected in the page, which the find box starts from (`app.ts`). */
  find: 1_715,
  /** A blocked pop-up its page opens after all (`app.ts`). */
  popups: 1_718,
} as const;
