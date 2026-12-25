// SPDX-License-Identifier: AGPL-3.0-or-later
import { type PairingOffer, qrOrigin } from "@j3-bots/client-runtime";
import { clockTime } from "@j3-bots/client-runtime/presentation";
import { activityTime } from "@j3-bots/client-runtime/wording";
import {
  type Device,
  type DeviceId,
  type PairingCode,
  PairingLink,
  type ServerOrigin,
} from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { use, useId, useState } from "react";
import { useI18n, usePresentation } from "../../app/context";
import { PairingQr } from "../PairingQr";
import { PhoneAccessSetting } from "../PhoneAccess";
import { RowList } from "../RowList";
import { Section } from "../SettingsSection";
import { SetUpApps } from "../SetUpApps";
import { SignOutDevice } from "../SignOutDevice";
import { TailscaleReach, type TailscaleReading } from "../TailscaleReach";
import { Button } from "../ui/button";
import { Confirm } from "../ui/confirm";
import { Select } from "../ui/select";
import { SkeletonRows } from "../ui/skeleton";
import { SettingAnchor } from "./found";
import { NotSaved } from "./notSaved";
import type { SettingsIntents, SettingsProps } from "./props";
import { SettingsGroup } from "./rows";

/** Settings → Devices: the ways to reach the bots from another one, then the ones paired. */
export function DevicesPage({
  data,
  intents,
  tailscale,
}: SettingsProps & { readonly tailscale: TailscaleReading }) {
  const { t } = useI18n();
  return (
    <>
      {data.signInUnencrypted && (
        <p className="text-xs text-muted-foreground">{t("settings.thisDevice.unencrypted")}</p>
      )}
      {intents.tailscale !== undefined && (
        <TailscaleReach
          tailscale={intents.tailscale}
          reading={tailscale}
          here={intents.local !== undefined}
          connected={data.connected}
          onStartPairing={intents.startPairing}
        />
      )}
      {intents.local !== undefined && <PhoneAccessSetting phone={intents.local.phone} />}
      <SettingAnchor setting="apps">
        <SetUpApps
          connected={data.connected}
          onStartPairing={intents.startPairing}
          serverVersion={data.serverVersion}
          inDesktopApp={intents.server !== undefined || intents.local !== undefined}
        />
      </SettingAnchor>
      <PairedDevices
        devices={data.devices}
        connected={data.connected}
        onStartPairing={intents.startPairing}
        onRevoke={intents.revokeDevice}
      />
      {/* On this computer, signing out is stopping using it, where the bots live. */}
      {intents.local === undefined && <SignOut onSignOut={intents.signOut} />}
    </>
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
function PairedDevices({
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
  const notSaved = use(NotSaved);
  const revoke = (deviceId: DeviceId) => {
    setRevoking((held) => new Map(held).set(deviceId, "pending"));
    onRevoke(deviceId).then((done) => {
      setRevoking((held) => {
        const next = new Map(held);
        if (done) next.delete(deviceId);
        else next.set(deviceId, "failed");
        return next;
      });
      if (!done) notSaved();
    });
  };
  return (
    <SettingsGroup setting="pairedDevices">
      {devices === null ? (
        <SkeletonRows />
      ) : (
        <RowList items={devices} keyOf={(device) => device.id} className="-mb-2">
          {(device) => {
            const state = revoking.get(device.id);
            return (
              <div className="mb-2 flex items-center gap-3 rounded-md border border-border px-3 py-2">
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
              </div>
            );
          }}
        </RowList>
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
    </SettingsGroup>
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
 * Signing this device out, ruled off at the end of the devices. In local mode
 * there is none: signing out is stopping using this computer, where the bots
 * live, as there is no other server to sign in to.
 */
function SignOut({ onSignOut }: { onSignOut: SettingsIntents["signOut"] }) {
  const { t } = useI18n();
  return (
    <Section apart>
      <SettingAnchor setting="signOut" className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">{t("settings.signOut.hint")}</p>
        <SignOutDevice onSignOut={onSignOut} />
      </SettingAnchor>
    </Section>
  );
}
