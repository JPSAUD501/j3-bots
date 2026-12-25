// SPDX-License-Identifier: AGPL-3.0-or-later
import {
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
import type { Skill } from "@j3-bots/contracts";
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
import { serverUpdateOffered } from "../ServerUpdate";
import { PlaceBody } from "../SettingsDialog";
import { Button } from "../ui/button";
import { DialogHeader } from "../ui/dialog";
import { Icon } from "../ui/icon";
import { OfferedSettings, webSettingsContext } from "./offered";
import { placeKey } from "./place";
import type { SettingsData, SettingsIntents, SettingsProps } from "./props";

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

/**
 * Where Settings can be of what was asked: null where the page is not
 * offered, and the page itself where what was to open under it is not, or is
 * gone, as an account just removed.
 */
const placeOffered = (
  asked: SettingsPlace,
  offered: ReadonlySet<WebSettingId>,
  { engine, connectors, skills }: SettingsData,
): SettingsPlace | null => {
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
      default:
        return places.some((place) => place.page === asked.page && place.sub?._tag === sub._tag);
    }
  };
  return there() ? asked : { page: asked.page, sub: null };
};

/** Moves focus with the place shown: into what opened, and back to the row or link that opened it. */
function useFocusFollows(place: SettingsPlace | null, wide: boolean) {
  const panel = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const last = useRef<SettingsPlace | null>(null);
  const follow = useEffectEvent((to: string | null) => {
    const before = last.current;
    last.current = place;
    if (before !== null && placeKey(before) === to) return;
    const returned =
      before !== null &&
      (place === null || (before.sub !== null && place.sub === null && place.page === before.page));
    if (returned) {
      const opener = panel.current?.querySelector<HTMLElement>(
        `[data-place="${CSS.escape(placeKey(before))}"]`,
      );
      // What it was about may be gone, as a connector disconnected from its page.
      (opener ?? heading.current)?.focus();
    } else if (place !== null && (!wide || place.sub !== null)) {
      // Beside the list, picking a page leaves focus in the list.
      (heading.current ?? pane.current)?.focus();
    }
  });
  const key = place === null ? null : placeKey(place);
  useEffect(() => follow(key), [key]);
  return { panel, pane, heading };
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
  // Asked here: a skill's page goes as it is removed.
  const [removing, setRemoving] = useState<Skill | null>(null);
  const { panel, pane, heading } = useFocusFollows(wide ? shown : opened, wide);

  /** Up one level: from a sub-page to its page, from a page to the list. */
  const back =
    shown === null
      ? null
      : shown.sub !== null
        ? {
            name: settingsPageWords(shown.page, i18n).title,
            go: () => intents.showSettingsPlace({ page: shown.page, sub: null }),
          }
        : wide
          ? null
          : { name: null, go: () => intents.showSettingsPlace(null) };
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
            aria-label={t("settings.sections")}
            className={cn(
              "flex flex-col gap-4 overflow-y-auto p-2",
              wide ? "w-56 shrink-0 border-e border-border" : "w-full",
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
              <PlaceBody place={shown} data={data} intents={intents} onRemoveSkill={setRemoving} />
            </PlaceView>
          </div>
        )}
      </div>
      <SkillRemoval
        about={removing}
        onConfirm={intents.skillActions.remove}
        onClose={() => setRemoving(null)}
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
function usePlaceWords(
  { page, sub }: SettingsPlace,
  { engine }: SettingsData,
): { readonly title: string; readonly description: string | null } | null {
  const i18n = useI18n();
  if (sub === null) return settingsPageWords(page, i18n);
  switch (sub._tag) {
    case "account": {
      const account = engine?.providers.find(({ id }) => id === sub.providerId);
      return { title: account?.name ?? settingsPageWords(page, i18n).title, description: null };
    }
    case "connector":
    case "skill":
      return null;
    default:
      return settingsSubPageWords(sub._tag, i18n);
  }
}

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
  const words = usePlaceWords(place, data);
  return (
    <div className={cn("mx-auto flex w-full max-w-xl flex-col px-5 pb-10", back ? "pt-3" : "pt-6")}>
      {back}
      <div className={cn("flex flex-col gap-8", back && "pt-2")}>
        {words !== null && (
          <header className="flex flex-col gap-1">
            <h2 ref={heading} tabIndex={-1} className="display-type text-xl outline-none">
              {words.title}
            </h2>
            {words.description !== null && (
              <p className="text-sm text-muted-foreground">{words.description}</p>
            )}
          </header>
        )}
        {children}
      </div>
    </div>
  );
}
