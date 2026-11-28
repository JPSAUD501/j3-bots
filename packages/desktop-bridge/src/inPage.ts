// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, BrowserTabRef, Language, MAX_ATTACHMENT_SIZE, Profile } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { BrowserPlace } from "./browser.ts";

// What happens inside a page of the desktop app's browser that reaches the
// rest of the app: a link, an image or a selection the person asks a bot
// about from the page's menu, and the languages its spelling is checked in.

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
/** The longest address an ask carries. */
export const MAX_ASKED_ADDRESS = 8192;
const Address = Text(MAX_ASKED_ADDRESS);

/** The most a selection the person asks a bot about carries. */
export const MAX_ASKED_SELECTION = 20_000;

/** A bot the page's menu offers to ask, by its name. */
export const BrowserAskable = Schema.Struct({ id: BotId, name: Profile.fields.name });
export type BrowserAskable = typeof BrowserAskable.Type;

/**
 * The bot whose conversation the main window's page last showed, while it
 * still has it, from that page: the one the menu offers to ask on a tab no
 * bot is on. `null` before any, or once it is gone.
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
 * What the person asks a bot about, from the menu of a page: a link, an
 * image, with its file when the page's own session could fetch it, or the
 * text they selected.
 */
export const AskedAbout = Schema.Union([
  Schema.TaggedStruct("link", { url: Address }),
  Schema.TaggedStruct("image", { url: Address, file: Schema.NullOr(AskedImage) }),
  Schema.TaggedStruct("selection", { text: Text(MAX_ASKED_SELECTION) }),
]);
export type AskedAbout = typeof AskedAbout.Type;

/**
 * From the main process to the main window's page: open `bot`'s
 * conversation with `about` in its composer. `page` is the page it came
 * from; `tab` and its `place`, where that page is shown.
 */
export const BrowserAsk = Schema.Struct({
  bot: BotId,
  tab: BrowserTabRef,
  place: BrowserPlace,
  page: Schema.Struct({ url: Address, title: Text(1024) }),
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
