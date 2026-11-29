// SPDX-License-Identifier: AGPL-3.0-or-later
import { AskedPage, type PageAsked } from "@j3-bots/contracts";
import type { BrowserAsk } from "@j3-bots/desktop-bridge";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// What the person asks a bot about from a page of the desktop app's browser,
// as the bot's composer takes it: a chip for the page, at the caret, which
// says which tab it is in (decision 0123), and the image's file when the page
// gave it. A server that predates pages takes the page's address in the text
// instead: the link, or the passage quoted with where it is from.

const checkPage = Schema.decodeUnknownOption(AskedPage);

const whatOf = (about: BrowserAsk["about"]): PageAsked => {
  switch (about._tag) {
    case "page":
      return about;
    case "selection": {
      const text = about.text.trim();
      return text === "" ? { _tag: "page" } : { _tag: "selection", text };
    }
    case "link": {
      const text = about.text?.trim() ?? "";
      return { _tag: "link", url: about.url, ...(text === "" ? {} : { text }) };
    }
    // A picture inside the page has no address worth giving: its file says it all.
    case "image":
      return about.url === "" ? { _tag: "image" } : { _tag: "image", url: about.url };
  }
};

/** The page `asked` is about, as a draft asks about it; none for one a message cannot carry. */
export const askedPage = ({ tab, page, about }: BrowserAsk): Option.Option<AskedPage> =>
  checkPage({
    tab,
    url: page.url,
    title: page.title.trim(),
    ...(page.icon === undefined ? {} : { icon: page.icon }),
    asked: whatOf(about),
  });

/** The text the composer adds for `asked` where the server takes no pages. */
export const askedText = ({ about, page }: BrowserAsk): string => {
  switch (about._tag) {
    case "page":
      return page.url;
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
