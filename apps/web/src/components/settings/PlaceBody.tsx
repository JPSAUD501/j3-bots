// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import type { EngineStatus, Secret, Skill } from "@j3-bots/contracts";
import type { Checkup } from "../secrets/Checkup";
import type { TailscaleReading } from "../TailscaleReach";
import { TelegramSettings } from "../telegram/TelegramSettings";
import { UsageSection } from "../UsageSection";
import { AboutPage, ChannelPage } from "./About";
import { AccountPage, AccountsAdvancedPage, AccountsPage } from "./Accounts";
import { AppearancePage } from "./Appearance";
import { BrowserPage } from "./Browser";
import { ComputerPage } from "./Computer";
import { ConnectorsPage } from "./Connectors";
import { DevicesPage } from "./Devices";
import { GeneralPage } from "./General";
import { LicensesPage } from "./Licenses";
import { NotificationsPage } from "./Notifications";
import { NotSaved, useOnceGone } from "./notSaved";
import type { SettingsProps } from "./props";
import { SecretsPage } from "./Secrets";
import { VoicePage, VoiceWordsPage } from "./Voice";
import { WherePage } from "./Where";

type PlaceProps = SettingsProps & {
  readonly place: SettingsPlace;
  /** The engine as it last listed the accounts (`useListedEngine`). */
  readonly listedEngine: EngineStatus | null;
  /** Password Checkup, which its page, the list of secrets and a login opened from either share. */
  readonly checkup: Checkup;
  /** Tailscale, which Settings reads before Devices shows it. */
  readonly tailscale: TailscaleReading;
  /** Each asks before it goes, from what stays once its page went with it. */
  readonly onRemoveSkill: (skill: Skill) => void;
  readonly onRemoveSecret: (secret: Secret) => void;
};

/**
 * What one place of Settings holds. A change its rows made that fails is said
 * under them while they show, and by the app once the place was left.
 */
export function PlaceBody({ intents, ...props }: PlaceProps) {
  const notSaved = useOnceGone(intents.settingNotSaved);
  return (
    <NotSaved value={notSaved}>
      <Place
        {...props}
        intents={{
          ...intents,
          updateSettings: (change) =>
            intents.updateSettings(change).then((saved) => {
              if (!saved) notSaved();
              return saved;
            }),
        }}
      />
    </NotSaved>
  );
}

function Place({
  place,
  data,
  intents,
  listedEngine,
  checkup,
  tailscale,
  onRemoveSkill,
  onRemoveSecret,
}: PlaceProps) {
  switch (place.page) {
    case "general":
      return <GeneralPage data={data} intents={intents} />;
    case "notifications":
      return <NotificationsPage data={data} intents={intents} />;
    case "appearance":
      return <AppearancePage />;
    case "voice": {
      const shown = {
        settings: data.settings,
        save: data.settingsSaves.voice,
        connected: data.connected,
        onSave: intents.updateSettings,
      };
      if (place.sub !== null) return <VoiceWordsPage {...shown} />;
      return intents.voice === undefined ? null : (
        <VoicePage {...shown} voice={intents.voice} onOpen={intents.showSettingsPlace} />
      );
    }
    case "accounts":
      switch (place.sub?._tag) {
        case "advanced":
          return <AccountsAdvancedPage data={data} intents={intents} />;
        case "account":
          return (
            <AccountPage
              providerId={place.sub.providerId}
              listedEngine={listedEngine}
              data={data}
              intents={intents}
            />
          );
        case undefined:
          return <AccountsPage data={data} intents={intents} />;
      }
    case "usage":
      return (
        <UsageSection
          engine={data.engine}
          engineStale={data.engineStale}
          recent={data.recentTurns}
          roster={data.roster}
          onLoadMore={intents.loadMoreTurns}
          onRetry={intents.retryTurns}
        />
      );
    case "connectors":
      return (
        <ConnectorsPage
          sub={place.sub}
          data={data}
          intents={intents}
          onRemoveSkill={onRemoveSkill}
        />
      );
    case "secrets":
      return (
        <SecretsPage
          sub={place.sub}
          data={data}
          intents={intents}
          checkup={checkup}
          onRemove={onRemoveSecret}
        />
      );
    case "telegram":
      return <TelegramSettings status={data.telegram.status} intents={intents.telegram} />;
    case "browser":
      return <BrowserPage sub={place.sub} data={data} intents={intents} />;
    case "devices":
      return <DevicesPage data={data} intents={intents} tailscale={tailscale} />;
    case "phone":
      return null;
    case "computer":
      return <ComputerPage intents={intents} />;
    case "where":
      return <WherePage server={intents.server} local={intents.local} />;
    case "about":
      switch (place.sub?._tag) {
        case "channel":
          return intents.updateChannel === undefined ? null : (
            <ChannelPage setting={intents.updateChannel} />
          );
        case "licenses":
          return <LicensesPage carried={intents.carriedLicenses} />;
        case undefined:
          return <AboutPage data={data} intents={intents} />;
      }
  }
}
