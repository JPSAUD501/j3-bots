// SPDX-License-Identifier: AGPL-3.0-or-later
import { type PairingOffer, qrOrigin } from "@j3-bots/client-runtime";
import { clockTime } from "@j3-bots/client-runtime/presentation";
import { useDevices, useJ3Client } from "@j3-bots/client-runtime/react";
import { activityTime } from "@j3-bots/client-runtime/wording";
import {
  type Device,
  type DeviceId,
  type PairingCode,
  PairingLink,
  type ServerOrigin,
} from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { generate } from "lean-qr";
import { toSvgPath } from "lean-qr/extras/svg";
import { useMemo, useState } from "react";
import { View } from "react-native";
import { Text } from "../text.tsx";
import Svg, { Path, Rect } from "react-native-svg";
import { useConfirm } from "../confirm.tsx";
import { ChoiceRow, Problem, Quiet, SkeletonRows } from "../components/form.tsx";
import { AfterRows, Rows } from "../components/Rows.tsx";
import { usePresentation } from "../presentation.tsx";
import { Button } from "../ui.tsx";
import { SettingSection } from "./rows.tsx";

const shownCode = (code: PairingCode) => `${code.slice(0, 5)}-${code.slice(5)}`;

type Pairing =
  | { readonly _tag: "idle" }
  | { readonly _tag: "starting" }
  | ({ readonly _tag: "started" } & PairingOffer)
  | { readonly _tag: "failed" };

const encodeLink = Schema.encodeSync(PairingLink);

/** Every paired device, and a code to pair one more, which takes the server. */
export function DevicesSection(props: { readonly connected: boolean }) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const client = useJ3Client();
  const devices = useDevices();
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
    void client.revokeDevice(deviceId).then((result) =>
      setRevoking((held) => {
        const next = new Map(held);
        if (result._tag === "done") next.delete(deviceId);
        else next.set(deviceId, "failed");
        return next;
      }),
    );
  };
  const startPairing = () => {
    if (!props.connected || pairing._tag === "starting") return;
    setPairing({ _tag: "starting" });
    void client
      .startPairing()
      .then((result) =>
        setPairing(
          result._tag === "done" ? { _tag: "started", ...result.value } : { _tag: "failed" },
        ),
      );
  };
  return (
    <SettingSection setting="pairedDevices">
      {devices._tag !== "ready" ? (
        <SkeletonRows />
      ) : (
        <Rows items={devices.value} keyOf={(device) => device.id}>
          {(device) => (
            <DeviceRow
              device={device}
              state={revoking.get(device.id)}
              onRevoke={() => revoke(device.id)}
            />
          )}
        </Rows>
      )}
      <AfterRows read={devices._tag === "ready"}>
        <View className="items-start gap-2">
          <Button
            label={pairing._tag === "started" ? t("settings.pair.again") : t("settings.pair")}
            disabled={!props.connected || pairing._tag === "starting"}
            onPress={startPairing}
          />
          {!props.connected && <Quiet>{t("settings.pair.offline")}</Quiet>}
          {pairing._tag === "started" && (
            <PairingCodeShown offer={pairing} picked={picked} onPick={setPicked} />
          )}
          <Problem>{pairing._tag === "failed" ? t("settings.pair.failed") : null}</Problem>
        </View>
      </AfterRows>
    </SettingSection>
  );
}

function DeviceRow(props: {
  readonly device: Device;
  readonly state: "pending" | "failed" | undefined;
  readonly onRevoke: () => void;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const confirm = useConfirm();
  const { device, state } = props;
  return (
    <View className="flex-row items-center gap-3 rounded-md border border-border px-3 py-2">
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="text-base text-foreground">
          {device.name}
        </Text>
        <Text className="text-xs text-muted-foreground">
          {device.current
            ? t("settings.device.current")
            : device.lastSeenAt === null
              ? t("settings.device.neverSeen")
              : t("settings.device.lastSeen", { when: activityTime(device.lastSeenAt, ctx) })}
          {device.phone !== undefined &&
            ` · ${
              device.phone.connected
                ? t("settings.device.phone.connected")
                : t("settings.device.phone.offline", {
                    when: activityTime(device.phone.since, ctx),
                  })
            }`}
        </Text>
        <Problem>
          {state === "failed" ? t("settings.device.revoke.failed", { name: device.name }) : null}
        </Problem>
      </View>
      {state === "failed" ? (
        <Button
          variant="destructive"
          label={t("settings.device.revoke.retry")}
          onPress={props.onRevoke}
        />
      ) : (
        !device.current && (
          <Button
            variant="destructive"
            label={
              state === "pending"
                ? t("settings.device.revoke.pending")
                : t("settings.device.revoke")
            }
            // Names the device, as a row of buttons each saying "Sign out" would not; while
            // pending it says so, as the button shows.
            accessibilityLabel={
              state === "pending"
                ? t("settings.device.revoke.pending")
                : t("settings.device.revoke.named", { name: device.name })
            }
            disabled={state === "pending"}
            onPress={() =>
              confirm({
                title: t("settings.device.revoke.title", { name: device.name }),
                body: t("settings.device.revoke.body", { name: device.name }),
                cancel: t("settings.device.revoke.cancel"),
                confirm: t("settings.device.revoke"),
                onConfirm: props.onRevoke,
              })
            }
          />
        )
      )}
    </View>
  );
}

/**
 * The code to enter on the other device and, when the server can be reached
 * from another device, a QR code of the pairing link for its camera. The link
 * carries `picked` while the offer lists it, else the first origin the offer
 * lists. Under the code, what a sign-in gate in front of the server would do
 * to the QR code.
 */
function PairingCodeShown({
  offer,
  picked,
  onPick,
}: {
  readonly offer: PairingOffer;
  readonly picked: ServerOrigin | null;
  readonly onPick: (origin: ServerOrigin) => void;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const server = qrOrigin(offer, picked);
  return (
    <View accessibilityLiveRegion="polite" className="gap-3">
      <Quiet>
        {server === null ? t("settings.pair.instructions") : t("settings.pair.scanOrEnter")}
      </Quiet>
      {server !== null && (
        <PairingQr
          text={encodeLink({ server, code: offer.code })}
          label={t("settings.pair.qr", { address: server })}
        />
      )}
      <View className="gap-1">
        <Text selectable face="mono" className="text-lg tracking-wider text-foreground">
          {shownCode(offer.code)}
        </Text>
        <Text className="text-xs text-muted-foreground">
          {t("settings.pair.expires", { time: clockTime(offer.expiresAt, ctx) })}
        </Text>
        {server !== null && (
          <Text className="text-xs text-muted-foreground">{t("settings.pair.gate")}</Text>
        )}
      </View>
      {server !== null && offer.origins.length > 1 && (
        <View accessibilityRole="radiogroup" className="gap-2">
          <Text className="text-sm text-foreground">{t("settings.pair.address")}</Text>
          {offer.origins.map((origin) => (
            <ChoiceRow
              key={origin}
              kind="one"
              label={origin}
              selected={origin === server}
              onPress={() => onPick(origin)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

/** Light modules around the code, as the QR standard asks, so a camera finds its edges. */
const QUIET_ZONE = 4;

/** In px: large enough for a camera at arm's length. */
const QR_SIDE = 192;

/**
 * `text` as a QR code. Black on white in either theme: cameras read a light
 * code on a dark ground poorly, and the quiet zone is part of the image.
 */
function PairingQr({ text, label }: { readonly text: string; readonly label: string }) {
  const { size, path } = useMemo(() => {
    const code = generate(text);
    return { size: code.size, path: toSvgPath(code) };
  }, [text]);
  const side = size + 2 * QUIET_ZONE;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label}>
      <Svg
        width={QR_SIDE}
        height={QR_SIDE}
        viewBox={`${-QUIET_ZONE} ${-QUIET_ZONE} ${side} ${side}`}
      >
        <Rect x={-QUIET_ZONE} y={-QUIET_ZONE} width={side} height={side} fill="#fff" />
        <Path d={path} fill="#000" />
      </Svg>
    </View>
  );
}
