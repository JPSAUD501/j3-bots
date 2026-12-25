// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  BrowserTabIcon,
  BrowserTabRef,
  Language,
  MAX_ATTACHMENT_SIZE,
  MAX_PAGE_ADDRESS_LENGTH,
  MAX_PAGE_SELECTION_LENGTH,
  MAX_PAGE_TITLE_LENGTH,
  Profile,
} from "@j3-bots/contracts";
import * as Schema from "effect/Schema";

// What happens inside a page of the desktop app's browser that reaches the
// rest of the app: the page, a link, an image or a selection the person asks
// a bot about from the page's menu, and the languages its spelling is checked
// in.

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
/** The longest address an ask carries: the most a message's page takes. */
export const MAX_ASKED_ADDRESS = MAX_PAGE_ADDRESS_LENGTH;
const Address = Text(MAX_ASKED_ADDRESS);

/** The most a selection the person asks a bot about carries: the most a message's page takes. */
export const MAX_ASKED_SELECTION = MAX_PAGE_SELECTION_LENGTH;

/** A bot the page's menu offers to ask, by its name. */
export const BrowserAskable = Schema.Struct({ id: BotId, name: Profile.fields.name });
export type BrowserAskable = typeof BrowserAskable.Type;

/**
 * The bot whose conversation the main window's page last showed, while it
 * still has it, from that page: the one the menu offers to ask on a tab no
 * bot is on, unless another was asked since. `null` before any, or once it is
 * gone.
 */
export const BrowserLastBot = Schema.NullOr(BrowserAskable);
export type BrowserLastBot = typeof BrowserLastBot.Type;

/** An image the person asks about, as the tab's page had it, to attach. */
export const AskedImage = Schema.Struct({
  name: Text(255),
  type: Schema.String.check(Schema.isStartingWith("image/"), Schema.isMaxLength(255)),
  bytes: Schema.Uint8Array.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_ATTACHMENT_SIZE)),
});
export type AskedImage = typeof AskedImage.Type;

/**
 * What the person asks a bot about, from the menu of a page: the page
 * itself, a link, with its words when it has any, an image, with its file
 * when the page's own session could fetch it, or the text they selected.
 */
export const AskedAbout = Schema.Union([
  Schema.TaggedStruct("page", {}),
  Schema.TaggedStruct("link", {
    url: Address,
    text: Schema.optionalKey(Text(MAX_PAGE_TITLE_LENGTH)),
  }),
  Schema.TaggedStruct("image", { url: Address, file: Schema.NullOr(AskedImage) }),
  Schema.TaggedStruct("selection", { text: Text(MAX_ASKED_SELECTION) }),
]);
export type AskedAbout = typeof AskedAbout.Type;

/**
 * From the main process to the page of quick access, as it opens over the
 * page asked about, or of the main window when quick access has nothing to
 * show: open `bot`'s conversation with `about` in its composer. `page` is the
 * page it came from, and `tab` the tab that shows it.
 */
export const BrowserAsk = Schema.Struct({
  bot: BotId,
  tab: BrowserTabRef,
  page: Schema.Struct({
    url: Address,
    title: Text(MAX_PAGE_TITLE_LENGTH),
    /** The site's icon, once the tab has one. */
    icon: Schema.optionalKey(BrowserTabIcon),
  }),
  about: AskedAbout,
});
export type BrowserAsk = typeof BrowserAsk.Type;

/**
 * The languages the browser checks spelling in. `chosen`: the ones the
 * person picked, none to check nothing; `null` until they pick, while it
 * follows the language the app shows.
 */
export const BrowserSpelling = Schema.Struct({
  chosen: Schema.NullOr(Schema.Array(Language)),
});
export type BrowserSpelling = typeof BrowserSpelling.Type;
