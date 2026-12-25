// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingDefinition, SettingsContext } from "./define.ts";
import type { SettingsPlace } from "./places.ts";
import { sharedSettings } from "./shared.ts";

export interface AndroidSettingsContext extends SettingsContext {
  /** This app can keep a connection open while it is closed. */
  readonly phoneLink: boolean;
  /** This build installs its own updates, which one from Google Play leaves to it. */
  readonly appAutomaticUpdates: boolean;
  /** The server said which channel it and its apps follow. */
  readonly updateChannel: boolean;
}

const always = () => true;
const linked = (context: AndroidSettingsContext) => context.phoneLink;
const about = { page: "about", sub: null } satisfies SettingsPlace;
const phone = { page: "phone", sub: null } satisfies SettingsPlace;

/** Every setting of the phone app. */
export const androidSettings = {
  ...sharedSettings,
  stayConnected: {
    place: phone,
    label: "phone.link.switch",
    hint: "phone.link.switch.hint",
    offered: linked,
  },
  phoneAbilities: {
    place: phone,
    label: "phone.abilities.title",
    hint: "phone.abilities.hint",
    offered: linked,
  },
  signOut: {
    place: { page: "devices", sub: null },
    label: "settings.signOut",
    hint: "settings.signOut.hint",
    offered: always,
  },
  changeServer: {
    place: { page: "where", sub: null },
    label: "server.change",
    offered: always,
  },
  appVersion: { place: about, label: "about.thisApp", offered: always },
  appAutomaticUpdates: {
    place: about,
    label: "phoneUpdate.automatic",
    hint: "phoneUpdate.automatic.hint",
    offered: (context) => context.appAutomaticUpdates,
  },
  updateChannel: {
    place: about,
    label: "updateChannel.shared",
    offered: (context) => context.updateChannel,
  },
} as const satisfies Record<string, SettingDefinition<AndroidSettingsContext>>;
