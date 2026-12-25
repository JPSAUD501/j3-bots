// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import type { AndroidSettingId } from "@j3-bots/client-runtime/settings/android";
import { useNavigation } from "@react-navigation/native";
import type { Navigation, SettingsPagePlace } from "../navigation.tsx";

/**
 * Opens a place of Settings over the screen shown now, at `setting` when the
 * search found it. The connectors and the secrets have screens of their own,
 * which a connector, a bot and a card open too, and so do the licenses, a long
 * list.
 */
export function useOpenPlace(): (place: SettingsPlace, setting?: AndroidSettingId) => void {
  const navigation = useNavigation<Navigation>();
  return (place, setting) => {
    const open = (page: SettingsPagePlace) =>
      navigation.push("settingsPage", setting === undefined ? page : { ...page, setting });
    switch (place.page) {
      case "connectors":
      case "secrets":
        return navigation.push(place.page, { setting });
      case "about":
        return place.sub?._tag === "licenses"
          ? navigation.push("licenses")
          : open({ page: "about", sub: place.sub });
      default:
        return open(place);
    }
  };
}
