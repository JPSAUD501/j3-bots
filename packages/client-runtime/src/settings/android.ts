// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingDefinition, SettingsContext } from "./define.ts";
import type { SettingsPlace } from "./places.ts";
import { sharedSettings } from "./shared.ts";

export interface AndroidSettingsContext extends SettingsContext {
  /** The connection this app can keep open while it is closed, and whether it does; null in a build without it. */
  readonly phoneLink: { readonly on: boolean } | null;
  /** This phone writes down what is said to it by itself. */
  readonly phoneDictates: boolean;
  /** This build installs its own updates, which one from Google Play leaves to it. */
  readonly appAutomaticUpdates: boolean;
  /** The server said which channel it and its apps follow. */
  readonly updateChannel: boolean;
}

const always = () => true;
const about = { page: "about", sub: null } satisfies SettingsPlace;
const devices = { page: "devices", sub: null } satisfies SettingsPlace;
const phone = { page: "phone", sub: null } satisfies SettingsPlace;

/** Every setting of the phone app. */
export const androidSettings = {
  ...sharedSettings,
  /** All there is of dictation facing a server that has no service for it. */
  phoneDictation: {
    place: { page: "voice", sub: null },
    label: "voice.place.device",
    hint: "voice.place.device.description",
    offered: ({ voice, phoneDictates }) => !voice && phoneDictates,
  },
  stayConnected: {
    place: phone,
    label: "phone.link.switch",
    hint: "phone.link.switch.hint",
    offered: ({ phoneLink }) => phoneLink !== null,
  },
  phoneAbilities: {
    place: phone,
    label: "phone.abilities.title",
    hint: "phone.abilities.hint",
    offered: ({ phoneLink }) => phoneLink?.on === true,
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
