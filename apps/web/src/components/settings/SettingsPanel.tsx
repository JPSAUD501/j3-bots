// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  aiAccountNames,
  connectorNeedsYou,
  hubNeedsYou,
  providersNeedYou,
  setUpAccounts,
} from "@j3-bots/client-runtime/presentation";
import {
  offeredPages,
  offeredSettings,
  type SettingsPage,
  type SettingsPlace,
  settingsPageWords,
  settingsSubPageWords,
} from "@j3-bots/client-runtime/settings";
import { type WebSettingId, webSettings } from "@j3-bots/client-runtime/settings/web";
import { aiAccountName } from "@j3-bots/client-runtime/wording";
import type { Secret, SecretId, Skill } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import {
  BellIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CpuIcon,
  GaugeIcon,
  GlobeIcon,
  InfoIcon,
  KeyRoundIcon,
  LaptopIcon,
  type LucideIcon,
  MessagesSquareIcon,
  MicIcon,
  MonitorSmartphoneIcon,
  PaletteIcon,
  PlugIcon,
  ServerIcon,
  SmartphoneIcon,
  UserRoundIcon,
} from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { appUpdateWaiting } from "../AppUpdate";
import { SkillRemoval } from "../connectors/SkillRemoval";
import { skillAt } from "../connectors/Skills";
import { Part } from "../Part";
import { savedLogins } from "../secrets/Checkup";
import { secretKindText } from "../secrets/parts";
import { SecretRemoval } from "../secrets/SecretRemoval";
import { serverUpdateOffered } from "../ServerUpdate";
import { Button } from "../ui/button";
import { DialogHeader } from "../ui/dialog";
import { Icon } from "../ui/icon";
import { OfferedSettings, webSettingsContext } from "./offered";
import { placeKey } from "./place";
import { PlaceBody } from "./PlaceBody";
import type { SettingsData, SettingsIntents, SettingsProps } from "./props";
import { usePasswordCheckup } from "./Secrets";

const pageIcons: Record<SettingsPage, LucideIcon> = {
  general: UserRoundIcon,
  appearance: PaletteIcon,
  notifications: BellIcon,
  voice: MicIcon,
  computer: LaptopIcon,
  phone: SmartphoneIcon,
  accounts: CpuIcon,
  usage: GaugeIcon,
  connectors: PlugIcon,
  secrets: KeyRoundIcon,
  browser: GlobeIcon,
  devices: MonitorSmartphoneIcon,
  telegram: MessagesSquareIcon,
  where: ServerIcon,
  about: InfoIcon,
};

/**
 * Whether an update waits for the operator: the server's, on offer to a
 * device that can start it, or the app's, downloaded and ready, or out for
 * a build that does not install it itself.
 */
const updateWaiting = ({ serverUpdate, update }: SettingsIntents): boolean =>
  (serverUpdate !== undefined && serverUpdateOffered(serverUpdate)) ||
  (update !== undefined && appUpdateWaiting(update));

/** Whether something on `page` waits for the operator, who can fix it there. */
const needsYou = (page: SettingsPage, { data, intents }: SettingsProps): boolean => {
  switch (page) {
    case "accounts":
      return !data.engineStale && providersNeedYou(data.engine);
    case "connectors":
      return data.connectors?.some(connectorNeedsYou) ?? false;
    case "devices":
      // Stored unencrypted until it pairs again, which the operator can do.
      return data.signInUnencrypted;
    case "telegram":
      return hubNeedsYou(data.telegram.status?.hub ?? null);
    case "about":
      return updateWaiting(intents);
    default:
      return false;
  }
};

/** The secret `id` names; null once it is gone, undefined while the secrets are not read. */
const secretAt = ({ secrets }: SettingsData, id: SecretId): Secret | null | undefined =>
  secrets._tag === "ready" && secrets.secrets !== null
    ? (secrets.secrets.find((secret) => secret.id === id) ?? null)
    : undefined;

/** What listed a secret: Password Checkup, or the page. */
const secretsFrom = (from: "page" | "checkup"): SettingsPlace => ({
  page: "secrets",
  sub: from === "checkup" ? { _tag: "checkup" } : null,
});

/**
 * Where Settings can be of what was asked: null where the page is not
 * offered, and what is above it where what was to open is not, or is gone, as
 * an account just removed.
 */
const placeOffered = (
  asked: SettingsPlace,
  offered: ReadonlySet<WebSettingId>,
  data: SettingsData,
): SettingsPlace | null => {
  const { engine, connectors, skills, secrets, passwordCheckup } = data;
  const places = [...offered].map((id): SettingsPlace => webSettings[id].place);
  if (!places.some(({ page }) => page === asked.page)) return null;
  const { sub } = asked;
  if (sub === null) return asked;
  const there = () => {
    switch (sub._tag) {
      case "account":
        return (
          engine === null || setUpAccounts(engine).some((e) => e.provider.id === sub.providerId)
        );
      case "connector":
        return connectors === null || connectors.some(({ id }) => id === sub.connectorId);
      case "skill":
        return skills === null || skillAt(skills, sub) !== null;
      case "checkup":
        return passwordCheckup && savedLogins(secrets)?.length !== 0;
      case "secret":
        return secretAt(data, sub.secretId) !== null;
      case "add":
        return true;
      default:
        return places.some((place) => place.page === asked.page && place.sub?._tag === sub._tag);
    }
  };
  if (there()) return asked;
  return sub._tag === "secret"
    ? placeOffered(secretsFrom(sub.from), offered, data)
    : { page: asked.page, sub: null };
};

/**
 * The place one level up, which Back returns to: a sub-page's page, or what
 * opened it one level down, as Password Checkup a login, and T3 Code's own
 * page the connector it is. Null for a page.
 */
const placeAbove = (
  { page, sub }: SettingsPlace,
  { connectors }: SettingsData,
): SettingsPlace | null => {
  if (sub === null) return null;
  if (sub._tag === "secret") return secretsFrom(sub.from);
  const isT3Code =
    sub._tag === "connector" &&
    connectors?.some(({ id, t3Code }) => id === sub.connectorId && t3Code === true) === true;
  return isT3Code ? { page: "connectors", sub: { _tag: "t3code" } } : { page, sub: null };
};

/**
 * Moves focus with the place shown: into what opened, and back to the row or
 * link that opened it. A page picked in the list beside it leaves focus there.
 */
function useFocusFollows(place: SettingsPlace | null, above: SettingsPlace | null, wide: boolean) {
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef<{ readonly key: string; readonly above: string | null } | null>(null);
  const follow = useEffectEvent((to: string | null) => {
    const before = last.current;
    last.current =
      place === null
        ? null
        : { key: placeKey(place), above: above === null ? null : placeKey(above) };
    if (before !== null && before.key === to) return;
    if (wide && place?.sub === null && list.current?.contains(document.activeElement)) return;
    const returned = before !== null && (place === null || before.above === to);
    if (returned) {
      const opener = panel.current?.querySelector<HTMLElement>(
        `[data-place="${CSS.escape(before.key)}"]`,
      );
      // What it was about may be gone, as a connector disconnected from its page.
      (opener ?? heading.current)?.focus();
    } else if (place !== null && (!wide || place.sub !== null || before?.above != null)) {
      (heading.current ?? pane.current)?.focus();
    }
  });
  const key = place === null ? null : placeKey(place);
  useEffect(() => follow(key), [key]);
  return { panel, list, pane, heading };
}

/**
 * Settings' pages, listed by name. At the tablet layout and up (`wide`) the
 * list stays beside the page it shows, the first one until the operator picks
 * another; narrower, the list is a screen of its own, a page replaces it, and
 * Back returns to it. A sub-page takes its page's place in both.
 */
export function SettingsPanel({
  data,
  intents,
  titleId,
  wide,
}: SettingsProps & {
  /** Labels the dialog the panel fills. */
  readonly titleId: string;
  readonly wide: boolean;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const offered = offeredSettings(webSettings, webSettingsContext({ data, intents }));
  const groups = offeredPages(webSettings, offered);
  const asked = data.settingsPlace;
  const opened = asked === null ? null : placeOffered(asked, offered, data);
  const first = groups[0]?.[0];
  const shown: SettingsPlace | null =
    opened ?? (wide && first !== undefined ? { page: first, sub: null } : null);
  // Asked here: the page of a skill, or of a secret, goes as it is removed.
  const [removingSkill, setRemovingSkill] = useState<Skill | null>(null);
  const [removingSecret, setRemovingSecret] = useState<Secret | null>(null);
  const checkup = usePasswordCheckup(
    { data, intents },
    shown?.page === "secrets" && offered.has("passwordCheckup"),
  );
  const above = shown === null ? null : placeAbove(shown, data);
  const { panel, list, pane, heading } = useFocusFollows(shown, above, wide);

  /** Up one level: from a sub-page to what opened it, from a page to the list where that is a screen. */
  const back =
    shown === null || (above === null && wide)
      ? null
      : {
          name: above === null ? null : (placeWords(above, data, i18n)?.title ?? null),
          go: () => intents.showSettingsPlace(above),
        };
  const backLabel =
    back === null || back.name === null
      ? t("settings.back")
      : t("settings.back.page", { page: back.name });

  return (
    <OfferedSettings value={offered}>
      <DialogHeader
        titleId={titleId}
        title={t("settings.title")}
        start={
          !wide &&
          back !== null && (
            <Button variant="ghost-muted" size="icon" aria-label={backLabel} onClick={back.go}>
              <Icon icon={ChevronLeftIcon} className="rtl:-scale-x-100" />
            </Button>
          )
        }
        closeLabel={t("settings.close")}
      />
      <div ref={panel} className="flex min-h-0 flex-1">
        {(wide || shown === null) && (
          <nav
            ref={list}
            aria-label={t("settings.sections")}
            className={cn(
              "flex flex-col gap-4 overflow-y-auto p-2",
              wide ? "w-60 shrink-0 border-e border-border" : "w-full",
            )}
          >
            {groups.map((group) => (
              <ul key={group[0]} className="flex flex-col gap-0.5">
                {group.map((page) => (
                  <li key={page}>
                    <PageRow
                      page={page}
                      current={page === shown?.page}
                      needsYou={needsYou(page, { data, intents })}
                      chevron={!wide}
                      onPick={() => {
                        // Read again each time it shows: a phone may have paired
                        // elsewhere since, as with a code from "Use from your phone".
                        if (page === "devices") intents.refreshDevices();
                        intents.showSettingsPlace({ page, sub: null });
                      }}
                    />
                  </li>
                ))}
              </ul>
            ))}
          </nav>
        )}
        {shown !== null && (
          <div
            key={placeKey(shown)}
            ref={pane}
            tabIndex={-1}
            className="conversation-open min-w-0 flex-1 overflow-y-auto outline-none"
          >
            <Part>
              <PlaceView
                place={shown}
                data={data}
                heading={heading}
                back={
                  wide &&
                  back !== null && (
                    <Button
                      variant="ghost-muted"
                      size="sm"
                      className="-ms-2 self-start"
                      aria-label={backLabel}
                      onClick={back.go}
                    >
                      <Icon icon={ChevronLeftIcon} size="sm" className="rtl:-scale-x-100" />
                      {back.name}
                    </Button>
                  )
                }
              >
                <PlaceBody
                  place={shown}
                  data={data}
                  intents={intents}
                  checkup={checkup}
                  onRemoveSkill={setRemovingSkill}
                  onRemoveSecret={setRemovingSecret}
                />
              </PlaceView>
            </Part>
          </div>
        )}
      </div>
      <SkillRemoval
        about={removingSkill}
        onConfirm={(skill) => {
          // Its page goes first, so a skill of its name that comes back does not open by itself.
          intents.showSettingsPlace({ page: "connectors", sub: null });
          intents.skillActions.remove(skill);
        }}
        onClose={() => setRemovingSkill(null)}
        focusAfter={() => heading.current}
      />
      <SecretRemoval
        about={removingSecret}
        onConfirm={(secret) => {
          // Its page goes first, so it never shows the secret gone.
          if (shown?.sub?._tag === "secret") intents.showSettingsPlace(above);
          intents.secrets.remove(secret);
        }}
        onClose={() => setRemovingSecret(null)}
        focusAfter={() => heading.current}
      />
    </OfferedSettings>
  );
}

/** A page's row in Settings' list: its icon and name, a dot while it waits on the operator. */
function PageRow({
  page,
  current,
  needsYou,
  chevron,
  onPick,
}: {
  page: SettingsPage;
  current: boolean;
  needsYou: boolean;
  /** On a narrow screen, where the row leads to a page of its own. */
  chevron: boolean;
  onPick: () => void;
}) {
  const i18n = useI18n();
  return (
    <button
      type="button"
      data-place={page}
      aria-current={current ? "page" : undefined}
      onClick={onPick}
      className={cn(
        "flex w-full items-center gap-3 rounded-lg px-3 text-start text-sm transition-colors duration-(--duration-state) outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring",
        chevron ? "min-h-11" : "min-h-9",
        current ? "bg-muted font-medium text-foreground" : "text-foreground",
      )}
    >
      <Icon icon={pageIcons[page]} className="text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{settingsPageWords(page, i18n).title}</span>
      {needsYou && (
        <span className="size-1.5 shrink-0 rounded-full bg-accent">
          <span className="sr-only">{i18n.t("settings.needsYou")}</span>
        </span>
      )}
      {chevron && (
        <Icon icon={ChevronRightIcon} className="text-muted-foreground rtl:-scale-x-100" />
      )}
    </button>
  );
}

/** A place's name and the line under it; null where what it shows opens with its own. */
const placeWords = (
  { page, sub }: SettingsPlace,
  data: SettingsData,
  i18n: I18n,
): { readonly title: string; readonly description: string | null } | null => {
  if (sub === null) return settingsPageWords(page, i18n);
  switch (sub._tag) {
    case "account": {
      const { engine } = data;
      const entry = setUpAccounts(engine).find(({ provider }) => provider.id === sub.providerId);
      if (entry === undefined) {
        return { title: settingsPageWords(page, i18n).title, description: null };
      }
      const { name, product } = aiAccountNames[entry.account.harness];
      return {
        title: aiAccountName(engine, entry.account),
        description: i18n.t("accounts.page.description", { name, product }),
      };
    }
    case "secret": {
      const secret = secretAt(data, sub.secretId);
      return secret == null
        ? { title: settingsPageWords(page, i18n).title, description: null }
        : { title: secret.name, description: secretKindText(secret, i18n) };
    }
    case "add":
      return { title: i18n.t("secrets.add"), description: null };
    case "connector":
    case "skill":
      return null;
    default:
      return settingsSubPageWords(sub._tag, i18n);
  }
};

/** A page of Settings or what opened under one: the way back, its name in the display face, its groups. */
function PlaceView({
  place,
  data,
  heading,
  back,
  children,
}: {
  place: SettingsPlace;
  data: SettingsData;
  heading: RefObject<HTMLHeadingElement | null>;
  back: ReactNode;
  children: ReactNode;
}) {
  const words = placeWords(place, data, useI18n());
  return (
    <div className={cn("mx-auto flex w-full max-w-xl flex-col px-5 pb-10", back ? "pt-3" : "pt-6")}>
      {back}
      <div className={cn("flex flex-col gap-8", back && "pt-2")}>
        {words !== null && (
          <header className="flex flex-col gap-1">
            <h2
              ref={heading}
              tabIndex={-1}
              className="display-type text-xl wrap-anywhere outline-none"
            >
              {words.title}
            </h2>
            {words.description !== null && (
              <p className="text-sm wrap-anywhere text-muted-foreground">{words.description}</p>
            )}
          </header>
        )}
        {children}
      </div>
    </div>
  );
}
