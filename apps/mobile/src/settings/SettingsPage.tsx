// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  useConnection,
  useEngineStatus,
  useJ3Client,
  useRecentTurns,
} from "@j3-bots/client-runtime/react";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import {
  type RouteProp,
  useFocusEffect,
  useIsFocused,
  useNavigation,
  useRoute,
} from "@react-navigation/native";
import { useCallback, useLayoutEffect } from "react";
import { View } from "react-native";
import { phoneLinkAvailable, usePhoneLink } from "../platform/phoneLink.ts";
import { ConnectorsSection } from "../connectors/ConnectorsSection.tsx";
import type { Navigation, Screens } from "../navigation.tsx";
import { SecretsSection } from "../secrets/SecretsSection.tsx";
import { TelegramSettings } from "../telegram/TelegramSettings.tsx";
import { Text } from "../text.tsx";
import { ChannelSection } from "../update/UpdatePanels.tsx";
import { AboutSection } from "./About.tsx";
import { AccountSection } from "./Accounts.tsx";
import { BrowserSection } from "./BrowserSettings.tsx";
import { DevicesSection } from "./Devices.tsx";
import { SettingsScroll } from "./found.tsx";
import { PhoneLinkSection } from "./PhoneLink.tsx";
import { usePlaceWords } from "./placeWords.ts";
import { GeneralSection, NotificationsSection } from "./Profile.tsx";
import { AccountsAdvanced, ProvidersSection } from "./Providers.tsx";
import { AppearanceSection, ServerSection, SignOutSection } from "./ThisPhone.tsx";
import { UsageSection } from "./Usage.tsx";
import { VoiceSection, VoiceWordsSection } from "./Voice.tsx";

/**
 * One page of Settings, or what opens under one, named in the header, with
 * the line that says what it holds over its groups. Coming to it reads the
 * settings and the devices again, as the list does, for a page opened
 * straight from the roster's update notice.
 */
export function SettingsPageScreen() {
  const client = useJ3Client();
  const navigation = useNavigation<Navigation>();
  const { setting, ...place } = useRoute<RouteProp<Screens, "settingsPage">>().params;
  const { title, description } = usePlaceWords(place);
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);
  useFocusEffect(
    useCallback(() => {
      client.refreshSettings();
      client.refreshDevices();
    }, [client]),
  );
  return (
    <SettingsScroll setting={setting}>
      <View className="px-5 pt-4">
        <Text className="text-sm text-muted-foreground">{description}</Text>
      </View>
      <PlaceBody place={place} />
    </SettingsScroll>
  );
}

/** What one place holds. */
function PlaceBody({ place }: { readonly place: SettingsPlace }) {
  const connected = useConnection()._tag === "connected";
  switch (place.page) {
    case "general":
      return <GeneralSection connected={connected} />;
    case "notifications":
      return <NotificationsPage connected={connected} />;
    case "phone":
      return <PhoneLinkSection />;
    case "computer":
    case "where":
      // A computer's own, in its desktop app and in a browser: never listed here.
      return null;
    case "appearance":
      return <AppearanceSection />;
    case "voice":
      return place.sub === null ? (
        <VoiceSection connected={connected} />
      ) : (
        <VoiceWordsSection connected={connected} />
      );
    case "accounts":
      switch (place.sub?._tag) {
        case undefined:
          return <ProvidersSection />;
        case "advanced":
          return <AccountsAdvanced connected={connected} />;
        case "account":
          return <AccountSection providerId={place.sub.providerId} />;
      }
    case "usage":
      return <UsagePage />;
    // On a phone the connectors and the secrets have screens of their own.
    case "connectors":
      return <ConnectorsSection />;
    case "secrets":
      return <SecretsSection />;
    case "browser":
      return <BrowserSection connected={connected} />;
    case "telegram":
      return <TelegramSettings />;
    case "devices":
      return (
        <>
          <DevicesSection connected={connected} />
          <ServerSection />
          <SignOutSection />
        </>
      );
    case "about":
      return place.sub === null ? <AboutSection connected={connected} /> : <ChannelSection />;
  }
}

/** The notifications, with whether this phone stays connected to get them, and the way to its page. */
function NotificationsPage({ connected }: { readonly connected: boolean }) {
  return phoneLinkAvailable ? (
    <LinkedNotificationsPage connected={connected} />
  ) : (
    <NotificationsSection connected={connected} />
  );
}

function LinkedNotificationsPage({ connected }: { readonly connected: boolean }) {
  const navigation = useNavigation<Navigation>();
  const linked = usePhoneLink()?.status.on ?? false;
  return (
    <NotificationsSection
      connected={connected}
      thisPhone={{
        linked,
        open: () => navigation.push("settingsPage", { page: "phone", sub: null }),
      }}
    />
  );
}

/** What each provider allows and who spends it; the turns are read while the page is in front. */
function UsagePage() {
  const status = useEngineStatus();
  const recent = useRecentTurns(useIsFocused());
  return (
    <UsageSection
      engine={status._tag === "ready" ? status.value : null}
      engineStale={status._tag === "ready" && status.stale}
      recent={recent.state}
      onLoadMore={recent.loadMore}
      onRetry={recent.retry}
    />
  );
}
