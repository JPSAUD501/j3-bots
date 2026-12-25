// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ConnectorsPlace, skillGroups } from "@j3-bots/client-runtime/presentation";
import { grantText, lastChangeText, skillScopeText } from "@j3-bots/client-runtime/wording";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import { type Bot, type Connector, ConnectorGlyph, type Skill } from "@j3-bots/contracts";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n, usePresentation } from "../../app/context";
import { placeKey } from "../settings/place";
import { SettingsGroup } from "../settings/rows";
import { EmptyLine } from "../ui/empty";
import { Icon } from "../ui/icon";
import { SkeletonRows } from "../ui/skeleton";
import { ConnectorTile, ServerLine } from "./parts";
import { scopeKey, type SkillPlace } from "./Skills";

/** What a row of the list opens: one connector or one skill. */
export type ConnectorsOpened = Exclude<ConnectorsPlace, { readonly _tag: "home" }> | SkillPlace;

/** T3 Code as every list of connectors draws it. */
export const T3_CODE_GLYPH = ConnectorGlyph.make("terminal");
export const T3_CODE_NAME = "T3 Code";

interface HomeProps {
  /** Null until they load. */
  readonly connectors: ReadonlyArray<Connector> | null;
  /** Every bot's skills and each bot's own; null until they load. */
  readonly skills: ReadonlyArray<Skill> | null;
  readonly bots: ReadonlyArray<Bot>;
  readonly onOpen: (opened: ConnectorsOpened) => void;
  /** Where the operator's own T3 Code has a page: its row opens that one, connected or not. */
  readonly onOpenT3Code?: () => void;
}

/**
 * The operator's connectors, each with its status, its bots and who changed
 * it last, then the skills: every bot's, then each bot's own. Bots add both
 * in conversation; with none yet, each says so in one line.
 */
export function ConnectorsHome({ connectors, skills, bots, onOpen, onOpenT3Code }: HomeProps) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const t3Code = connectors?.find((connector) => connector.t3Code === true) ?? null;
  const listed =
    onOpenT3Code === undefined
      ? connectors
      : (connectors?.filter((connector) => connector !== t3Code) ?? null);
  return (
    <>
      <SettingsGroup setting="connectors">
        {listed === null ? (
          <SkeletonRows />
        ) : (
          <>
            {listed.length === 0 && <EmptyLine>{t("connectors.none")}</EmptyLine>}
            <ul className="-mx-2 flex flex-col">
              {listed.map((connector) => (
                <li key={connector.id}>
                  <ConnectorRow
                    connector={connector}
                    bots={bots}
                    place={{
                      page: "connectors",
                      sub: { _tag: "connector", connectorId: connector.id, signIn: false },
                    }}
                    onOpen={() =>
                      onOpen({ _tag: "connector", connectorId: connector.id, signIn: false })
                    }
                  />
                </li>
              ))}
              {onOpenT3Code !== undefined && (
                <li>
                  {t3Code === null ? (
                    <OpenRow place={t3CodePlace} onOpen={onOpenT3Code}>
                      <ConnectorTile name={T3_CODE_NAME} glyph={T3_CODE_GLYPH} />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-medium">{T3_CODE_NAME}</span>
                        <span className="text-xs text-pretty text-muted-foreground">
                          {t("settings.sub.t3code.description")}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t("settings.t3code.notConnected")}
                      </span>
                    </OpenRow>
                  ) : (
                    <ConnectorRow
                      connector={t3Code}
                      bots={bots}
                      place={t3CodePlace}
                      onOpen={onOpenT3Code}
                    />
                  )}
                </li>
              )}
            </ul>
          </>
        )}
      </SettingsGroup>
      <SkillsGroup skills={skills} bots={bots} onOpen={onOpen} />
    </>
  );
}

const t3CodePlace: SettingsPlace = { page: "connectors", sub: { _tag: "t3code" } };

function ConnectorRow({
  connector,
  bots,
  place,
  onOpen,
}: {
  readonly connector: Connector;
  readonly bots: ReadonlyArray<Bot>;
  readonly place: SettingsPlace;
  readonly onOpen: () => void;
}) {
  const ctx = usePresentation();
  return (
    <OpenRow place={place} onOpen={onOpen}>
      <ConnectorTile name={connector.name} glyph={connector.glyph} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{connector.name}</span>
        <ServerLine connector={connector} />
      </span>
      <span className="flex shrink-0 flex-col items-end text-xs text-muted-foreground">
        <span>{grantText(connector.grant, bots, ctx.i18n)}</span>
        {connector.lastChange !== null && (
          <span>{lastChangeText(connector.lastChange, bots, ctx)}</span>
        )}
      </span>
    </OpenRow>
  );
}

function SkillsGroup({ skills, bots, onOpen }: Pick<HomeProps, "skills" | "bots" | "onOpen">) {
  const ctx = usePresentation();
  const { t } = useI18n();
  const groups = skills === null ? null : skillGroups(skills, bots);
  return (
    <SettingsGroup setting="skills">
      {groups === null ? (
        <SkeletonRows count={2} />
      ) : groups.length === 0 ? (
        <EmptyLine>{t("skills.none")}</EmptyLine>
      ) : (
        groups.map((group) => (
          <div key={scopeKey(group.scope)}>
            <h4 className="pt-1 text-xs text-muted-foreground">
              {skillScopeText(group.scope, bots, ctx.i18n)}
            </h4>
            <ul className="-mx-2 flex flex-col">
              {group.skills.map((skill) => {
                const opened: SkillPlace = { _tag: "skill", scope: skill.scope, name: skill.name };
                return (
                  <li key={skill.name}>
                    <OpenRow
                      place={{ page: "connectors", sub: opened }}
                      onOpen={() => onOpen(opened)}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-mono text-sm">{skill.name}</span>
                        <span className="line-clamp-2 text-sm text-muted-foreground">
                          {skill.description}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {lastChangeText(skill.lastChange, bots, ctx)}
                      </span>
                    </OpenRow>
                  </li>
                );
              })}
            </ul>
          </div>
        ))
      )}
    </SettingsGroup>
  );
}

/** A row that opens a page, which takes focus back when that page is left. */
function OpenRow({
  place,
  onOpen,
  children,
}: {
  readonly place: SettingsPlace;
  readonly onOpen: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-place={placeKey(place)}
      onClick={onOpen}
      className="pressable pressable-row flex w-full min-w-0 items-center gap-3 rounded-md px-2 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
    >
      {children}
      <Icon icon={ChevronRightIcon} className="text-muted-foreground rtl:-scale-x-100" />
    </button>
  );
}
