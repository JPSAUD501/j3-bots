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
  type OfferedSettings as Offered,
  type SettingsPage,
  type SettingsPlace,
  settingsPageWords,
  settingsSubPageWords,
} from "@j3-bots/client-runtime/settings";
import {
  searchSettings,
  settingsEntries,
  type SettingsEntry,
} from "@j3-bots/client-runtime/settings/search";
import { useListedEngine } from "@j3-bots/client-runtime/react";
import { settingsTerms } from "@j3-bots/client-runtime/settings/terms";
import { type WebSettingId, webSettings } from "@j3-bots/client-runtime/settings/web";
import { aiAccountName } from "@j3-bots/client-runtime/wording";
import type { Secret, SecretId, Skill } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { desktopChromeLink, useChromeLink } from "../../live/desktopChromeLink";
import { appUpdateWaiting } from "../AppUpdate";
import { SkillRemoval } from "../connectors/SkillRemoval";
import { skillAt } from "../connectors/Skills";
import { PageStack, useShownPage } from "../PageStack";
import { Part } from "../Part";
import { savedLogins } from "../secrets/Checkup";
import { secretKindText } from "../secrets/parts";
import { SecretRemoval } from "../secrets/SecretRemoval";
import { serverUpdateOffered } from "../ServerUpdate";
import { useTailscale } from "../TailscaleReach";
import { Button } from "../ui/button";
import { DialogHeader } from "../ui/dialog";
import { Icon } from "../ui/icon";
import { Found, foundSetting } from "./found";
import { OfferedSettings, webSettingsContext } from "./offered";
import { pageIcons } from "./pageIcons";
import { placeKey, type SettingsAsked } from "./place";
import { PlaceBody } from "./PlaceBody";
import type { SettingsData, SettingsIntents, SettingsProps } from "./props";
import { usePasswordCheckup } from "./Secrets";
import { SearchField, SearchResults, underField, useSearchKeys } from "./SettingsSearch";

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
  asked: SettingsAsked,
  offered: Offered<WebSettingId>,
  data: SettingsData,
): SettingsAsked | null => {
  const { engine, connectors, skills, secrets, passwordCheckup } = data;
  const places = [...offered.values()];
  if (!places.some(({ page }) => page === asked.page)) return null;
  const { sub } = asked;
  if (sub === null) return asked;
  const there = () => {
    switch (sub._tag) {
      case "account":
        return (
          engine?.state._tag !== "ready" ||
          setUpAccounts(engine).some((e) => e.provider.id === sub.providerId)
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

/** The places from Settings' page down to `place`, by their keys: the way Back goes. */
const pathTo = (place: SettingsPlace | null, data: SettingsData): ReadonlyArray<string> =>
  place === null ? [] : [...pathTo(placeAbove(place, data), data), placeKey(place)];

/**
 * Moves focus with the place shown: into what opened, and back to the row or
 * link that opened it. A page picked in the list beside it leaves focus there.
 * `pane` holds what shows: on a narrow screen, the list too.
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
    const active = document.activeElement;
    // The setting asked for took it, or the search field did as its list came back.
    if (pane.current?.contains(active)) return;
    if (wide && place?.sub === null && list.current?.contains(active)) return;
    const returned = before !== null && (place === null || before.above === to);
    if (returned) {
      const opener = pane.current?.querySelector<HTMLElement>(
        `[data-place="${CSS.escape(before.key)}"]`,
      );
      // What it was about may be gone, as a connector disconnected from its page.
      // On a narrow screen what the search found is in no row that takes focus.
      (opener ?? heading.current ?? list.current)?.focus();
    } else if (place !== null && (!wide || place.sub !== null || before?.above != null)) {
      (heading.current ?? pane.current)?.focus({ preventScroll: true });
    }
  });
  const key = place === null ? null : placeKey(place);
  useEffect(() => follow(key), [key]);
  return { panel, list, pane, heading };
}

/** Moves focus along the list of pages; up from the first, to the search field over it. */
const movePages = (event: KeyboardEvent<HTMLElement>, field: HTMLElement | null) => {
  const pages = [...event.currentTarget.querySelectorAll<HTMLElement>("button[data-place]")];
  const at = pages.findIndex((page) => page === event.target);
  if (at === -1) return;
  const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: pages.length - 1 }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  (next < 0 ? field : pages[next])?.focus();
};

/**
 * Settings' pages, listed by name. At the tablet layout and up (`wide`) the
 * list stays beside the page it shows, the first one until the operator picks
 * another; narrower, the list is a screen of its own, a page replaces it, and
 * Back returns to it. A sub-page takes its page's place in both. What the
 * search over the list finds stands in for the list, and stays as it was
 * until the person clears it.
 */
export function SettingsPanel({
  data,
  intents,
  titleId,
  wide,
  initialQuery = "",
}: SettingsProps & {
  /** Labels the dialog the panel fills. */
  readonly titleId: string;
  readonly wide: boolean;
  /** What is in the search field as it opens, for the gallery's frames. */
  readonly initialQuery?: string;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const tailscale = useTailscale(intents.tailscale?.status, data.connected);
  const chromeLink = useChromeLink(desktopChromeLink);
  const offered = offeredSettings(
    webSettings,
    webSettingsContext(
      { data, intents },
      {
        tailscale: tailscale.status !== null,
        chromeLink: chromeLink !== null && chromeLink.bundled !== null,
      },
    ),
  );
  const groups = offeredPages(offered);
  const asked = data.settingsPlace;
  // The accounts as the engine last listed them, so what is open about one stays.
  const known = { ...data, engine: useListedEngine(data.engine) };
  const opened = asked === null ? null : placeOffered(asked, offered, known);
  const found = useMemo(
    // The same setting asked for again is another place asked for.
    () => (asked?.setting === undefined ? null : foundSetting(asked.setting)),
    [asked],
  );
  useEffect(() => found?.watch(), [found]);
  const first = groups[0]?.[0];
  const shown: SettingsAsked | null =
    opened ?? (wide && first !== undefined ? { page: first, sub: null } : null);
  // Asked here: the page of a skill, or of a secret, goes as it is removed.
  const [removingSkill, setRemovingSkill] = useState<Skill | null>(null);
  const [removingSecret, setRemovingSecret] = useState<Secret | null>(null);
  const checkup = usePasswordCheckup(
    { data, intents },
    shown?.page === "secrets" && offered.has("passwordCheckup"),
  );
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const terms = settingsTerms[i18n.locale];
  const results =
    query.trim() === ""
      ? null
      : searchSettings(settingsEntries(webSettings, offered, terms, i18n), query, terms);
  // What is offered can change under the results.
  const at = Math.min(active, Math.max(0, (results?.length ?? 0) - 1));
  /** What the person picked from the results, which on a narrow screen Back returns to. */
  const [picked, setPicked] = useState<SettingsAsked | null>(null);
  const toResults = !wide && results !== null && picked !== null && asked === picked;
  const above = shown === null || toResults ? null : placeAbove(shown, data);
  const { panel, list, pane, heading } = useFocusFollows(shown, above, wide);
  const field = useRef<HTMLInputElement>(null);
  /** The field was asked for while a narrow screen showed a page: it takes the cursor as the list comes back. */
  const wanted = useRef(false);
  const listed = wide || shown === null;
  useEffect(() => {
    if (!listed || !wanted.current) return;
    wanted.current = false;
    field.current?.focus();
  }, [listed]);
  useSearchKeys(panel, () => {
    if (listed) {
      field.current?.focus();
      field.current?.select();
      return;
    }
    wanted.current = true;
    intents.showSettingsPlace(null);
  });
  const open = (place: SettingsAsked) => {
    // Read again each time it shows: a phone may have paired
    // elsewhere since, as with a code from "Use from your phone".
    if (place.page === "devices") intents.refreshDevices();
    intents.showSettingsPlace(place);
  };
  const pick = (result: SettingsEntry<WebSettingId>) => {
    const place: SettingsAsked =
      result.setting === null ? { ...result.place } : { ...result.place, setting: result.setting };
    setPicked(place);
    open(place);
  };

  /** Up one level: from a sub-page to what opened it, from a page to the list where that is a screen. */
  const back =
    shown === null || (above === null && wide)
      ? null
      : {
          name: above === null ? null : (placeWords(above, known, offered, i18n)?.title ?? null),
          go: () => intents.showSettingsPlace(above),
        };
  const backLabel =
    back !== null && back.name !== null
      ? t("settings.back.page", { page: back.name })
      : t(results === null ? "settings.back" : "settings.search.results");

  const pages = (
    <PagesNav
      navRef={list}
      wide={wide}
      // Back returned here, to results that take no focus of their own.
      onArrow={() => field.current?.focus()}
    >
      <SearchField
        field={field}
        query={query}
        results={results}
        active={at}
        className={wide ? "pb-0" : "sticky top-0 z-10 bg-background"}
        onQuery={(next) => {
          setQuery(next);
          setActive(0);
        }}
        onActive={setActive}
        onPick={pick}
        onLeave={() => list.current?.querySelector<HTMLElement>("button[data-place]")?.focus()}
      />
      <div
        className={cn("flex flex-col gap-4 p-2", wide ? "min-h-0 flex-1 overflow-y-auto" : "pt-0")}
        onKeyDown={(event) => movePages(event, field.current)}
      >
        {results !== null ? (
          <SearchResults
            query={query}
            results={results}
            active={at}
            chevron={!wide}
            onActive={setActive}
            onPick={pick}
          />
        ) : (
          groups.map((group) => (
            <ul key={group[0]} className="flex flex-col gap-0.5">
              {group.map((page) => (
                <li key={page}>
                  <PageRow
                    page={page}
                    current={page === shown?.page}
                    needsYou={needsYou(page, { data, intents })}
                    chevron={!wide}
                    onPick={() => open({ page, sub: null })}
                  />
                </li>
              ))}
            </ul>
          ))
        )}
      </div>
    </PagesNav>
  );
  const place = (at: SettingsAsked) => (
    <Part>
      <PlaceView
        words={placeWords(at, known, offered, i18n)}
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
          place={at}
          data={data}
          intents={intents}
          listedEngine={known.engine}
          checkup={checkup}
          tailscale={tailscale}
          onRemoveSkill={setRemovingSkill}
          onRemoveSecret={setRemovingSecret}
        />
      </PlaceView>
    </Part>
  );

  return (
    <OfferedSettings value={offered}>
      {/* Asked for at a place that is not offered, it is not brought into view. */}
      <Found value={opened === asked ? found : null}>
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
          {wide && pages}
          {(!wide || shown !== null) && (
            <PageStack
              path={[...(wide ? [] : ["list"]), ...pathTo(shown, data)]}
              pageRef={pane}
              focusable
              className="overflow-y-auto"
            >
              {shown === null ? pages : place(shown)}
            </PageStack>
          )}
        </div>
      </Found>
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

/**
 * Settings' list of pages with the search over it: beside the page shown,
 * where the list scrolls under the search, or a screen of its own, which
 * scrolls as any other page does, for Back to find it where it was left.
 */
function PagesNav({
  navRef,
  wide,
  onArrow,
  children,
}: {
  readonly navRef: RefObject<HTMLElement | null>;
  readonly wide: boolean;
  /** An arrow key pressed while the list itself has focus. */
  readonly onArrow: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <nav
      ref={useShownPage(navRef)}
      aria-label={t("settings.sections")}
      tabIndex={-1}
      className={cn(
        "flex flex-col outline-none",
        wide ? "w-60 shrink-0 border-e border-border" : "min-h-full",
      )}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || !event.key.startsWith("Arrow")) return;
        event.preventDefault();
        onArrow();
      }}
    >
      {children}
    </nav>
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
        chevron ? underField : "min-h-9",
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
  offered: Offered<WebSettingId>,
  i18n: I18n,
): { readonly title: string; readonly description: string | null } | null => {
  if (sub === null) {
    const words = settingsPageWords(page, i18n);
    // The page is J3 Browser's own where the sites are only a part of it.
    const own = page === "browser" && offered.get("clearSiteData")?.sub !== null;
    return own ? { ...words, description: i18n.t("settings.browser.description") } : words;
  }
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
  words,
  heading,
  back,
  children,
}: {
  /** Null where what it holds opens with its own. */
  words: ReturnType<typeof placeWords>;
  heading: RefObject<HTMLHeadingElement | null>;
  back: ReactNode;
  children: ReactNode;
}) {
  const title = useShownPage(heading);
  return (
    <div className={cn("mx-auto flex w-full max-w-xl flex-col px-5 pb-10", back ? "pt-3" : "pt-6")}>
      {back}
      <div className={cn("flex flex-col gap-8", back && "pt-2")}>
        {words !== null && (
          <header className="flex flex-col gap-1">
            <h2
              ref={title}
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
