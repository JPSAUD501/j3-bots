// SPDX-License-Identifier: AGPL-3.0-or-later
import { activityTime } from "@j3-bots/client-runtime/wording";
import type { KeyWith } from "@j3-bots/i18n";
import * as DateTime from "effect/DateTime";
import { Platform, View } from "react-native";
import { Problem, Quiet, Section, SwitchRow } from "../components/form.tsx";
import { type PhoneLink, usePhoneLink } from "../platform/phoneLink.ts";
import { PhoneAbilitiesSection } from "./PhoneAbilities.tsx";
import { usePresentation } from "../presentation.tsx";
import { Button } from "../ui.tsx";

/**
 * The extra step a maker's own battery saver asks for, which Android's
 * exemption does not cover, for the makers known to end the link anyway.
 */
const makerStep = (): KeyWith | null => {
  if (Platform.OS !== "android") return null;
  const maker = Platform.constants.Manufacturer.toLowerCase();
  if (maker.includes("samsung")) return "phone.battery.samsung";
  if (["xiaomi", "redmi", "poco"].some((name) => maker.includes(name))) {
    return "phone.battery.xiaomi";
  }
  if (maker.includes("motorola")) return "phone.battery.motorola";
  return null;
};

/**
 * The Celular page: the switch that keeps this phone connected to its
 * server, which brings it notifications, with where the connection stands;
 * once on, what bots can use over it, and what Android still needs for
 * notifications to arrive: notifications allowed, and the app left out of
 * battery optimization.
 */
export function PhoneLinkSection() {
  const link = usePhoneLink();
  if (link === null) return null;
  return <PhoneLinkForm link={link} />;
}

function PhoneLinkForm({ link }: { readonly link: PhoneLink }) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const { status } = link;
  const step = makerStep();
  return (
    <>
      <Section open>
        <SwitchRow
          label={t("phone.link.switch")}
          hint={t("phone.link.switch.hint")}
          value={status.on}
          onChange={(on) => (on ? link.turnOn() : link.turnOff())}
        />
        {status.status === "unreadable" ? (
          <View className="items-start gap-1.5">
            <Quiet>{t("phone.link.status.unreadable")}</Quiet>
            <Button label={t("phone.link.reconnect")} onPress={link.turnOn} />
          </View>
        ) : (
          status.on && (
            <Quiet>
              {status.status === "connected" && status.since !== null
                ? t("phone.link.status.connected", {
                    when: activityTime(DateTime.makeUnsafe(status.since), ctx),
                  })
                : t("phone.link.status.connecting")}
            </Quiet>
          )
        )}
        <Problem>{link.failed ? t("phone.link.failed") : null}</Problem>
      </Section>
      {status.on && status.status !== "unreadable" && <PhoneAbilitiesSection />}
      {status.on && link.notifications !== "granted" && (
        <Section open title={t("phone.notifications.title")}>
          <View className="items-start gap-1.5">
            <Quiet>{t("phone.notifications.off")}</Quiet>
            <Button label={t("phone.notifications.allow")} onPress={link.allowNotifications} />
          </View>
        </Section>
      )}
      {status.on && (!link.batteryExempt || step !== null) && (
        <Section open title={t("phone.battery.title")}>
          <View className="items-start gap-1.5">
            {!link.batteryExempt && (
              <>
                <Quiet>{t("phone.battery.hint")}</Quiet>
                <Button label={t("phone.battery.allow")} onPress={link.exemptFromBattery} />
              </>
            )}
            {/* The maker's own saver ends the link even with Android's exemption. */}
            {step !== null && <Quiet>{t(step)}</Quiet>}
          </View>
        </Section>
      )}
    </>
  );
}
