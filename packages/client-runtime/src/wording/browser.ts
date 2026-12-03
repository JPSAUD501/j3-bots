// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import type { IntentFailure } from "../intents/Actions.ts";
import type { Frozen, TabLine } from "../presentation/browserTabs.ts";
import type { BrowserRefusal } from "../stores/browserView.ts";
import { listFormat } from "../presentation/intl.ts";

/**
 * Why a new tab did not open, and what the person can do about it, where
 * there is something: no browser can open one now, the server's is full,
 * the page did not load or was refused, or any other failure.
 */
export const tabOpenFailed = (failure: IntentFailure, { t }: I18n): string => {
  if (failure._tag !== "refused" || failure.error._tag !== "Conflict") {
    return t("browser.grid.openFailed");
  }
  switch (failure.error.reason) {
    case "browser-unavailable":
      return t("browser.grid.openUnavailable");
    case "browser-app-only":
      return t("browser.grid.openAppOnly");
    case "browser-full":
      return t("browser.grid.openFull");
    case "browser-page-timeout":
      return t("browser.grid.openTimeout");
    case "browser-page-failed":
      return t("browser.grid.openPageFailed");
    case "browser-address-refused":
      return t("browser.grid.openRefused");
    default:
      return t("browser.grid.openFailed");
  }
};

/**
 * The live view's one quiet line: the tab's own line while the page is
 * live, else why it is frozen. Input the server just refused says it was not
 * sent, and why, in the same line. `computer` names the computer the tab runs
 * on, null when this device does not know its name.
 */
export const liveLine = (
  input: {
    readonly frozen: Frozen;
    readonly line: string;
    readonly refused: BrowserRefusal["reason"] | null;
    readonly computer: string | null;
  },
  { t }: I18n,
): string => {
  const { frozen, line, refused, computer } = input;
  // No connection says it all: a refusal heard before it is stale.
  if (frozen._tag === "you-offline") return t("browser.line.noConnection");
  switch (refused) {
    case "away":
      return computer === null
        ? t("browser.line.notSent.awayUnnamed")
        : t("browser.line.notSent.away", { computer });
    case "parked":
      return t("browser.line.notSent.parked");
    case null:
      break;
  }
  switch (frozen._tag) {
    case "live":
      return line;
    case "reconnecting":
      return t("browser.reconnecting");
    case "parked":
      return t("browser.line.parked");
    case "away":
      return computer === null
        ? t("browser.line.awayUnnamed")
        : t("browser.line.away", { computer });
  }
};

/** The words of a tab's line, and the one thing it offers, if any. */
export interface TabLineWords {
  /** Empty while no bot is on the tab and nothing holds it: there is nothing to say. */
  readonly text: string;
  /** Now skips the countdown; Continue ends "Wait for me". */
  readonly action: "now" | "continue" | null;
}

/** The bots' names, as a list in the interface's language: "Ana and Lia". */
export const botNames = (
  bots: ReadonlyArray<BotId>,
  nameOf: (botId: BotId) => string,
  { locale }: I18n,
): string => listFormat(locale, { type: "conjunction" }).format(bots.map(nameOf));

/** What a tab's line says. `nameOf` names a bot by its name, never its title. */
export const tabLineWords = (
  line: TabLine,
  nameOf: (botId: BotId) => string,
  i18n: I18n,
): TabLineWords => {
  const { t, plural } = i18n;
  switch (line._tag) {
    case "empty":
      return { text: "", action: null };
    case "on-it":
      return { text: botNames(line.bots, nameOf, i18n), action: null };
    case "acting":
      return { text: t("browser.line.acting", { name: nameOf(line.acting) }), action: null };
    case "waits-for-you":
      return {
        text: plural("browser.line.waitsForYou", line.bots.length, {
          names: botNames(line.bots, nameOf, i18n),
        }),
        action: null,
      };
    case "back-in":
      return { text: t("browser.line.backIn", { seconds: String(line.seconds) }), action: "now" };
    case "waits-until-continue":
      return {
        text: plural("browser.line.waitsUntilContinue", line.bots.length, {
          names: botNames(line.bots, nameOf, i18n),
        }),
        action: "continue",
      };
    case "elsewhere":
      return { text: t("browser.line.elsewhere"), action: null };
    case "signing-in":
      return { text: t("browser.line.signingIn"), action: null };
  }
};

/**
 * A piece of the browsing bar's sentence: its words, or a bot's name, with
 * its face where the name alone is not enough. `at`: where it starts in the
 * sentence, which tells each piece from the others.
 */
export type BrowsingPart =
  | { readonly _tag: "text"; readonly text: string; readonly at: number }
  | {
      readonly _tag: "bot";
      readonly botId: BotId;
      readonly name: string;
      readonly face: boolean;
      readonly at: number;
    };

const NAMES = { key: "names" } as const;

/**
 * What the browsing bar says of the bots it names: "Wren is in the
 * browser", "Wren and Pip are in the browser", or, where there is little
 * room, "In the browser". A name another bot named shares comes with its
 * face, as that is all that tells them apart.
 */
export function browsingWords(
  bots: ReadonlyArray<BotId>,
  nameOf: (botId: BotId) => string,
  short: boolean,
  i18n: I18n,
): ReadonlyArray<BrowsingPart> {
  if (short || bots.length === 0) {
    return [{ _tag: "text", text: i18n.t("browser.bar.short"), at: 0 }];
  }
  const names = bots.map(nameOf);
  const shared = (name: string) => names.filter((each) => each === name).length > 1;
  const list = listFormat(i18n.locale, { type: "conjunction" }).formatToParts(names);
  const parts: Array<BrowsingPart> = [];
  let at = 0;
  const text = (value: string) => {
    parts.push({ _tag: "text", text: value, at });
    at += value.length;
  };
  for (const part of i18n.pluralParts("browser.bar.on", bots.length, { names: NAMES })) {
    if (typeof part === "string") {
      text(part);
      continue;
    }
    let index = 0;
    for (const item of list) {
      if (item.type === "literal") {
        text(item.value);
        continue;
      }
      const botId = bots[index];
      index++;
      if (botId === undefined) continue;
      parts.push({ _tag: "bot", botId, name: item.value, face: shared(item.value), at });
      at += item.value.length;
    }
  }
  return parts;
}

/** The browsing bar's sentence as a screen reader reads it. */
export const browsingLabel = (parts: ReadonlyArray<BrowsingPart>): string =>
  parts.map((part) => (part._tag === "text" ? part.text : part.name)).join("");
