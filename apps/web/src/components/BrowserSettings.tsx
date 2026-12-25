// SPDX-License-Identifier: AGPL-3.0-or-later
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import {
  type BrowserSignIns,
  type BrowserSite,
  LANGUAGES,
  type Language,
} from "@j3-bots/contracts";
import {
  type BrowserHome,
  type BrowserStartup,
  MAX_STARTUP_PAGES,
  StartupPage,
} from "@j3-bots/desktop-bridge";
import { LANGUAGE_NAMES } from "@j3-bots/i18n";
import * as Schema from "effect/Schema";
import { XIcon } from "lucide-react";
import { useId, useState } from "react";
import { useI18n } from "../app/context";
import { useDesktopBrowser, useDesktopBrowserHere } from "../browser/desktop/state";
import { cn } from "../lib/cn";
import type { DesktopBrowserBridge } from "../live/desktop";
import { useDesktopExtensions } from "../live/desktopExtensions";
import { type DesktopProtectedMedia, useProtectedMedia } from "../live/desktopProtectedMedia";
import type {
  DesktopBrowserExtensions,
  DesktopHome,
  DesktopSpelling,
  DesktopStartup,
} from "../shell/data";
import { SettingAnchor } from "./settings/found";
import { SettingRow, SettingSelect, SettingsGroup, SettingSwitch } from "./settings/rows";
import { Section, SwitchRow } from "./SettingsSection";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { ChoiceIndicator, choiceRow } from "./ui/choice";
import { Confirm } from "./ui/confirm";
import { lineField } from "./ui/field";
import { Icon } from "./ui/icon";
import { Segmented } from "./ui/segmented";
import { SkeletonRows } from "./ui/skeleton";

// What Settings → Browser is made of (settings/Browser.tsx): each part of J3
// Browser's settings, and the sites that keep data in it.

/** One of J3 Browser's pages, which it opens in a tab of its own window. */
function OpenPageButton({ onOpen, children }: { onOpen: () => void; children: string }) {
  return (
    <div>
      <Button size="sm" onClick={onOpen}>
        {children}
      </Button>
    </div>
  );
}

/**
 * The engine the address bar searches with, picked from every engine,
 * whether what is typed there goes to it for its suggestions, and the way to
 * the page that lists the engines, where the person adds their own.
 */
export function SearchSection({ browser }: { browser: DesktopBrowserBridge }) {
  const { t } = useI18n();
  const state = useDesktopBrowser(browser);
  if (state === null) return <SkeletonRows count={2} />;
  const { engines, engine } = state.addressBar;
  return (
    <Section>
      <SettingSelect
        setting="searchEngine"
        value={engine}
        options={engines.map(({ id, name }) => ({ value: id, label: name }))}
        onChange={(picked) => browser.command({ _tag: "setSearchEngine", engine: picked })}
      />
      <SettingSwitch
        setting="searchSuggestions"
        checked={state.addressBar.suggest}
        onChange={(on) => browser.command({ _tag: "setSearchSuggest", on })}
      />
      <OpenPageButton onOpen={() => browser.command({ _tag: "openPage", page: "search" })}>
        {t("desktopBrowser.search.manage")}
      </OpenPageButton>
    </Section>
  );
}

/** The way to the browser's Site settings, which it keeps in a page of its own. */
export function SiteSettingsRow({ open }: { open: () => void }) {
  const { t } = useI18n();
  return (
    <SettingRow
      setting="siteSettings"
      fit="content"
      renderControl={() => (
        <Button size="sm" onClick={open}>
          {t("desktopBrowser.permissions.settings.open")}
        </Button>
      )}
    />
  );
}

/**
 * The extensions that come with the browser, each on until the person turns
 * it off here or on the extensions page, and the way to that page.
 */
export function ExtensionsSection({ extensions, browser }: DesktopBrowserExtensions) {
  const { t } = useI18n();
  const state = useDesktopExtensions(extensions);
  if (state === null) return <SkeletonRows count={1} />;
  const { unavailable } = state;
  const bundled = state.extensions.filter((extension) => extension.source._tag === "bundled");
  return (
    <Section>
      {unavailable === "no-sandbox" ? (
        <p className="text-sm">{t("desktopBrowser.extensions.noSandbox")}</p>
      ) : (
        bundled.map((extension) => (
          <SwitchRow
            key={extension.id}
            label={extension.name}
            hint={extension.description}
            checked={extension.on}
            readOnly={false}
            onChange={(on) =>
              browser.command({ _tag: "setExtension", extension: extension.id, on })
            }
          />
        ))
      )}
      <OpenPageButton onOpen={() => browser.command({ _tag: "openPage", page: "extensions" })}>
        {t("desktopBrowser.extensions.manage")}
      </OpenPageButton>
    </Section>
  );
}

const STARTUP_CHOICES = ["continue", "newTab", "pages"] as const;
type StartupChoice = (typeof STARTUP_CHOICES)[number];
const isStartupChoice = (value: unknown): value is StartupChoice =>
  STARTUP_CHOICES.some((choice) => choice === value);
const isStartupPage = Schema.is(StartupPage);

/** The page an address typed for the browser to start on stands for: one with no scheme is `https:`. */
const startupPageOf = (typed: string): string | null => {
  const text = typed.trim();
  if (text === "") return null;
  const page = /^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  return isStartupPage(page) ? page : null;
};

/**
 * What the browser shows as the app starts, as Chrome's "On startup": the
 * windows it had, a new tab, or pages the person lists, which they add by
 * address, remove, or take from the tabs open now.
 */
export function StartupSection({ startup }: { startup: DesktopStartup }) {
  const { t } = useI18n();
  const [changing, setChanging] = useState(false);
  /** The pages listed, kept while another choice is picked, as Chrome keeps them. */
  const [pages, setPages] = useState<ReadonlyArray<string>>(
    startup.chosen._tag === "pages" ? startup.chosen.pages : [],
  );
  const change = (chosen: BrowserStartup) => {
    setChanging(true);
    void startup.change(chosen).finally(() => setChanging(false));
  };
  const changePages = (next: ReadonlyArray<string>) => {
    setPages(next);
    change({ _tag: "pages", pages: next });
  };
  return (
    <Section>
      <RadioGroup
        aria-label={t("settings.sub.startup")}
        value={startup.chosen._tag}
        readOnly={changing}
        onValueChange={(picked: unknown) => {
          if (!isStartupChoice(picked)) return;
          change(picked === "pages" ? { _tag: "pages", pages } : { _tag: picked });
        }}
        className="flex flex-col gap-2"
      >
        {STARTUP_CHOICES.map((choice) => (
          <Radio.Root
            key={choice}
            value={choice}
            className={cn(
              choiceRow,
              "group/option hover:bg-muted data-checked:border-foreground/60 data-checked:bg-muted data-readonly:hover:bg-transparent",
            )}
          >
            <ChoiceIndicator shape="round">
              <Radio.Indicator className="size-2 rounded-pill bg-background" />
            </ChoiceIndicator>
            <span>{t(`desktopBrowser.startup.${choice}`)}</span>
          </Radio.Root>
        ))}
      </RadioGroup>
      {startup.chosen._tag === "pages" && (
        <StartupPages
          pages={pages}
          busy={changing}
          onChange={changePages}
          currentPages={startup.currentPages}
        />
      )}
    </Section>
  );
}

/** The pages the browser starts on, each to remove, and the ways to add some. */
function StartupPages({
  pages,
  busy,
  onChange,
  currentPages,
}: {
  pages: ReadonlyArray<string>;
  busy: boolean;
  onChange: (pages: ReadonlyArray<string>) => void;
  currentPages: () => Promise<ReadonlyArray<string>>;
}) {
  const { t } = useI18n();
  const fieldId = useId();
  const [typed, setTyped] = useState("");
  const [bad, setBad] = useState(false);
  const full = pages.length >= MAX_STARTUP_PAGES;
  const add = () => {
    const page = startupPageOf(typed);
    if (page === null) {
      setBad(true);
      return;
    }
    setTyped("");
    if (!pages.includes(page)) onChange([...pages, page]);
  };
  return (
    <div className="flex flex-col gap-2 ps-6">
      {pages.length > 0 && (
        <ul className="flex flex-col">
          {pages.map((page) => (
            <li key={page} className="flex min-h-9 items-center gap-2 pointer-coarse:min-h-11">
              <span className="min-w-0 flex-1 truncate text-sm">{page}</span>
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={t("desktopBrowser.startup.remove", { page })}
                disabled={busy}
                onClick={() => onChange(pages.filter((each) => each !== page))}
              >
                <Icon icon={XIcon} size="sm" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <label htmlFor={fieldId} className="text-xs text-muted-foreground">
          {t("desktopBrowser.startup.add")}
        </label>
        <div className="flex gap-2">
          <input
            id={fieldId}
            className={lineField}
            value={typed}
            maxLength={2048}
            spellCheck={false}
            inputMode="url"
            disabled={full}
            aria-invalid={bad || undefined}
            aria-describedby={bad ? `${fieldId}-problem` : undefined}
            onChange={(event) => {
              setTyped(event.currentTarget.value);
              setBad(false);
            }}
          />
          <Button type="submit" size="default" disabled={busy || full || typed.trim() === ""}>
            {t("desktopBrowser.startup.addButton")}
          </Button>
        </div>
        {bad && (
          <p id={`${fieldId}-problem`} className="text-xs text-blocked">
            {t("desktopBrowser.startup.badAddress")}
          </p>
        )}
      </form>
      <div>
        <Button
          size="sm"
          disabled={busy}
          onClick={() => {
            void currentPages().then((current) => {
              if (current.length > 0) onChange(current);
            });
          }}
        >
          {t("desktopBrowser.startup.useCurrent")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Where the person's downloads are saved, chosen with the system's folder
 * picker, and whether each download asks where instead, as Chrome's settings do.
 */
export function DownloadsSection({ browser }: { browser: DesktopBrowserBridge }) {
  const { t } = useI18n();
  const settings = useDesktopBrowserHere(browser)?.downloadSettings ?? null;
  if (settings === null) return <SkeletonRows count={2} />;
  return (
    <Section>
      <SettingRow
        setting="downloadFolder"
        hint={settings.folder}
        fit="content"
        renderControl={() => (
          <Button size="sm" onClick={() => browser.command({ _tag: "chooseDownloadFolder" })}>
            {t("desktopBrowser.downloads.change")}
          </Button>
        )}
      />
      <SettingSwitch
        setting="askWhereToSave"
        checked={settings.ask}
        onChange={(ask) => browser.command({ _tag: "askWhereToSave", ask })}
      />
    </Section>
  );
}

/**
 * The browser's Home button, off until the person turns it on, as Chrome's,
 * and the page it goes to: a new tab's, or an address they type. The address
 * is kept as they leave the field or press Enter.
 */
export function HomeSection({ home }: { home: DesktopHome }) {
  const { t } = useI18n();
  const labelId = useId();
  const [changing, setChanging] = useState(false);
  const [custom, setCustom] = useState(home.home.page !== null);
  const [typed, setTyped] = useState(home.home.page ?? "");
  const change = (asked: BrowserHome) => {
    setChanging(true);
    void home.change(asked).finally(() => setChanging(false));
  };
  const keepTyped = () => {
    const page = typed.trim();
    if (page !== "" && page !== home.home.page) change({ ...home.home, page });
  };
  return (
    <SettingSwitch
      setting="homeButton"
      checked={home.home.button}
      readOnly={changing}
      onChange={(button) => change({ ...home.home, button })}
    >
      {home.home.button && (
        <div className="flex flex-col gap-1.5">
          <span id={labelId} className="text-xs">
            {t("desktopBrowser.home.page")}
          </span>
          <Segmented
            value={custom ? "address" : "newTab"}
            options={[
              { value: "newTab", label: t("desktopBrowser.home.newTab") },
              { value: "address", label: t("desktopBrowser.home.address") },
            ]}
            onChange={(picked) => {
              setCustom(picked === "address");
              if (picked === "newTab" && home.home.page !== null) {
                change({ ...home.home, page: null });
              }
              if (picked === "address" && typed.trim() !== "") {
                change({ ...home.home, page: typed.trim() });
              }
            }}
            labelledBy={labelId}
            disabled={changing}
          />
          {custom && (
            <input
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              maxLength={8192}
              className={lineField}
              aria-label={t("desktopBrowser.home.address.label")}
              placeholder={t("desktopBrowser.home.address.placeholder")}
              value={typed}
              onChange={(event) => setTyped(event.currentTarget.value)}
              onBlur={keepTyped}
              onKeyDown={(event) => {
                if (event.key === "Enter") keepTyped();
              }}
            />
          )}
        </div>
      )}
    </SettingSwitch>
  );
}

/**
 * Protected video, such as streaming services' films, which the browser plays
 * once it has set up what decrypts it: said only while that
 * is under way, or when it failed, and why. Once it plays, there is nothing
 * to say.
 */
export function ProtectedMediaLine({ bridge }: { bridge: DesktopProtectedMedia }) {
  const { t } = useI18n();
  const state = useProtectedMedia(bridge);
  if (state === null || state._tag === "ready") return null;
  return (
    <Section title={t("desktopBrowser.protectedMedia")}>
      <p className="text-sm">
        {state._tag === "settingUp"
          ? t("desktopBrowser.protectedMedia.settingUp")
          : state.reason === "unreachable"
            ? t("desktopBrowser.protectedMedia.unreachable")
            : t("desktopBrowser.protectedMedia.failed")}
      </p>
    </Section>
  );
}

/**
 * Checking spelling in the browser's pages: on, it follows the app's
 * language until the person picks the languages themselves.
 */
export function SpellingSection({ spelling }: { spelling: DesktopSpelling }) {
  const { t, locale } = useI18n();
  const [changing, setChanging] = useState(false);
  const checked: ReadonlyArray<Language> = spelling.chosen ?? [locale];
  const change = (chosen: ReadonlyArray<Language> | null) => {
    setChanging(true);
    void spelling.change(chosen).finally(() => setChanging(false));
  };
  return (
    <SettingSwitch
      setting="spelling"
      checked={checked.length > 0}
      readOnly={changing}
      onChange={(on) => change(on ? null : [])}
    >
      {checked.length > 0 && (
        <fieldset className="flex flex-col">
          <legend className="mb-1 text-xs text-muted-foreground">
            {t("desktopBrowser.inPage.spelling.languages")}
          </legend>
          {LANGUAGES.map((language) => (
            <label
              key={language}
              className="flex min-h-9 items-center gap-3 text-sm pointer-coarse:min-h-11"
            >
              <Checkbox
                checked={checked.includes(language)}
                readOnly={changing}
                onCheckedChange={(on) =>
                  change(
                    LANGUAGES.filter((each) => (each === language ? on : checked.includes(each))),
                  )
                }
              />
              <span className="min-w-0 flex-1 truncate">{LANGUAGE_NAMES[language]}</span>
            </label>
          ))}
        </fieldset>
      )}
    </SettingSwitch>
  );
}

/** The sites that keep data in J3 Bots' browser, which is how the person and their bots stay signed in. */
export function SitesSection({
  signIns,
  connected,
  onSignOutSite,
}: {
  signIns: BrowserSignIns | null;
  connected: boolean;
  onSignOutSite: (site: BrowserSite) => Promise<boolean>;
}) {
  const { t } = useI18n();
  // Sign-outs under way, or that failed. One that is done leaves the list with its site.
  const [signingOut, setSigningOut] = useState<ReadonlyMap<BrowserSite, "pending" | "failed">>(
    new Map(),
  );
  const signOut = (site: BrowserSite) => {
    setSigningOut((held) => new Map(held).set(site, "pending"));
    void onSignOutSite(site).then((done) =>
      setSigningOut((held) => {
        const next = new Map(held);
        if (done) next.delete(site);
        else next.set(site, "failed");
        return next;
      }),
    );
  };
  return (
    <SettingsGroup setting="siteData">
      {signIns === null ? (
        <SkeletonRows />
      ) : signIns.status !== "ready" ? (
        <p className="text-xs text-muted-foreground">
          {t(
            signIns.status === "locked"
              ? "settings.siteSignIns.locked"
              : "settings.siteSignIns.unreadable",
          )}
        </p>
      ) : signIns.sites.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("settings.siteSignIns.none")}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {signIns.sites.map(({ site, tooBig }) => {
            const state = signingOut.get(site);
            return (
              <li
                key={site}
                className="flex items-center gap-3 rounded-md border border-border px-3 py-2"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-sm">{site}</span>
                  {tooBig === true && (
                    <span className="text-2xs text-muted-foreground">
                      {t("settings.siteSignIns.tooBig")}
                    </span>
                  )}
                  <span role="alert" className="text-2xs text-blocked empty:hidden">
                    {state === "failed" && t("settings.siteSignIns.signOutSite.failed", { site })}
                  </span>
                </span>
                <Button
                  size="sm"
                  aria-label={t("settings.siteSignIns.signOutSite.label", { site })}
                  aria-disabled={!connected || state === "pending"}
                  onClick={() => {
                    if (connected && state !== "pending") signOut(site);
                  }}
                >
                  {t("settings.siteSignIns.signOutSite")}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsGroup>
  );
}

/** Clearing the data of every site at once, ruled off at the end: it asks first. */
export function SignOutAll({
  connected,
  onSignOut,
}: {
  connected: boolean;
  onSignOut: () => Promise<boolean>;
}) {
  const { t } = useI18n();
  const [signOut, setSignOut] = useState<"idle" | "pending" | "done" | "failed">("idle");
  return (
    <Section apart>
      <SettingAnchor setting="clearSiteData" className="flex flex-col items-start gap-1.5">
        <Confirm
          trigger={
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={!connected}
              aria-disabled={signOut === "pending"}
            />
          }
          busy={signOut === "pending"}
          title={t("settings.siteSignIns.signOut.title")}
          body={t("settings.siteSignIns.signOut.body")}
          cancel={t("settings.siteSignIns.signOut.cancel")}
          confirm={t("settings.siteSignIns.signOut.confirm")}
          onConfirm={() => {
            setSignOut("pending");
            void onSignOut().then((done) => setSignOut(done ? "done" : "failed"));
          }}
        >
          {t("settings.siteSignIns.signOut")}
        </Confirm>
        <p
          role={signOut === "failed" ? "alert" : "status"}
          className={cn(
            "text-xs empty:hidden",
            signOut === "failed" ? "text-blocked" : "text-muted-foreground",
          )}
        >
          {signOut === "done" && t("settings.siteSignIns.signOut.done")}
          {signOut === "failed" && t("settings.siteSignIns.signOut.failed")}
        </p>
      </SettingAnchor>
    </Section>
  );
}
