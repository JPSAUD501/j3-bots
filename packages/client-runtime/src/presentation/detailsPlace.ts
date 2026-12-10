// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";

/**
 * Where a bot's details open besides their first page (decision 0186): its
 * settings, or one of its lists in full. A web address names it, and the web
 * client's routes decode every address, so it is a module of its own: the rest
 * of the details' presentation stays out of each window's first load.
 */
export const BotDetailsPlace = Schema.Literals([
  "settings",
  "routines",
  "apps",
  "teammates",
  "files",
]);
export type BotDetailsPlace = typeof BotDetailsPlace.Type;

/** The lists of a bot's details that open in full on a page of their own. */
export type BotDetailsList = Exclude<BotDetailsPlace, "settings">;

/** A page of a bot's details: the first, its settings, or one list in full. */
export type BotDetailsPage = "main" | BotDetailsPlace;
