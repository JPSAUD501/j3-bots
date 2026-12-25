// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Settings, type Skill } from "@j3-bots/contracts";
import { useState } from "react";
import { type SettingsSaves } from "@j3-bots/client-runtime";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import { useI18n } from "../app/context";
import type {
  DesktopLocal,
  DesktopServer,
  DesktopUpdate,
  RemoteServerUpdate,
  UpdateChannelSetting,
} from "../shell/data";
import { AppUpdate } from "./AppUpdate";
import { BrowserSection } from "./BrowserSettings";
import { updateHasDetails } from "./ConnectionBanner";
import { ServerUpdateRow } from "./ServerUpdate";
import { UpdateChannelChoice } from "./UpdateChannelChoice";
import { WhatsNewSection } from "./WhatsNew";
import { ChangeServer } from "./ServerAddress";
import { LeftHere, MoveToAnotherServer, StopUsingComputer, UseThisComputer } from "./LocalMode";
import { ComputerPage } from "./settings/Computer";
import { Section, SwitchRow } from "./SettingsSection";
import { UsageSection } from "./UsageSection";
import { VoicePage, VoiceWordsPage } from "./settings/Voice";
import { TelegramSettings } from "./telegram/TelegramSettings";
import { Button } from "./ui/button";
import { PrivacySection } from "./Privacy";
import { AppearancePage } from "./settings/Appearance";
import { NotificationsPage } from "./settings/Notifications";
import { AccountPage, AccountsAdvancedPage, AccountsPage } from "./settings/Accounts";
import { ConnectorsPage } from "./settings/Connectors";
import { SecretsPage } from "./settings/Secrets";
import { DevicesPage } from "./settings/Devices";
import { GeneralPage } from "./settings/General";
import type { SettingsIntents, SettingsProps } from "./settings/props";

/** What one place of Settings holds. */
export function PlaceBody({
  place,
  data,
  intents,
  onRemoveSkill,
}: SettingsProps & {
  readonly place: SettingsPlace;
  readonly onRemoveSkill: (skill: Skill) => void;
}) {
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
          return <AccountPage providerId={place.sub.providerId} data={data} intents={intents} />;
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
      return <SecretsPage data={data} intents={intents} />;
    case "telegram":
      return <TelegramSettings status={data.telegram.status} intents={intents.telegram} />;
    case "browser":
      return (
        <BrowserSection
          signIns={data.browserSignIns}
          connected={data.connected}
          onSignOutSite={intents.signOutSite}
          onSignOut={intents.signOutBrowser}
          spelling={intents.spelling}
          connections={intents.connections}
          home={intents.home}
          startup={intents.startup}
          openSiteSettings={intents.openSiteSettings}
          search={intents.browserSearch}
          extensions={intents.browserExtensions}
          downloads={intents.browserDownloads}
          secrets={{ view: data.secrets, intents: intents.secrets }}
          addresses={data.addresses}
          cards={data.cards}
          desktop={intents.browserImport ?? null}
        />
      );
    case "devices":
      return <DevicesPage data={data} intents={intents} />;
    case "phone":
      return null;
    case "computer":
      return <ComputerPage intents={intents} />;
    case "where":
      return <WhereSection server={intents.server} local={intents.local} />;
    case "about":
      return (
        <>
          <UpdatesSection
            server={intents.serverUpdate}
            automatic={{
              settings: data.settings,
              save: data.settingsSaves["server-updates"],
              connected: data.connected,
              onSave: intents.updateSettings,
            }}
            app={intents.update}
            local={intents.local}
            channel={intents.updateChannel}
            onUpdate={intents.updatePrompt?.reopen}
          />
          <PrivacySection
            settings={data.settings}
            save={data.settingsSaves["usage-data"]}
            connected={data.connected}
            intents={intents}
            diagnostics={intents.diagnostics}
          />
          <WhatsNewSection whatsNew={intents.whatsNew} />
        </>
      );
  }
}

/**
 * In the desktop app, where the bots live, and moving them: on this computer,
 * moving them and stopping using it; on a server,
 * its address, changing it and using this computer instead.
 */
export function WhereSection({
  server,
  local,
}: {
  server: DesktopServer | undefined;
  local: DesktopLocal | undefined;
}) {
  const { t } = useI18n();
  const [leftHereDeleted, setLeftHereDeleted] = useState(false);
  if (local !== undefined) {
    return (
      <>
        <Section>
          <div className="flex flex-col gap-0.5">
            <p className="text-sm">{t("settings.where.local")}</p>
            <p className="text-2xs text-muted-foreground">{t("where.thisComputer.hint")}</p>
          </div>
        </Section>
        {/* Moving and stopping take the bots off this computer: ruled off from the rest. */}
        <Section apart>
          <div className="flex flex-wrap items-start gap-2">
            <MoveToAnotherServer onMove={local.moveAway} />
            <StopUsingComputer onStop={local.stopUsing} />
          </div>
        </Section>
      </>
    );
  }
  if (server === undefined) return null;
  return (
    <Section>
      <div className="flex flex-col gap-0.5">
        <p className="text-sm">{t("settings.where.server")}</p>
        <p className="font-mono text-2xs break-all text-muted-foreground">{server.address}</p>
      </div>
      <div className="flex flex-wrap items-start gap-2">
        {server.chooseThisComputer !== undefined && (
          <UseThisComputer address={server.address} onUse={server.chooseThisComputer} />
        )}
        <ChangeServer
          address={server.address}
          onChange={server.forget}
          paired
          className="items-start"
        />
      </div>
      {server.leftHere !== undefined && !leftHereDeleted && (
        <LeftHere
          moved={server.leftHere.moved}
          onDelete={() =>
            server.leftHere === undefined
              ? Promise.resolve(false)
              : server.leftHere.deleteData().then((deleted) => {
                  if (deleted) setLeftHereDeleted(true);
                  return deleted;
                })
          }
        />
      )}
    </Section>
  );
}

/**
 * What the server runs and updating it, and in the desktop app, the app's
 * version and its update. In local mode the app runs the server, so updating
 * the app updates both, and the server has no row of its own.
 */
export function UpdatesSection({
  server,
  automatic,
  app,
  local,
  channel,
  onUpdate,
}: {
  server: RemoteServerUpdate | undefined;
  /** Whether the server updates itself, which every device shares; from a server whose settings carry it. */
  automatic?: ServerAutomaticProps;
  app: DesktopUpdate | undefined;
  /** The one release channel the server and its apps follow, once the server said it. */
  channel: UpdateChannelSetting | undefined;
  /** Opens the update prompt, which updates the server first and this app after it. */
  onUpdate: (() => void) | undefined;
  /** The bots on this computer, in local mode. */
  local: DesktopLocal | undefined;
}) {
  const { t } = useI18n();
  return (
    <Section>
      {server !== undefined && (
        <div className="flex flex-col gap-3">
          <h4 className="text-xs font-medium text-muted-foreground">{t("serverUpdate.title")}</h4>
          <ServerUpdateRow update={server} onUpdate={onUpdate} />
          {automatic !== undefined && <ServerAutomaticSwitch server={server} {...automatic} />}
        </div>
      )}
      {app !== undefined && (
        <div className="flex flex-col gap-3">
          <h4 className="text-xs font-medium text-muted-foreground">{t("updates.app.heading")}</h4>
          {local !== undefined && (
            <p className="text-2xs text-muted-foreground">{t("updates.app.local")}</p>
          )}
          <AppUpdate update={app} automatic className="items-start" />
          {local?.serverUpdate !== undefined && <LocalServerUpdateLine local={local} />}
        </div>
      )}
      {channel !== undefined && (
        <UpdateChannelChoice
          label={t("updateChannel.shared")}
          channel={channel.channel}
          onChange={channel.setChannel}
          disabled={channel.disabled}
          waitingForStable={channel.waitingForStable}
        />
      )}
    </Section>
  );
}

interface ServerAutomaticProps {
  readonly settings: Settings | null;
  readonly save: SettingsSaves["server-updates"];
  readonly connected: boolean;
  readonly onSave: SettingsIntents["updateSettings"];
}

/**
 * "Update the server automatically" (decision 0158): whether the server takes
 * a verified release on its channel by itself once no bot is at work. Saves
 * at once. Only for a server that updates itself and whose settings carry it.
 */
function ServerAutomaticSwitch({
  server,
  settings,
  save,
  connected,
  onSave,
}: ServerAutomaticProps & { readonly server: RemoteServerUpdate }) {
  const { t } = useI18n();
  const saving = save._tag === "saving";
  const current = settings?.automaticUpdates;
  const { view } = server;
  const last = view._tag === "status" ? view.status : view._tag === "unread" ? null : view.last;
  if (current === undefined || last?.canUpdate._tag !== "able") return null;
  return (
    <div className="flex flex-col gap-1">
      <SwitchRow
        label={t("serverUpdate.automatic")}
        hint={t("serverUpdate.automatic.hint")}
        checked={(saving ? save.changes.automaticUpdates : undefined) ?? current}
        readOnly={saving || !connected}
        onChange={(on) => {
          if (saving || !connected) return;
          onSave({ section: "server-updates", changes: { automaticUpdates: on } });
        }}
      />
      <p role="status" className="text-xs text-blocked empty:sr-only">
        {save._tag === "failed" && t("settings.saveFailed")}
      </p>
    </div>
  );
}

/**
 * Where the bots on this computer stand after the app moved them to the
 * release it carries, as the connection line says it: moving, rolled back
 * with Try again and why, or on a release newer than the app.
 */
function LocalServerUpdateLine({ local }: { local: DesktopLocal }) {
  const { t } = useI18n();
  const update = local.serverUpdate;
  switch (update?._tag) {
    case undefined:
      return null;
    case "updating":
      return (
        <p role="status" className="text-xs text-muted-foreground">
          {t("local.line.update.updating", { version: update.to })}
        </p>
      );
    case "older-app":
      return (
        <p className="text-xs text-muted-foreground">
          {t("local.line.update.olderApp", { running: update.running })}
        </p>
      );
    case "rolled-back":
      return (
        <div className="flex flex-col items-start gap-1.5">
          <p className="text-xs">
            {t("local.line.update.rolledBack", { failed: update.failed, running: update.running })}
          </p>
          <div className="flex gap-2">
            <Button size="sm" onClick={local.retryServerUpdate}>
              {t("local.line.update.retry")}
            </Button>
            {updateHasDetails(update) && (
              <Button size="sm" variant="ghost" onClick={local.showUpdateDetails}>
                {t("local.failed.details")}
              </Button>
            )}
          </div>
        </div>
      );
  }
}
