// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import type { AndroidSettingId } from "@j3-bots/client-runtime/settings/android";
import { useNavigation } from "@react-navigation/native";
import type { Navigation } from "../navigation.tsx";

/**
 * Opens a place of Settings over the screen shown now, at `setting` when the
 * search found it. The connectors and the secrets have screens of their own,
 * which a connector, a bot and a card open too.
 */
export function useOpenPlace(): (place: SettingsPlace, setting?: AndroidSettingId) => void {
  const navigation = useNavigation<Navigation>();
  return (place, setting) => {
    switch (place.page) {
      case "connectors":
      case "secrets":
        return navigation.push(place.page, { setting });
      default:
        return navigation.push(
          "settingsPage",
          setting === undefined ? place : { ...place, setting },
        );
    }
  };
}
