// SPDX-License-Identifier: AGPL-3.0-or-later
import { usageDataSwitch } from "@j3-bots/client-runtime/presentation";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import type { UpdateChannel } from "@j3-bots/contracts";
import { useI18n } from "../../app/context";
import type {
  DesktopLocal,
  DesktopUpdate,
  RemoteServerUpdate,
  UpdateChannelSetting,
} from "../../shell/data";
import { AppUpdate } from "../AppUpdate";
import { updateHasDetails } from "../ConnectionBanner";
import { DiagnosticsRow } from "../Diagnostics";
import { ServerUpdateRow } from "../ServerUpdate";
import { Section } from "../SettingsSection";
import { UsageDataRow } from "../UsageData";
import { Button } from "../ui/button";
import { type WhatsNewIntents, WhatsNewButton } from "../WhatsNew";
import { useAsked, useAskedSwitch } from "./asked";
import { SettingAnchor } from "./found";
import { useOffered } from "./offered";
import type { SettingsProps } from "./props";
import {
  OfflineLine,
  PlaceLink,
  SettingChoice,
  SettingsGroup,
  SettingSwitch,
  useSaveProblem,
} from "./rows";

/**
 * Settings → About: what the server and this app run and
 * updating them, which versions they get, what is new, what leaves the
 * server about how it runs, and the way to the licenses.
 */
export function AboutPage({ data, intents }: SettingsProps) {
  const { t } = useI18n();
  const { serverUpdate, updateChannel } = intents;
  const automatic = useOffered("automaticUpdates");
  const usageData = useOffered("usageData");
  return (
    <>
      {(automatic || usageData) && <OfflineLine connected={data.connected} />}
      {serverUpdate !== undefined && (
        <ServerVersion
          update={serverUpdate}
          onUpdate={intents.updatePrompt?.reopen}
          data={data}
          intents={intents}
        />
      )}
      {intents.update !== undefined && <AppVersion update={intents.update} local={intents.local} />}
      {updateChannel !== undefined && (
        <ChannelLink setting={updateChannel} onOpen={intents.showSettingsPlace} />
      )}
      <WhatsNew whatsNew={intents.whatsNew} />
      <Privacy data={data} intents={intents} />
      <PlaceLink
        to={{ page: "about", sub: { _tag: "licenses" } }}
        label={t("settings.sub.licenses")}
        onOpen={intents.showSettingsPlace}
      />
    </>
  );
}

/** What the server runs, updating it, and whether it takes a new version by itself once no bot is at work. */
export function ServerVersion({
  update,
  onUpdate,
  data,
  intents,
}: {
  readonly update: RemoteServerUpdate;
  /** Opens the update prompt, which updates the server first and this app after it. */
  readonly onUpdate: (() => void) | undefined;
  readonly data: Pick<SettingsProps["data"], "settings" | "settingsSaves" | "connected">;
  readonly intents: Pick<SettingsProps["intents"], "updateSettings">;
}) {
  const problem = useSaveProblem(data.settingsSaves["server-updates"], "automaticUpdates");
  const automatic = data.settings?.automaticUpdates;
  const { view } = update;
  const last = view._tag === "status" ? view.status : view._tag === "unread" ? null : view.last;
  return (
    <SettingsGroup setting="serverVersion">
      <ServerUpdateRow update={update} onUpdate={onUpdate} />
      {automatic !== undefined && last?.canUpdate._tag === "able" && (
        <SettingSwitch
          setting="automaticUpdates"
          checked={automatic}
          readOnly={!data.connected}
          problem={problem}
          onChange={(automaticUpdates) =>
            intents.updateSettings({ section: "server-updates", changes: { automaticUpdates } })
          }
        />
      )}
    </SettingsGroup>
  );
}

/**
 * The desktop app's version and its update. In local mode the app runs the
 * server, so updating the app updates both, and the server has no group of
 * its own.
 */
export function AppVersion({
  update,
  local,
}: {
  readonly update: DesktopUpdate;
  /** The bots on this computer, in local mode. */
  readonly local: DesktopLocal | undefined;
}) {
  const { t } = useI18n();
  const { automatic } = update.status;
  return (
    <SettingsGroup setting="appVersion">
      {local !== undefined && (
        <p className="text-2xs text-muted-foreground">{t("updates.app.local")}</p>
      )}
      <AppUpdate update={update} className="items-start" />
      {local?.serverUpdate !== undefined && <LocalServerUpdateLine local={local} />}
      {automatic !== null && <AppAutomaticUpdates on={automatic} change={update.setAutomatic} />}
    </SettingsGroup>
  );
}

function AppAutomaticUpdates({
  on,
  change,
}: {
  readonly on: boolean;
  readonly change: DesktopUpdate["setAutomatic"];
}) {
  const automatic = useAskedSwitch(on, change);
  return <SettingSwitch setting="appAutomaticUpdates" {...automatic} />;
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

const channelNames = {
  stable: "updateChannel.stable",
  nightly: "updateChannel.nightly",
} as const satisfies Record<UpdateChannel, string>;

function ChannelLink({
  setting,
  onOpen,
}: {
  readonly setting: UpdateChannelSetting;
  readonly onOpen: (place: SettingsPlace) => void;
}) {
  const { t } = useI18n();
  return (
    <PlaceLink
      to={{ page: "about", sub: { _tag: "channel" } }}
      label={t("settings.sub.channel")}
      value={t(channelNames[setting.channel])}
      onOpen={onOpen}
    />
  );
}

/**
 * Settings → About → Update channel: stable releases, or nightly
 * builds too, for the server and its apps, with what the one chosen means and,
 * on the stable channel while a nightly build still runs, that it stays until
 * a stable release is newer. Only an update forward is ever installed.
 */
export function ChannelPage({ setting }: { readonly setting: UpdateChannelSetting }) {
  const { t } = useI18n();
  const { value, waiting, problem, ask } = useAsked<UpdateChannel>(
    setting.channel,
    setting.setChannel,
  );
  return (
    <SettingChoice
      setting="updateChannel"
      hint={
        setting.waitingForStable !== null
          ? t("updateChannel.waitingForStable", { version: setting.waitingForStable })
          : t(`updateChannel.${value}.hint`)
      }
      value={value}
      options={[
        { value: "stable", label: t(channelNames.stable) },
        { value: "nightly", label: t(channelNames.nightly) },
      ]}
      disabled={setting.disabled && !waiting}
      problem={problem}
      onChange={ask}
    />
  );
}

/** What's new, while the server has anything to show, and whether it opens by itself. */
export function WhatsNew({ whatsNew }: { readonly whatsNew: WhatsNewIntents }) {
  const { t } = useI18n();
  const { versions, openAfterUpdate } = whatsNew.view;
  if (versions.length === 0) return null;
  return (
    <Section title={t("whatsNew.title")}>
      <SettingAnchor setting="whatsNew" className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">{t("whatsNew.description")}</p>
        <WhatsNewButton whatsNew={whatsNew} place="about" />
      </SettingAnchor>
      <SettingSwitch
        setting="whatsNewAfterUpdate"
        checked={openAfterUpdate}
        onChange={whatsNew.setOpenAfterUpdate}
      />
    </Section>
  );
}

/**
 * What leaves the server about how it runs, together: the switch for usage
 * data, which the server sends on its own, and the diagnostics zip, which the
 * operator sends where they choose. Each where the server offers it.
 */
export function Privacy({
  data,
  intents,
}: {
  readonly data: Pick<SettingsProps["data"], "settings" | "settingsSaves" | "connected">;
  readonly intents: Pick<SettingsProps["intents"], "updateSettings" | "usageData" | "diagnostics">;
}) {
  const { t } = useI18n();
  const usageData = usageDataSwitch(data.settings);
  const { diagnostics } = intents;
  if (usageData === null && diagnostics === undefined) return null;
  return (
    <Section title={t("about.privacy")}>
      {usageData !== null && (
        <UsageDataRow
          view={usageData}
          save={data.settingsSaves["usage-data"]}
          connected={data.connected}
          intents={intents}
        />
      )}
      {diagnostics !== undefined && (
        <SettingAnchor setting="diagnostics">
          <DiagnosticsRow diagnostics={diagnostics} />
        </SettingAnchor>
      )}
    </Section>
  );
}
