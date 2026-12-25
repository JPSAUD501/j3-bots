// SPDX-License-Identifier: AGPL-3.0-or-later
import { usageDataSwitch } from "@j3-bots/client-runtime/presentation";
import { useJ3Client, useReadable, useSettings } from "@j3-bots/client-runtime/react";
import { Quiet, Section } from "../components/form.tsx";
import { useI18n } from "../i18n.ts";
import { ChannelRow, PhoneUpdatePanel, ServerUpdatePanel } from "../update/UpdatePanels.tsx";
import { WhatsNewSection } from "../update/WhatsNew.tsx";
import { DiagnosticsRow } from "./Diagnostics.tsx";
import { SettingAnchor } from "./found.tsx";
import { SettingSection } from "./rows.tsx";
import { LicensesRow } from "./Licenses.tsx";
import { UsageDataRow } from "./UsageData.tsx";

/**
 * The versions the server and this app run, and their updates: the server's,
 * which this phone starts and follows, then the app's own, and the way to the
 * channel both follow. Then privacy, as far as the server offers it, What's
 * new, and the way to the licenses last.
 */
export function AboutSection({ connected }: { readonly connected: boolean }) {
  return (
    <>
      <SettingSection setting="serverVersion">
        <ServerUpdatePanel place="settings" />
      </SettingSection>
      <SettingSection setting="appVersion">
        <PhoneUpdatePanel place="settings" />
      </SettingSection>
      <ChannelRow />
      <PrivacySection connected={connected} />
      <WhatsNewSection />
      <Section>
        <LicensesRow />
      </Section>
    </>
  );
}

/**
 * What leaves the server about how it runs, together: the switch for usage
 * data, which it sends on its own, and the diagnostics zip, which the
 * operator sends where they choose. Each where the server offers it.
 */
function PrivacySection({ connected }: { readonly connected: boolean }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const server = useReadable(client.server);
  const settings = useSettings();
  const usageData = usageDataSwitch(settings._tag === "ready" ? settings.value : null);
  const diagnostics = server?.diagnostics !== undefined;
  if (usageData === null && !diagnostics) return null;
  return (
    <Section title={t("about.privacy")}>
      {usageData !== null && <UsageDataRow view={usageData} connected={connected} />}
      {usageData !== null && !connected && <Quiet>{t("settings.save.offline")}</Quiet>}
      {diagnostics && (
        <SettingAnchor setting="diagnostics">
          <DiagnosticsRow />
        </SettingAnchor>
      )}
    </Section>
  );
}
