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
const devices = { page: "devices", sub: null } satisfies SettingsPlace;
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
  // On a phone where the bots live is an address: it is with the devices they answer.
  changeServer: { place: devices, label: "server.change", offered: always },
  signOut: {
    place: devices,
    label: "settings.signOut",
    hint: "settings.signOut.hint",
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
    place: { page: "about", sub: { _tag: "channel" } },
    label: "updateChannel.shared",
    offered: (context) => context.updateChannel,
  },
} as const satisfies Record<string, SettingDefinition<AndroidSettingsContext>>;

export type AndroidSettingId = keyof typeof androidSettings;
