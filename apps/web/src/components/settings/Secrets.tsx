// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import { SecretsSection } from "../secrets/SecretsSection";
import type { SettingsProps } from "./props";
import { useSaveProblem } from "./rows";

/** Settings → Passwords and secrets, and Password Checkup under it. */
export function SecretsPage({
  sub,
  data,
  intents,
}: SettingsProps & {
  readonly sub: Extract<SettingsPlace, { readonly page: "secrets" }>["sub"];
}) {
  const save = data.settingsSaves["leak-detection"];
  const problem = useSaveProblem(save, "passwordLeakDetection");
  const on = data.settings?.passwordLeakDetection;
  return (
    <SecretsSection
      at={sub}
      secrets={{ view: data.secrets, intents: intents.secrets }}
      personLogins={data.personLogins}
      checkup={data.passwordCheckup}
      leakDetection={
        on === undefined
          ? null
          : {
              on,
              saved: save._tag !== "saving",
              readOnly: !data.connected,
              problem,
              onChange: (passwordLeakDetection) =>
                intents.updateSettings({
                  section: "leak-detection",
                  changes: { passwordLeakDetection },
                }),
            }
      }
      addresses={data.addresses}
      cards={data.cards}
      onOpenPlace={intents.showSettingsPlace}
    />
  );
}
