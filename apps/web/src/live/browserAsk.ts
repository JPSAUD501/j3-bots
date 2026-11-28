// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserAsk } from "@j3-bots/desktop-bridge";

// What the person asks a bot about from a page of the desktop app's browser,
// as the bot's composer takes it: the link, the passage quoted with where it
// is from, or the image, whose file the draft attaches when the page gave it.

/** The text the composer adds for `asked`. */
export const askedText = ({ about, page }: BrowserAsk): string => {
  switch (about._tag) {
    case "link":
      return about.url;
    case "selection": {
      const quoted = about.text
        .trim()
        .split(/\r?\n/)
        .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
        .join("\n");
      return `${quoted}\n\n${page.url}`;
    }
    // The file shows the image; the page says where it is from. Without the file, its address,
    // unless it had none worth giving (a picture inside the page).
    case "image":
      return about.file === null && about.url !== "" ? about.url : page.url;
  }
};

/** `draft` with `added` after it, a blank line between them. */
export const appended = (draft: string, added: string): string => {
  if (draft.trim() === "") return added;
  return `${draft}${draft.endsWith("\n\n") ? "" : draft.endsWith("\n") ? "\n" : "\n\n"}${added}`;
};
