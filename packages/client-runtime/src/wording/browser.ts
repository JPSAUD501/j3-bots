// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId, BrowserAimVerb, BrowserTabProblem, Conflict } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import type { IntentFailure } from "../intents/Actions.ts";
import type { Frozen, TabLine } from "../presentation/browserTabs.ts";
import type { BrowserRefusal } from "../stores/browserView.ts";
import { listFormat } from "../presentation/intl.ts";

/**
 * Why no tab opened, and what the person can do about it, where there is
 * something: no browser can open one now, the server's is full, or the page
 * did not load or was refused. Null for any other reason.
 */
const openProblemText = (
  reason: Conflict["reason"] | BrowserTabProblem,
  { t }: I18n,
): string | null => {
  switch (reason) {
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
      return null;
  }
};

/** Why a new tab did not open for the person. */
export const tabOpenFailed = (failure: IntentFailure, i18n: I18n): string =>
  (failure._tag === "refused" && failure.error._tag === "Conflict"
    ? openProblemText(failure.error.reason, i18n)
    : null) ?? i18n.t("browser.grid.openFailed");

/** What stands in a parked page's place: what happened to it, and the way to open it here. */
export interface PausedWords {
  readonly title: string;
  readonly body: string;
  /** The words of the button that opens it; null from a server where only a bot does. */
  readonly action: string | null;
}

/**
 * A parked page's words. `computer` names the one it was open on, null when
 * this device does not know its name.
 */
export const pausedWords = (
  parked: Extract<Frozen, { readonly _tag: "parked" }>,
  computer: string | null,
  i18n: I18n,
): PausedWords => {
  const { t } = i18n;
  const { problem } = parked;
  if (problem === "browser-page-crashed") {
    return {
      title: t("browser.frozen.crashed.title"),
      body: t("browser.frozen.crashed.body"),
      action: t("browser.retry"),
    };
  }
  if (problem !== null) {
    return {
      title: t("browser.frozen.notOpened.title"),
      body: (problem === "unknown" ? null : openProblemText(problem, i18n)) ?? t("browser.failed"),
      action: t("browser.retry"),
    };
  }
  const title = t("browser.frozen.parked.title");
  if (!parked.asks) return { title, body: t("browser.frozen.parked.untilBot"), action: null };
  return {
    title,
    body:
      parked.device === null
        ? t("browser.frozen.parked.nowhere")
        : computer === null
          ? t("browser.frozen.parked.awayUnnamed")
          : t("browser.frozen.parked.away", { computer }),
    action: t("browser.frozen.parked.open"),
  };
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
    case "opening":
      return t("browser.connecting");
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

/**
 * What a tab's line says: who is on the tab, that they wait for the person,
 * the countdown, or what holds the tab, never what a bot is doing.
 * `nameOf` names a bot by its name, never its title.
 */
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
    case "waits-for-you":
    case "waits-until-continue":
      return {
        text:
          line.bots.length === 0
            ? ""
            : plural("browser.line.waitsForYou", line.bots.length, {
                names: botNames(line.bots, nameOf, i18n),
              }),
        action: line._tag === "waits-until-continue" ? "continue" : null,
      };
    case "back-in":
      return { text: t("browser.line.backIn", { seconds: String(line.seconds) }), action: "now" };
    case "elsewhere":
      return { text: t("browser.line.elsewhere"), action: null };
    case "signing-in":
      return { text: t("browser.line.signingIn"), action: null };
  }
};

/** What a bot's pointer says it is about to do, by its aim's verb, as the start of its label. */
export type PointerVerbs = Readonly<Record<BrowserAimVerb, string>>;

/** The verbs a bot's pointer says, in the person's language: "Check", in "Check · Direct flights only". */
export const pointerVerbs = ({ t }: I18n): PointerVerbs => ({
  click: t("browser.pointer.click"),
  check: t("browser.pointer.check"),
  uncheck: t("browser.pointer.uncheck"),
  switchOn: t("browser.pointer.switchOn"),
  switchOff: t("browser.pointer.switchOff"),
  choose: t("browser.pointer.choose"),
  type: t("browser.pointer.type"),
  hover: t("browser.pointer.hover"),
  drag: t("browser.pointer.drag"),
});
