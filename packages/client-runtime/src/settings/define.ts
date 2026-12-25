// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineStatus, Settings } from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import { type SettingsPage, type SettingsPlace, settingsGroups } from "./places.ts";

/**
 * One setting: where it is, its words, and whether this client offers it now.
 * Its row, the list of pages and the search all read it, so a setting has one
 * name and is found exactly where it shows. A list of things, as the paired
 * devices, is one setting; what belongs to one thing in it, as the switch of
 * one AI account, has no definition of its own.
 */
export interface SettingDefinition<Context> {
  /** Where its row is, which may depend on where the client runs. */
  readonly place: SettingsPlace | ((context: Context) => SettingsPlace);
  readonly label: KeyWith;
  /** What it does, in a line; left out where the label says it, or where it depends on the choice. */
  readonly hint?: KeyWith;
  readonly offered: (context: Context) => boolean;
}

/** What decides whether a setting is offered, on any client. */
export interface SettingsContext {
  /** The server's settings; null until they are read. */
  readonly settings: Settings | null;
  /** What the server last said of its engine; null until it did. */
  readonly engine: EngineStatus | null;
  /** The server has Telegram. */
  readonly telegram: boolean;
  /** The server dictates through a service, whose settings it keeps. */
  readonly voice: boolean;
  /** The server lists the sites that keep data; one older than the list does not. */
  readonly siteList: boolean;
  /** The server lets this client follow its updates, and update it by itself, as its machine allows. */
  readonly serverUpdate: { readonly able: boolean } | null;
  /** The server makes a file of diagnostics. */
  readonly diagnostics: boolean;
  /** What's new has a version to tell about. */
  readonly whatsNew: boolean;
}

/** The settings a client offers now, in the order they are defined, each with its place. */
export type OfferedSettings<Id extends string> = ReadonlyMap<Id, SettingsPlace>;

/** The settings of `definitions` this client offers now. */
export const offeredSettings = <Id extends string, Context>(
  definitions: Readonly<Record<Id, SettingDefinition<Context>>>,
  context: Context,
): OfferedSettings<Id> => {
  const offered = new Map<Id, SettingsPlace>();
  for (const id in definitions) {
    const { place, offered: isOffered } = definitions[id];
    if (isOffered(context)) offered.set(id, typeof place === "function" ? place(context) : place);
  }
  return offered;
};

/** Settings' groups with only the pages something is offered on, and no empty group. */
export const offeredPages = (
  offered: OfferedSettings<string>,
): ReadonlyArray<ReadonlyArray<SettingsPage>> => {
  const pages = new Set<SettingsPage>();
  for (const { page } of offered.values()) pages.add(page);
  return settingsGroups
    .map((group) => group.filter((page) => pages.has(page)))
    .filter((group) => group.length > 0);
};
