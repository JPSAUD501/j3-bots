// SPDX-License-Identifier: AGPL-3.0-or-later
import { telegramChatUrl, telegramPlace } from "@j3-bots/client-runtime/presentation";
import type { Bot, TelegramBot, TelegramStatus } from "@j3-bots/contracts";
import {
  BanIcon,
  CircleAlertIcon,
  type LucideIcon,
  MessagesSquareIcon,
  UnlinkIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import type { TelegramIntents } from "../../shell/data";
import { PairingQr } from "../PairingQr";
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
import { Icon } from "../ui/icon";

interface TelegramDetailsProps {
  readonly bot: Bot;
  /** Null until it loads. */
  readonly status: TelegramStatus | null;
  readonly intents: TelegramIntents;
  /** Opens Settings at its Telegram page. */
  readonly onSetUp: () => void;
  /** Opens the bot's Telegram conversation's history. */
  readonly onSee: () => void;
}

/**
 * Where a bot stands with Telegram, in its details, always there while the
 * server has Telegram, with the one step that moves it on (`telegramPlace`):
 * set Telegram up, link the account, put the bot on Telegram (through the hub,
 * or with a token the person made), confirm it in Telegram, or, once it is
 * there, see the conversation, open it in Telegram or take the bot off. A
 * stopped bot says why, with its way back where there is one.
 */
export function TelegramDetails({ bot, status, intents, onSetUp, onSee }: TelegramDetailsProps) {
  const { t } = useI18n();
  const { name } = bot.profile;
  const [link, setLink] = useHeldLink();
  const action = useTelegramAction();
  if (status === null) return <SkeletonRows count={1} />;
  const place = telegramPlace(status, bot.id);
  switch (place._tag) {
    case "not-set-up":
      return (
        <Place icon={MessagesSquareIcon} text={t("telegram.details.notSetUp")}>
          <Button size="sm" onClick={onSetUp}>
            {t("telegram.details.setUp")}
          </Button>
        </Place>
      );
    case "not-linked":
      return (
        <Place
          icon={MessagesSquareIcon}
          text={t("telegram.details.notLinked")}
          hint={link === null ? undefined : t("telegram.settings.linkHelp")}
          failed={action.failed}
        >
          {link === null ? (
            <Button
              size="sm"
              aria-disabled={action.busy}
              onClick={() => action.run(intents.startLink, setLink)}
            >
              {t("telegram.details.link")}
            </Button>
          ) : (
            <TelegramLinkButton href={link.url} variant="primary">
              {t("telegram.settings.linkOpen")}
            </TelegramLinkButton>
          )}
        </Place>
      );
    case "not-on":
      return place.managed ? (
        <Place
          icon={MessagesSquareIcon}
          text={t("telegram.details.notOn", { name })}
          failed={action.failed}
        >
          <Button
            size="sm"
            variant="primary"
            aria-disabled={action.busy}
            onClick={() => action.run(() => intents.addBot(bot.id), setLink)}
          >
            {t("telegram.details.add", { name })}
          </Button>
        </Place>
      ) : (
        <Place icon={MessagesSquareIcon} text={t("telegram.details.unmanaged", { name })}>
          <TokenField onSave={(token) => intents.setBotToken(bot.id, token)} />
        </Place>
      );
    case "creating":
      return (
        <Place
          icon={MessagesSquareIcon}
          text={t("telegram.details.creating")}
          failed={action.failed}
        >
          {link === null ? (
            // The link went with the page it was made on, or expired: a new one opens the same step.
            <Button
              size="sm"
              aria-disabled={action.busy}
              onClick={() => action.run(() => intents.addBot(bot.id), setLink)}
            >
              {t("telegram.details.openAgain")}
            </Button>
          ) : (
            <>
              {/* Telegram's window for a new bot, for Telegram on the phone where a mouse points. */}
              <PairingQr
                text={link.url}
                label={t("telegram.linkQr")}
                className="size-32 pointer-coarse:hidden"
              />
              <TelegramLinkButton href={link.url} variant="primary">
                {t("telegram.settings.linkOpen")}
              </TelegramLinkButton>
            </>
          )}
        </Place>
      );
    case "on":
      return <OnTelegram bot={bot} telegram={place.bot} intents={intents} onSee={onSee} />;
  }
}

/** A bot on Telegram: how it is doing there, its way back when it stopped, and taking it off. */
function OnTelegram({
  bot,
  telegram,
  intents,
  onSee,
}: {
  readonly bot: Bot;
  readonly telegram: TelegramBot;
  readonly intents: TelegramIntents;
  readonly onSee: () => void;
}) {
  const { t } = useI18n();
  const { name } = bot.profile;
  const chat = telegramChatUrl(telegram.username);
  const reconnect = useTelegramAction();
  const remove = useTelegramAction();
  const see = (
    // Marked for the way back from the conversation, which gives it the focus again.
    <Button size="sm" data-place="telegram" onClick={onSee}>
      {t("telegram.details.see")}
    </Button>
  );
  const open = (
    <TelegramLinkButton href={chat}>{t("telegram.history.openInTelegram")}</TelegramLinkButton>
  );
  const state: ReactNode = telegram.blocked ? (
    <Place icon={BanIcon} tone="blocked" text={t("telegram.details.blocked")}>
      {see}
      {open}
    </Place>
  ) : telegram.state === "token-revoked" ? (
    telegram.managed ? (
      <Place
        icon={UnlinkIcon}
        tone="blocked"
        text={t("telegram.details.revokedManaged")}
        failed={reconnect.failed}
      >
        <Button
          size="sm"
          variant="primary"
          aria-disabled={reconnect.busy}
          onClick={() => reconnect.run(() => intents.reconnectBot(bot.id))}
        >
          {t("telegram.details.reconnect")}
        </Button>
        {see}
      </Place>
    ) : (
      <Place icon={UnlinkIcon} tone="blocked" text={t("telegram.details.revokedOwn")}>
        <TokenField onSave={(token) => intents.setBotToken(bot.id, token)} />
        <div>{see}</div>
      </Place>
    )
  ) : telegram.state === "conflict" ? (
    <Place icon={CircleAlertIcon} tone="blocked" text={t("telegram.details.conflict")}>
      {see}
      {open}
    </Place>
  ) : telegram.state === "unreachable" ? (
    <Place icon={CircleAlertIcon} tone="waiting" text={t("telegram.details.unreachable")}>
      {see}
      {open}
    </Place>
  ) : (
    <Place
      icon={MessagesSquareIcon}
      text={t("telegram.details.on", { username: telegram.username })}
    >
      {see}
      {open}
    </Place>
  );
  return (
    <div className="flex flex-col gap-3">
      {state}
      <div className="flex flex-col items-start gap-1">
        <Confirm
          trigger={
            <Button variant="ghost-muted" size="sm" className="-ms-3" aria-disabled={remove.busy} />
          }
          busy={remove.busy}
          title={t("telegram.details.removeTitle", { name })}
          body={t(
            telegram.managed
              ? "telegram.details.removeConfirm"
              : "telegram.details.removeConfirmOwn",
            { name, username: telegram.username },
          )}
          cancel={t("telegram.cancel")}
          confirm={t("telegram.details.remove")}
          onConfirm={() => remove.run(() => intents.removeBot(bot.id))}
        >
          {t("telegram.details.remove")}
        </Confirm>
        {remove.failed && <FailedLine />}
      </div>
    </div>
  );
}

const tones = {
  plain: "bg-muted text-muted-foreground",
  blocked: "bg-blocked-surface text-blocked",
  waiting: "bg-waiting-surface text-waiting",
} as const;

/** One place a bot can stand with Telegram: its icon and what it says, then what moves it on. */
function Place({
  icon,
  tone = "plain",
  text,
  hint,
  failed = false,
  children,
}: {
  readonly icon: LucideIcon;
  readonly tone?: keyof typeof tones;
  readonly text: string;
  readonly hint?: string | undefined;
  readonly failed?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="appear flex items-start gap-3">
      <span
        className={cn("flex size-8 shrink-0 items-center justify-center rounded-md", tones[tone])}
      >
        <Icon icon={icon} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.5">
          <p className="text-sm text-pretty">{text}</p>
          {hint !== undefined && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">{children}</div>
        {failed && <FailedLine />}
      </div>
    </div>
  );
}
