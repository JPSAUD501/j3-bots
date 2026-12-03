// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BOTFATHER_URL,
  HUB_NAME,
  suggestHubUsername,
  TELEGRAM_SETUP_STEPS,
  type TelegramSetupStep,
} from "@j3-bots/client-runtime/presentation";
import type { TelegramHub } from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import { CheckIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import type { TelegramIntents } from "../../shell/data";
import { PairingQr } from "../PairingQr";
import { Button } from "../ui/button";
import {
  CopyButton,
  FailedLine,
  TelegramLinkButton,
  TokenField,
  useHeldLink,
  useTelegramAction,
} from "./parts";
import { Icon } from "../ui/icon";

const titles: Record<TelegramSetupStep, KeyWith> = {
  create: "telegram.setup.create",
  paste: "telegram.setup.paste",
  link: "telegram.setup.link",
};

/**
 * Setting Telegram up, as three steps with one open at a time: make the hub
 * in BotFather, paste its token, link the account through it. A step that is
 * done folds to its title, and opens again on a press, as to paste another
 * token; the open one is where the person is, as far as the server can tell
 * (`create` until there is a hub, then `link`), until they choose another. A QR code stands beside each link to Telegram where a mouse
 * points, for Telegram on the phone; a touch screen has the link alone.
 */
export function TelegramSetup({
  hub,
  intents,
}: {
  readonly hub: TelegramHub | null;
  readonly intents: TelegramIntents;
}) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState<TelegramSetupStep | null>(null);
  const open = chosen ?? (hub === null ? "create" : "link");
  return (
    <ol className="flex flex-col">
      {TELEGRAM_SETUP_STEPS.map((step, index) => {
        const done = hub !== null && step !== "link";
        const reachable = hub !== null || step !== "link";
        return (
          <Step
            key={step}
            number={index + 1}
            title={t(titles[step])}
            done={done}
            open={open === step}
            onOpen={reachable ? () => setChosen(step) : undefined}
            folded={step === "paste" && hub !== null ? <HubLine hub={hub} /> : undefined}
          >
            {step === "create" && <CreateHub onNext={() => setChosen("paste")} />}
            {step === "paste" && (
              <PasteToken
                intents={intents}
                onSaved={() => setChosen("link")}
                onBack={() => setChosen("create")}
              />
            )}
            {step === "link" && <LinkAccount intents={intents} />}
          </Step>
        );
      })}
    </ol>
  );
}

/** One step: its number, or a check once done, and its title; what it asks, while open. */
function Step({
  number,
  title,
  done,
  open,
  onOpen,
  folded,
  children,
}: {
  readonly number: number;
  readonly title: string;
  readonly done: boolean;
  readonly open: boolean;
  /** Opens it, for a step the person can take now. */
  readonly onOpen: (() => void) | undefined;
  /** What a folded step says under its title. */
  readonly folded?: ReactNode;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const head = (
    <>
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium",
          done
            ? "bg-success/12 text-success"
            : open
              ? "bg-foreground text-background"
              : "bg-muted text-muted-foreground",
        )}
      >
        {done ? (
          <>
            <Icon icon={CheckIcon} size="sm" />
            <span className="sr-only">{t("telegram.setup.done")}</span>
          </>
        ) : (
          number
        )}
      </span>
      <span className={cn("text-sm font-medium", !open && !done && "text-muted-foreground")}>
        {title}
      </span>
    </>
  );
  return (
    <li
      aria-current={open ? "step" : undefined}
      className="flex flex-col gap-1 border-b border-border py-3 first:pt-0 last:border-0 last:pb-0"
    >
      {open || onOpen === undefined ? (
        <div className="flex items-center gap-3">{head}</div>
      ) : (
        <button
          type="button"
          className="-mx-2 flex items-center gap-3 rounded-md px-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onOpen}
        >
          {head}
        </button>
      )}
      {!open && folded !== undefined && <div className="ps-9">{folded}</div>}
      {open && <div className="appear flex flex-col gap-4 ps-9 pt-2">{children}</div>}
    </li>
  );
}

/** The hub, by its @, and whether J3 Bots could turn its Bot Management on. */
function HubLine({ hub }: { readonly hub: TelegramHub }) {
  const { t } = useI18n();
  return (
    <p className="flex flex-col gap-0.5 text-xs text-pretty">
      <span className="text-muted-foreground">
        {t("telegram.settings.hubIs", { username: hub.username })}
      </span>
      <span className={hub.canManageBots ? "text-muted-foreground" : "text-blocked"}>
        {hub.canManageBots ? t("telegram.settings.managed") : t("telegram.settings.unmanaged")}
      </span>
    </p>
  );
}

/**
 * Making the hub: BotFather's link, and its QR code; then what to do there,
 * with a name and a username ready to copy.
 */
function CreateHub({ onNext }: { readonly onNext: () => void }) {
  const { t } = useI18n();
  const [username] = useState(() => suggestHubUsername());
  return (
    <>
      <p className="text-sm text-pretty text-muted-foreground">{t("telegram.setup.createHelp")}</p>
      <div className="flex items-center gap-4">
        <PairingQr
          text={BOTFATHER_URL}
          label={t("telegram.setup.botFatherQr")}
          className="size-28 pointer-coarse:hidden"
        />
        <div className="flex flex-col items-start gap-1.5">
          <TelegramLinkButton href={BOTFATHER_URL} variant="primary">
            {t("telegram.setup.openBotFather")}
          </TelegramLinkButton>
          <p className="text-xs text-muted-foreground pointer-coarse:hidden">
            {t("telegram.setup.scan")}
          </p>
        </div>
      </div>
      <ol className="flex list-decimal flex-col gap-2 ps-4 text-sm marker:text-muted-foreground">
        <li>{t("telegram.setup.sendNewbot")}</li>
        <li className="flex flex-col gap-1.5">
          <span className="text-pretty">{t("telegram.setup.giveNames")}</span>
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-0.5">
            <Suggested label={t("telegram.setup.name")} value={HUB_NAME} />
            <Suggested label={t("telegram.setup.username")} value={username} />
          </dl>
        </li>
        <li>{t("telegram.setup.copyToken")}</li>
      </ol>
      <div>
        <Button size="sm" onClick={onNext}>
          {t("telegram.setup.haveToken")}
        </Button>
      </div>
    </>
  );
}

/** A value suggested for BotFather, with Copy beside it. */
function Suggested({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1">
        <span className="truncate font-mono text-sm">{value}</span>
        <CopyButton text={value} label={`${label}: ${value}`} />
      </dd>
    </>
  );
}

/** Pasting the hub's token, which the server checks and turns Bot Management on with. */
function PasteToken({
  intents,
  onSaved,
  onBack,
}: {
  readonly intents: TelegramIntents;
  readonly onSaved: () => void;
  readonly onBack: () => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <p className="text-sm text-pretty text-muted-foreground">{t("telegram.setup.pasteHelp")}</p>
      <TokenField onSave={intents.setHub} onSaved={onSaved} />
      <div>
        <Button variant="ghost-muted" size="sm" className="-ms-3" onClick={onBack}>
          {t("telegram.setup.back")}
        </Button>
      </div>
    </>
  );
}

/**
 * Linking the account: a one-time link to the hub's chat, made as the step
 * opens and again once it expires, opened from a button of its own (a new
 * tab opened after a wait is one a browser blocks) or from its QR code.
 */
function LinkAccount({ intents }: { readonly intents: TelegramIntents }) {
  const { t } = useI18n();
  const [link, setLink] = useHeldLink();
  const { busy, failed, run } = useTelegramAction();
  // `run` takes nothing while a link is being made, so a render meanwhile asks for no second one.
  useEffect(() => {
    if (link === null && !failed) run(intents.startLink, setLink);
  }, [link, failed, run, intents.startLink, setLink]);
  return (
    <>
      <p className="text-sm text-pretty text-muted-foreground">{t("telegram.settings.linkHelp")}</p>
      {link !== null ? (
        <div className="flex items-center gap-4">
          <PairingQr
            text={link.url}
            label={t("telegram.linkQr")}
            className="size-36 pointer-coarse:hidden"
          />
          <TelegramLinkButton href={link.url} variant="primary">
            {t("telegram.settings.linkOpen")}
          </TelegramLinkButton>
        </div>
      ) : (
        failed && (
          <div className="flex flex-col items-start gap-2">
            <Button
              size="sm"
              variant="primary"
              aria-disabled={busy}
              onClick={() => run(intents.startLink, setLink)}
            >
              {t("telegram.settings.link")}
            </Button>
            <FailedLine />
          </div>
        )
      )}
    </>
  );
}
