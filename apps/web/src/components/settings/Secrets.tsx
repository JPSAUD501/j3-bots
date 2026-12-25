// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import type { Secret } from "@j3-bots/contracts";
import { type Checkup, detectsLeaks, type LeakDetection, useCheckup } from "../secrets/Checkup";
import { SecretsSection } from "../secrets/SecretsSection";
import { useOffered } from "./offered";
import type { SettingsData, SettingsProps } from "./props";
import { useSaveProblem } from "./rows";

/** The switch for leak checks and whether the server has it; null from a server that has none. */
const leakChecks = ({
  settings,
  settingsSaves,
}: SettingsData): Pick<LeakDetection, "on" | "saved"> | null => {
  const on = settings?.passwordLeakDetection;
  return on === undefined ? null : { on, saved: settingsSaves["leak-detection"]._tag !== "saving" };
};

/** Password Checkup as Settings keeps it while the secrets, or one of them, show (`on`). */
export const usePasswordCheckup = ({ data, intents }: SettingsProps, on: boolean): Checkup =>
  useCheckup({ view: data.secrets, intents: intents.secrets }, on, detectsLeaks(leakChecks(data)));

/** Settings → Passwords and secrets, and what opens under it: one of them, a new one, Password Checkup. */
export function SecretsPage({
  sub,
  data,
  intents,
  checkup,
  onRemove,
}: SettingsProps & {
  readonly sub: Extract<SettingsPlace, { readonly page: "secrets" }>["sub"];
  readonly checkup: Checkup;
  readonly onRemove: (secret: Secret) => void;
}) {
  const problem = useSaveProblem(data.settingsSaves["leak-detection"], "passwordLeakDetection");
  const checks = leakChecks(data);
  const checkupOffered = useOffered("passwordCheckup");
  return (
    <SecretsSection
      sub={sub}
      secrets={{ view: data.secrets, intents: intents.secrets }}
      personLogins={data.personLogins}
      checkup={checkupOffered ? checkup : null}
      leakDetection={
        checks === null
          ? null
          : {
              ...checks,
              readOnly: !data.connected,
              problem,
              onChange: (passwordLeakDetection) =>
                void intents.updateSettings({
                  section: "leak-detection",
                  changes: { passwordLeakDetection },
                }),
            }
      }
      addresses={data.addresses}
      cards={data.cards}
      onOpenPlace={intents.showSettingsPlace}
      onRemove={onRemove}
    />
  );
}
