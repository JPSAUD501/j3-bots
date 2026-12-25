// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Connector,
  type Device,
  isLoopbackHost,
  type DeviceId,
  type PairingCode,
  PairingLink,
  type ServerOrigin,
  type Settings,
} from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { useId, useState } from "react";
import { type PairingOffer, qrOrigin, type SettingsSaves } from "@j3-bots/client-runtime";
import { clockTime, connectorNeedsYou, connectorTone } from "@j3-bots/client-runtime/presentation";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import { useI18n, usePresentation } from "../app/context";
import type {
  DesktopLocal,
  DesktopServer,
  DesktopUpdate,
  RemoteServerUpdate,
  UpdateChannelSetting,
} from "../shell/data";
import { activityTime } from "@j3-bots/client-runtime/wording";
import { AppUpdate } from "./AppUpdate";
import { BrowserSection } from "./BrowserSettings";
import { updateHasDetails } from "./ConnectionBanner";
import { ServerUpdateRow } from "./ServerUpdate";
import { UpdateChannelChoice } from "./UpdateChannelChoice";
import { WhatsNewSection } from "./WhatsNew";
import { ChangeServer } from "./ServerAddress";
import { LeftHere, MoveToAnotherServer, StopUsingComputer, UseThisComputer } from "./LocalMode";
import { PairingQr } from "./PairingQr";
import { TailscaleReach } from "./TailscaleReach";
import { ComputerPage } from "./settings/Computer";
import { PhoneAccessSetting } from "./PhoneAccess";
import { Section, SwitchRow } from "./SettingsSection";
import { SetUpApps } from "./SetUpApps";
import { SignOutDevice } from "./SignOutDevice";
import { SkeletonRows } from "./ui/skeleton";
import { UsageSection } from "./UsageSection";
import { VoicePage, VoiceWordsPage } from "./settings/Voice";
import { SecretsSection } from "./secrets/SecretsSection";
import { type LeakDetection } from "./secrets/Checkup";
import { T3CodeSection } from "./T3CodeSettings";
import { TelegramSettings } from "./telegram/TelegramSettings";
import { Button } from "./ui/button";
import { Confirm } from "./ui/confirm";
import { PrivacySection } from "./Privacy";
import { Select } from "./ui/select";
import { AppearancePage } from "./settings/Appearance";
import { NotificationsPage } from "./settings/Notifications";
import { AccountPage, AccountsAdvancedPage, AccountsPage } from "./settings/Accounts";
import { GeneralPage } from "./settings/General";
import { PlaceLink } from "./settings/rows";
import type { SettingsData, SettingsIntents, SettingsProps } from "./settings/props";

/**
 * Whether this window is on the computer the bots run on: the desktop app
 * running them, or a page opened at a loopback address. A T3 Code found
 * there is approved in a page at a loopback address, which opens only there.
 */
const onBotsComputer = (intents: SettingsIntents): boolean =>
  intents.local !== undefined || isLoopbackHost(new URL(window.location.href));

/**
 * The switch for Password Checkup's leak checks (`Settings.passwordLeakDetection`),
 * saved at once; null from a server whose settings do not carry it.
 */
const leakDetectionOf = (
  data: SettingsData,
  onSave: SettingsIntents["updateSettings"],
): LeakDetection | null => {
  const on = data.settings?.passwordLeakDetection;
  if (on === undefined) return null;
  const save = data.settingsSaves["leak-detection"];
  const saving = save._tag === "saving";
  const readOnly = saving || !data.connected;
  return {
    on,
    switched: saving ? save.changes.passwordLeakDetection : on,
    readOnly,
    failed: save._tag === "failed",
    onChange: (next) => {
      if (readOnly) return;
      onSave({ section: "leak-detection", changes: { passwordLeakDetection: next } });
    },
  };
};

/** What one place of Settings holds. */
export function PlaceBody({
  place,
  data,
  intents,
}: SettingsProps & { readonly place: SettingsPlace }) {
  const { t } = useI18n();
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
      return place.sub?._tag === "t3code" ? (
        <T3CodeSection
          connectors={data.connectors}
          connected={data.connected}
          onBotsComputer={onBotsComputer(intents)}
          intents={intents.connectorActions}
          onChooseBots={(connector) =>
            intents.openConnectors({ _tag: "connector", connectorId: connector.id, signIn: false })
          }
        />
      ) : (
        <>
          <ConnectorsSection
            connectors={data.connectors}
            onOpen={() => intents.openConnectors({ _tag: "home" })}
          />
          <PlaceLink
            to={{ page: "connectors", sub: { _tag: "t3code" } }}
            label={t("settings.sub.t3code")}
            hint={t("settings.sub.t3code.description")}
            onOpen={intents.showSettingsPlace}
          />
        </>
      );
    case "secrets":
      return (
        <SecretsSection
          secrets={{ view: data.secrets, intents: intents.secrets }}
          personLogins={data.personLogins}
          checkup={data.passwordCheckup}
          leakDetection={leakDetectionOf(data, intents.updateSettings)}
          addresses={data.addresses}
          cards={data.cards}
        />
      );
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
      return (
        <>
          {data.signInUnencrypted && (
            <p className="text-xs text-muted-foreground">{t("settings.thisDevice.unencrypted")}</p>
          )}
          {intents.tailscale !== undefined && (
            <TailscaleReach
              tailscale={intents.tailscale}
              here={intents.local !== undefined}
              connected={data.connected}
              onStartPairing={intents.startPairing}
            />
          )}
          <SetUpApps
            connected={data.connected}
            onStartPairing={intents.startPairing}
            serverVersion={data.serverVersion}
            inDesktopApp={intents.server !== undefined || intents.local !== undefined}
          />
          <DevicesSection
            devices={data.devices}
            connected={data.connected}
            onStartPairing={intents.startPairing}
            onRevoke={intents.revokeDevice}
          />
          {/* On this computer, signing out is stopping using it, where the bots live. */}
          {intents.local === undefined && <SignOutSection onSignOut={intents.signOut} />}
        </>
      );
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
 * The services bots can use: how many work and how many wait on the
 * operator, and the screen that manages them.
 */
export function ConnectorsSection({
  connectors,
  onOpen,
}: {
  connectors: ReadonlyArray<Connector> | null;
  onOpen: () => void;
}) {
  const { t, plural } = useI18n();
  const working =
    connectors?.filter((connector) => connectorTone(connector) === "connected").length ?? 0;
  const needYou = connectors?.filter(connectorNeedsYou).length ?? 0;
  return (
    <Section>
      {connectors === null ? (
        <SkeletonRows count={1} />
      ) : connectors.length === 0 ? (
        <p className="text-sm">{t("settings.connectors.none")}</p>
      ) : (
        <p className="text-sm">
          {plural("settings.connectors.connected", working)}
          {needYou > 0 && (
            <span className="text-waiting">
              {" "}
              · {plural("settings.connectors.needsYou", needYou)}
            </span>
          )}
        </p>
      )}
      <Button size="sm" className="self-start" onClick={onOpen}>
        {t("settings.connectors.open")}
      </Button>
    </Section>
  );
}

const shownCode = (code: PairingCode) => `${code.slice(0, 5)}-${code.slice(5)}`;

type Pairing =
  | { readonly _tag: "idle" }
  | { readonly _tag: "starting" }
  | ({ readonly _tag: "started" } & PairingOffer)
  | { readonly _tag: "failed" };

const encodeLink = Schema.encodeSync(PairingLink);

/** Every paired device, and a code to pair one more, which takes the server. */
function DevicesSection({
  devices,
  connected,
  onStartPairing,
  onRevoke,
}: {
  devices: ReadonlyArray<Device> | null;
  connected: boolean;
  onStartPairing: SettingsIntents["startPairing"];
  onRevoke: SettingsIntents["revokeDevice"];
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const offlineId = useId();
  const [pairing, setPairing] = useState<Pairing>({ _tag: "idle" });
  // The address the operator picked for the QR code. Kept here, since the code
  // shown goes while a new one is fetched, and the pick holds while it is one
  // of the new code's addresses.
  const [picked, setPicked] = useState<ServerOrigin | null>(null);
  // Revocations under way or not confirmed. One the server confirms leaves the list with its
  // device; for the others the list is read again, and shows whether the device is still there.
  const [revoking, setRevoking] = useState<ReadonlyMap<DeviceId, "pending" | "failed">>(new Map());
  const revoke = (deviceId: DeviceId) => {
    setRevoking((held) => new Map(held).set(deviceId, "pending"));
    onRevoke(deviceId).then((done) =>
      setRevoking((held) => {
        const next = new Map(held);
        if (done) next.delete(deviceId);
        else next.set(deviceId, "failed");
        return next;
      }),
    );
  };
  return (
    <Section title={t("settings.devices.paired")}>
      {devices === null ? (
        <SkeletonRows />
      ) : (
        <ul className="flex flex-col gap-2">
          {devices.map((device) => {
            const state = revoking.get(device.id);
            return (
              <li
                key={device.id}
                className="flex items-center gap-3 rounded-md border border-border px-3 py-2"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">{device.name}</span>
                  <span className="text-2xs text-muted-foreground">
                    {device.current
                      ? t("settings.device.current")
                      : device.lastSeenAt === null
                        ? t("settings.device.neverSeen")
                        : t("settings.device.lastSeen", {
                            when: activityTime(device.lastSeenAt, ctx),
                          })}
                    {device.phone !== undefined &&
                      ` · ${
                        device.phone.connected
                          ? t("settings.device.phone.connected")
                          : t("settings.device.phone.offline", {
                              when: activityTime(device.phone.since, ctx),
                            })
                      }`}
                  </span>
                  <span role="alert" className="text-2xs text-blocked empty:hidden">
                    {state === "failed" &&
                      t("settings.device.revoke.failed", { name: device.name })}
                  </span>
                </span>
                {state === "failed" ? (
                  <Button size="sm" variant="destructive-outline" onClick={() => revoke(device.id)}>
                    {t("settings.device.revoke.retry")}
                  </Button>
                ) : (
                  !device.current && (
                    <Confirm
                      trigger={
                        <Button
                          size="sm"
                          variant="destructive-outline"
                          aria-disabled={state === "pending"}
                        />
                      }
                      busy={state === "pending"}
                      title={t("settings.device.revoke.title", { name: device.name })}
                      body={t("settings.device.revoke.body", { name: device.name })}
                      cancel={t("settings.device.revoke.cancel")}
                      confirm={t("settings.device.revoke")}
                      onConfirm={() => revoke(device.id)}
                    >
                      {state === "pending"
                        ? t("settings.device.revoke.pending")
                        : t("settings.device.revoke")}
                    </Confirm>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-col items-start gap-2">
        <Button
          size="sm"
          aria-disabled={!connected || pairing._tag === "starting"}
          aria-describedby={connected ? undefined : offlineId}
          onClick={() => {
            if (!connected || pairing._tag === "starting") return;
            setPairing({ _tag: "starting" });
            onStartPairing().then(setPairing);
          }}
        >
          {pairing._tag === "started" ? t("settings.pair.again") : t("settings.pair")}
        </Button>
        {!connected && (
          <p id={offlineId} className="text-xs text-muted-foreground">
            {t("settings.pair.offline")}
          </p>
        )}
        <div role="status" className="text-sm">
          {pairing._tag === "started" && (
            <PairingCodeShown offer={pairing} picked={picked} onPick={setPicked} />
          )}
          {pairing._tag === "failed" && (
            <p className="text-xs text-blocked">{t("settings.pair.failed")}</p>
          )}
        </div>
      </div>
    </Section>
  );
}

/**
 * The code to enter on the other device and, when the server can be reached
 * from another device, a QR code of the pairing link for a phone's camera. The
 * link carries `picked` while the offer lists it, else the first origin the
 * offer lists. Under the QR code, what a sign-in gate in front of the server
 * would do to it.
 */
function PairingCodeShown({
  offer,
  picked,
  onPick,
}: {
  offer: PairingOffer;
  picked: ServerOrigin | null;
  onPick: (origin: ServerOrigin) => void;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const addressId = useId();
  const server = qrOrigin(offer, picked);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs text-muted-foreground">
        {server === null ? t("settings.pair.instructions") : t("settings.pair.scanOrEnter")}
      </p>
      <div className="flex flex-wrap items-start gap-4">
        {server !== null && (
          <PairingQr
            text={encodeLink({ server, code: offer.code })}
            label={t("settings.pair.qr", { address: server })}
          />
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-mono text-lg tracking-wider">{shownCode(offer.code)}</p>
          <p className="text-2xs text-muted-foreground">
            {t("settings.pair.expires", { time: clockTime(offer.expiresAt, ctx) })}
          </p>
          {server !== null && (
            <p className="max-w-xs text-2xs text-pretty text-muted-foreground">
              {t("settings.pair.gate")}
            </p>
          )}
          {server !== null && offer.origins.length > 1 && (
            <div className="flex flex-col gap-1 pt-2">
              <label htmlFor={addressId} className="text-xs">
                {t("settings.pair.address")}
              </label>
              <Select
                id={addressId}
                value={server}
                onChange={(event) => {
                  const chosen = offer.origins.find(
                    (origin) => origin === event.currentTarget.value,
                  );
                  if (chosen !== undefined) onPick(chosen);
                }}
              >
                {offer.origins.map((origin) => (
                  <option key={origin} value={origin}>
                    {origin}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * In the desktop app, where the bots live, and moving them: on this computer,
 * whether the app starts with the system, whether phones on the network reach
 * the bots, and stopping using it; on a server,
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
          <PhoneAccessSetting phone={local.phone} />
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

/**
 * Signing this device out, ruled off at the end of the devices. In local mode
 * there is none: signing out is stopping using this computer, where the bots
 * live, as there is no other server to sign in to.
 */
function SignOutSection({ onSignOut }: { onSignOut: SettingsIntents["signOut"] }) {
  const { t } = useI18n();
  return (
    <Section apart>
      <p className="text-xs text-muted-foreground">{t("settings.signOut.hint")}</p>
      <SignOutDevice onSignOut={onSignOut} />
    </Section>
  );
}
