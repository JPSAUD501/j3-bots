// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bot,
  type BrowserHostStatus,
  type Connector,
  type ConnectorId,
  type MemoryFile,
  type MemoryPath,
  type TelegramSummary,
} from "@j3-bots/contracts";
import {
  ChevronRightIcon,
  CpuIcon,
  FileTextIcon,
  GlobeIcon,
  NotebookTextIcon,
  type LucideIcon,
  RotateCcwIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";
import type { ReactNode } from "react";
import { BROWSER_SETUP_DOCS, botStop, connectorsOf } from "@j3-bots/client-runtime/presentation";
import { useI18n, usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { ConnectorTile, StatusWord } from "./connectors/parts";
import { RowList } from "./RowList";
import {
  activityTime,
  deleteBotText,
  fileSize,
  memoryFileName,
  permissionModeText,
} from "@j3-bots/client-runtime/wording";
import { DocsLink } from "./DocsLink";
import { Button } from "./ui/button";
import { SkeletonRows } from "./ui/skeleton";
import { Confirm } from "./ui/confirm";
import { Switch } from "./ui/switch";
import { Icon } from "./ui/icon";
import { Apart, DetailsSection, Quiet, rowButton } from "./detailsParts";
import type { BotDetailsIntents } from "./DetailsPanel";

/**
 * A bot's settings, a page of its details: its AI, what it may use (the
 * browser, its connectors, Telegram), its memory, and, apart at the end, a
 * fresh start and Delete.
 */
export function BotSettings({
  bot,
  memory,
  connectors,
  modelName,
  browserHost,
  intents,
  stale,
  telegram,
  telegramSummary,
}: {
  bot: Bot;
  memory: ReadonlyArray<MemoryFile> | null;
  connectors: ReadonlyArray<Connector> | null;
  modelName: string | null;
  browserHost: BrowserHostStatus | null;
  intents: BotDetailsIntents;
  stale: boolean;
  telegram: ReactNode;
  telegramSummary: TelegramSummary | undefined;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const { name } = bot.profile;
  const mode = permissionModeText(bot.permissionMode, i18n);
  const stop = botStop(bot);
  const { editProfile } = intents;
  // Both change in the bot's form, which opens at its model.
  const openAi = editProfile === undefined ? undefined : () => editProfile("model");
  return (
    <>
      <DetailsSection title={t("details.ai")}>
        <dl className="-mx-2 flex flex-col">
          <SettingRow icon={CpuIcon} term={t("details.runsOn")} onOpen={openAi}>
            <dd className="text-sm">{modelName ?? t("details.modelUnavailable")}</dd>
          </SettingRow>
          <SettingRow icon={ShieldCheckIcon} term={t("details.permissionMode")} onOpen={openAi}>
            <dd className="text-sm">{mode.name}</dd>
            <dd className="text-xs text-muted-foreground">{mode.description}</dd>
          </SettingRow>
        </dl>
      </DetailsSection>

      <DetailsSection title={t("details.canUse")}>
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-3">
            <Icon icon={GlobeIcon} className="mt-0.5 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <label htmlFor={`${bot.id}-browser`} className="block text-sm">
                {t("details.browser.use")}
              </label>
              <p className="text-xs text-muted-foreground">{t("details.browser.hint", { name })}</p>
              {bot.browser && stop !== "hidden" && (
                <p className="text-xs text-muted-foreground">
                  {t("details.browser.offStops", { name })}
                </p>
              )}
              {bot.browser && browserHost?._tag === "setup-required" && (
                <p className="mt-1 text-xs text-blocked">
                  {t("details.browser.setup")}{" "}
                  <DocsLink href={BROWSER_SETUP_DOCS}>{t("details.browser.howToFix")}</DocsLink>
                </p>
              )}
            </div>
            <Switch
              id={`${bot.id}-browser`}
              checked={bot.browser}
              disabled={stale}
              onCheckedChange={intents.setBrowser}
            />
          </div>
          {connectors === null ? (
            <SkeletonRows count={1} />
          ) : (
            <BotConnectors
              connectors={connectorsOf(connectors, bot.id)}
              name={name}
              onOpen={intents.openConnectors}
            />
          )}
        </div>
      </DetailsSection>

      {telegram !== undefined && (
        <DetailsSection title={t("telegram.name")}>{telegram}</DetailsSection>
      )}

      <DetailsSection title={t("details.memory")}>
        {memory === null ? (
          <SkeletonRows count={1} />
        ) : (
          <MemoryList
            files={memory}
            onOpen={intents.openMemoryFile}
            empty={t("details.noMemory", { name })}
          />
        )}
      </DetailsSection>

      <Apart>
        <h3 className="text-xs font-medium text-muted-foreground">{t("details.workingContext")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("details.freshStartHint", { name })} {t("details.freshStartStops", { name })}
        </p>
        <Confirm
          trigger={<Button size="sm" />}
          title={t("details.freshStart.title", { name })}
          body={t("details.freshStart.body", { name })}
          cancel={t("details.freshStart.cancel")}
          confirm={t("details.freshStart")}
          onConfirm={intents.freshStart}
        >
          <Icon icon={RotateCcwIcon} size="sm" />
          {t("details.freshStart")}
        </Confirm>
      </Apart>

      {/* Last and on its own, so the one action that cannot be undone is never next to another. */}
      <Apart>
        <DeleteBot
          name={name}
          body={deleteBotText({ bot, telegram: telegramSummary }, i18n)}
          onDelete={intents.deleteBot}
        />
      </Apart>
    </>
  );
}

/**
 * One of a bot's settings: its icon, what it is (for a screen reader) and its
 * value; a row that opens where it changes, where it can be changed here.
 */
function SettingRow({
  icon,
  term,
  onOpen,
  children,
}: {
  icon: LucideIcon;
  term: string;
  onOpen: (() => void) | undefined;
  children: ReactNode;
}) {
  const body = (
    <>
      <Icon icon={icon} className="mt-0.5 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <dt className="sr-only">{term}</dt>
        {children}
      </div>
    </>
  );
  return onOpen === undefined ? (
    <div className="flex items-start gap-3 px-2 py-2">{body}</div>
  ) : (
    <div>
      <button type="button" onClick={onOpen} className={cn(rowButton, "items-start")}>
        {body}
        <Icon icon={ChevronRightIcon} className="mt-0.5 text-muted-foreground" />
      </button>
    </div>
  );
}

/**
 * The connectors the bot may use, each with its status, opening its page;
 * then the connectors screen, where the operator looks after them.
 */
function BotConnectors({
  connectors,
  name,
  onOpen,
}: {
  connectors: ReadonlyArray<Connector>;
  name: string;
  onOpen: (connectorId: ConnectorId | null) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="appear flex flex-col gap-2">
      <RowList
        items={connectors}
        keyOf={(connector) => connector.id}
        className="-mx-2"
        empty={<Quiet>{t("details.noConnectors", { name })}</Quiet>}
      >
        {(connector) => (
          <button type="button" className={rowButton} onClick={() => onOpen(connector.id)}>
            <ConnectorTile name={connector.name} glyph={connector.glyph} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm font-medium">{connector.name}</span>
              <StatusWord connector={connector} />
            </span>
          </button>
        )}
      </RowList>
      <Button size="sm" className="self-start" onClick={() => onOpen(null)}>
        {t("details.connectors.manage")}
      </Button>
    </div>
  );
}

/**
 * Deleting a bot asks first, naming what goes and what stays; the intent is
 * emitted only once the operator confirms. Cancel is where focus starts.
 */
function DeleteBot({ name, body, onDelete }: { name: string; body: string; onDelete: () => void }) {
  const { t } = useI18n();
  return (
    <Confirm
      trigger={<Button size="sm" variant="destructive-outline" />}
      title={t("details.delete.title", { name })}
      body={body}
      cancel={t("details.delete.cancel", { name })}
      confirm={t("details.delete", { name })}
      onConfirm={onDelete}
    >
      <Icon icon={Trash2Icon} size="sm" />
      {t("details.delete", { name })}
    </Confirm>
  );
}

function MemoryList({
  files,
  onOpen,
  empty,
}: {
  files: ReadonlyArray<MemoryFile>;
  onOpen: (path: MemoryPath) => void;
  empty: string;
}) {
  const ctx = usePresentation();
  return (
    <RowList
      items={files}
      keyOf={(file) => file.path}
      className="appear -mx-2"
      empty={<Quiet>{empty}</Quiet>}
    >
      {(file) => (
        <button
          type="button"
          onClick={() => onOpen(file.path)}
          className={cn(rowButton, "items-center")}
        >
          {file.path === "profile.md" ? (
            <Icon icon={NotebookTextIcon} className="text-muted-foreground" />
          ) : (
            <Icon icon={FileTextIcon} className="text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate text-sm">
            {memoryFileName(file.path, ctx.i18n)}
          </span>
          <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
            {ctx.i18n.t("memory.sizeAndDate", {
              size: fileSize(file.size, ctx.i18n.locale),
              time: activityTime(file.updatedAt, ctx),
            })}
          </span>
          <Icon icon={ChevronRightIcon} size="sm" className="text-muted-foreground" />
        </button>
      )}
    </RowList>
  );
}
