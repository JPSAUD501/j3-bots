// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The bar across the top of a pane (a conversation, the details, Apps, a
 * Telegram history, a page the bot shows): 56 px over a hairline, its back or
 * close button and its title on the same line the window's controls may share.
 */
export const paneBar =
  "window-row flex h-14 shrink-0 items-center gap-1 border-b border-border window-px-2 @tablet:window-px-3";

/** A pane's name in its bar, as a conversation's name stands in its own. */
export const paneTitle = "truncate text-base font-medium outline-none";

/** A quiet line under a pane's name. */
export const paneSubtitle = "truncate text-xs text-muted-foreground";
