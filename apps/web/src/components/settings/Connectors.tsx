// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import { isLoopbackHost, type Skill } from "@j3-bots/contracts";
import { useI18n } from "../../app/context";
import { ConnectorPage } from "../connectors/ConnectorPage";
import { ConnectorsHome } from "../connectors/ConnectorsHome";
import { skillAt, SkillPage } from "../connectors/Skills";
import { T3CodeSection } from "../T3CodeSettings";
import type { SettingsProps } from "./props";

/** Where the page is: its list, or what one of its rows opened. */
type ConnectorsSub = Extract<SettingsPlace, { readonly page: "connectors" }>["sub"];

/**
 * Settings → Connectors and skills: what the bots can use, each on a page of
 * its own one level down, as the operator's own T3 Code has.
 */
export function ConnectorsPage({
  sub,
  data,
  intents,
  onRemoveSkill,
}: SettingsProps & {
  readonly sub: ConnectorsSub;
  /** Asks before a skill goes, from what stays once its page went with it. */
  readonly onRemoveSkill: (skill: Skill) => void;
}) {
  const { t } = useI18n();
  const { connectors, skills, connected } = data;
  const bots = (data.roster ?? []).flatMap((item) => (item._tag === "bot" ? [item.bot] : []));
  const show = (next: ConnectorsSub) =>
    intents.showSettingsPlace({ page: "connectors", sub: next });
  switch (sub?._tag) {
    case undefined:
      return (
        <>
          {!connected && (
            <p className="text-xs text-muted-foreground">{t("connection.changes.offline")}</p>
          )}
          <ConnectorsHome
            connectors={connectors}
            skills={skills}
            bots={bots}
            onOpen={show}
            onOpenT3Code={() => show({ _tag: "t3code" })}
          />
        </>
      );
    case "t3code":
      return (
        <T3CodeSection
          connectors={connectors}
          connected={connected}
          // The desktop app running the bots, or a page opened at a loopback
          // address: a T3 Code found there is approved in a page that opens
          // only on that computer.
          onBotsComputer={
            intents.local !== undefined || isLoopbackHost(new URL(window.location.href))
          }
          intents={intents.connectorActions}
          onChooseBots={({ id }) => show({ _tag: "connector", connectorId: id, signIn: false })}
        />
      );
    case "connector":
      return (
        <ConnectorPage
          connector={connectors?.find(({ id }) => id === sub.connectorId) ?? null}
          loading={connectors === null}
          stale={data.connectorsStale}
          signInOnOpen={sub.signIn}
          bots={bots}
          connected={connected}
          intents={intents.connectorActions}
          onRemoved={() => show(null)}
        />
      );
    case "skill": {
      const skill = skillAt(skills, sub);
      return (
        <SkillPage
          skill={skill}
          loading={skills === null}
          bots={bots}
          connected={connected}
          intents={intents.skillActions}
          onRemove={() => {
            if (skill !== null) onRemoveSkill(skill);
          }}
        />
      );
    }
  }
}
