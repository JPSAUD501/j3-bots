// SPDX-License-Identifier: AGPL-3.0-or-later
import { telegramChatUrl } from "@j3-bots/client-runtime/presentation";
import type {
  TelegramAccount,
  TelegramAccountState,
  TelegramBot,
  TelegramHub,
  TelegramStatus,
} from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import { useState } from "react";
import { useBots, useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import type { TelegramIntents } from "../../shell/data";
import { FaceOf } from "../avatar/FaceOf";
import { Section } from "../SettingsSection";
import { Button } from "../ui/button";
import { Confirm } from "../ui/confirm";
import { SkeletonRows } from "../ui/skeleton";
import {
  FailedLine,
  TelegramLinkButton,
  TokenField,
  useHeldLink,
  useTelegramAction,
} from "./parts";

const states: Record<TelegramAccountState, KeyWith> = {
  active: "telegram.state.active",
  "token-revoked": "telegram.state.tokenRevoked",
  conflict: "telegram.state.conflict",
  unreachable: "telegram.state.unreachable",
};

/**
 * Settings → Telegram: the hub, the bot of the person's own that links their
 * account and creates their bots' Telegram bots; the account it links; the
 * bots on Telegram and how each is doing, and the address Telegram opens
 * their panels and apps from, or why it can't; and turning it all off.
 */
export function TelegramSettings({
  status,
  intents,
}: {
  /** Null until it loads. */
  readonly status: TelegramStatus | null;
  readonly intents: TelegramIntents;
}) {
  const { t } = useI18n();
  if (status === null) return <SkeletonRows count={3} />;
  const { hub, account, bots, miniApps } = status;
  return (
    <>
      <Section title={t("telegram.settings.hub")}>
        {hub === null ? (
          <>
            <p className="text-sm text-pretty text-muted-foreground">
              {t("telegram.settings.hubHelp")}
            </p>
            <TokenField onSave={intents.setHub} />
          </>
        ) : (
          <Hub hub={hub} intents={intents} />
        )}
      </Section>
      {hub !== null && (
        <Section title={t("telegram.settings.account")}>
          {account === null ? (
            <LinkAccount intents={intents} />
          ) : (
            <Linked account={account} intents={intents} />
          )}
        </Section>
      )}
      {(hub !== null || bots.length > 0) && (
        <Section title={t("telegram.settings.bots")}>
          {bots.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("telegram.settings.noBots")}</p>
          ) : (
            <ul className="-mx-2 flex flex-col">
              {bots.map((bot) => (
                <BotRow key={bot.botId} bot={bot} />
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-pretty text-muted-foreground">
            {t(miniApps ? "telegram.settings.miniApps" : "telegram.settings.noMiniApps")}
          </p>
        </Section>
      )}
      {(hub !== null || bots.length > 0) && (
        <Section apart>
          <TurnOff intents={intents} />
        </Section>
      )}
    </>
  );
}

/** The hub: its @, whether it creates bots, and putting another one in its place. */
function Hub({ hub, intents }: { readonly hub: TelegramHub; readonly intents: TelegramIntents }) {
  const { t } = useI18n();
  const [replacing, setReplacing] = useState(false);
  const stopped = hub.state !== "active";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <a
            href={telegramChatUrl(hub.username)}
            target="_blank"
            rel="noreferrer"
            className="font-medium underline-offset-2 hover:underline"
          >
            {t("telegram.settings.hubIs", { username: hub.username })}
          </a>
          <span className={cn("text-xs", stopped ? "text-blocked" : "text-muted-foreground")}>
            {t(states[hub.state])}
          </span>
        </p>
        <p className="text-xs text-pretty text-muted-foreground">
          {hub.canManageBots ? t("telegram.settings.managed") : t("telegram.settings.unmanaged")}
        </p>
      </div>
      {replacing ? (
        <>
          <p className="text-sm text-pretty text-muted-foreground">
            {t("telegram.settings.hubHelp")}
          </p>
          <TokenField onSave={intents.setHub} onSaved={() => setReplacing(false)} />
          <div>
            <Button
              variant="ghost-muted"
              size="sm"
              className="-ms-3"
              onClick={() => setReplacing(false)}
            >
              {t("telegram.cancel")}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button size="sm" onClick={() => setReplacing(true)}>
            {t("telegram.settings.replaceHub")}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Linking the account: a one-time link to the hub's chat, made on request and
 * opened from a button of its own, since a new tab opened after a wait is one
 * a browser blocks.
 */
function LinkAccount({ intents }: { readonly intents: TelegramIntents }) {
  const { t } = useI18n();
  const [link, setLink] = useHeldLink();
  const { busy, failed, run } = useTelegramAction();
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-pretty text-muted-foreground">{t("telegram.settings.linkHelp")}</p>
      {link === null ? (
        <Button
          size="sm"
          variant="primary"
          aria-disabled={busy}
          onClick={() => run(intents.startLink, setLink)}
        >
          {t("telegram.settings.link")}
        </Button>
      ) : (
        <TelegramLinkButton href={link.url} variant="primary">
          {t("telegram.settings.linkOpen")}
        </TelegramLinkButton>
      )}
      {failed && <FailedLine />}
    </div>
  );
}

/** The linked account, by name, and unlinking it, which stops every bot answering there. */
function Linked({
  account,
  intents,
}: {
  readonly account: TelegramAccount;
  readonly intents: TelegramIntents;
}) {
  const { t } = useI18n();
  const { busy, failed, run } = useTelegramAction();
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm">
        {account.username === null
          ? t("telegram.settings.linkedAs", { name: account.name })
          : t("telegram.settings.linkedAsUsername", {
              name: account.name,
              username: account.username,
            })}
      </p>
      <Confirm
        trigger={<Button size="sm" aria-disabled={busy} />}
        busy={busy}
        title={t("telegram.settings.unlinkTitle")}
        body={t("telegram.settings.unlinkConfirm")}
        cancel={t("telegram.cancel")}
        confirm={t("telegram.settings.unlink")}
        onConfirm={() => run(intents.unlink)}
      >
        {t("telegram.settings.unlink")}
      </Confirm>
      {failed && <FailedLine />}
    </div>
  );
}

/** A bot on Telegram: its face and name, its Telegram bot's @, and how that is doing. */
function BotRow({ bot }: { readonly bot: TelegramBot }) {
  const { t } = useI18n();
  const name = useBots().get(bot.botId)?.profile.name ?? t("bot.unknown");
  const stopped = bot.blocked || bot.state !== "active";
  return (
    <li className="flex items-center gap-3 rounded-md px-2 py-2 [--avatar-cutout:var(--background)]">
      <FaceOf botId={bot.botId} size={28} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{name}</span>
        <a
          href={telegramChatUrl(bot.username)}
          target="_blank"
          rel="noreferrer"
          className="truncate text-xs text-muted-foreground underline-offset-2 hover:underline"
        >
          @{bot.username}
        </a>
      </span>
      <span className={cn("shrink-0 text-xs", stopped ? "text-blocked" : "text-muted-foreground")}>
        {bot.blocked ? t("telegram.state.blocked") : t(states[bot.state])}
      </span>
    </li>
  );
}

/** Turning Telegram off, which forgets the hub, the account and every bot's Telegram bot. */
function TurnOff({ intents }: { readonly intents: TelegramIntents }) {
  const { t } = useI18n();
  const { busy, failed, run } = useTelegramAction();
  return (
    <div className="flex flex-col items-start gap-2">
      <Confirm
        trigger={<Button size="sm" variant="destructive-outline" aria-disabled={busy} />}
        busy={busy}
        title={t("telegram.settings.turnOffTitle")}
        body={t("telegram.settings.turnOffConfirm")}
        cancel={t("telegram.cancel")}
        confirm={t("telegram.settings.turnOff")}
        onConfirm={() => run(intents.disconnect)}
      >
        {t("telegram.settings.turnOff")}
      </Confirm>
      {failed && <FailedLine />}
    </div>
  );
}
