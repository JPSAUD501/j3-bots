// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type SettingsPlace,
  type SettingsSubPage,
  settingsSubPageWords,
} from "@j3-bots/client-runtime/settings";
import { SavedAddress, SavedCard } from "@j3-bots/contracts";
import { LANGUAGE_NAMES } from "@j3-bots/i18n";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { useEffect } from "react";
import { useI18n } from "../../app/context";
import type { DefaultBrowserHandle } from "../../browser/desktop/defaultBrowser";
import { useDesktopBrowser, useDesktopBrowserHere } from "../../browser/desktop/state";
import { deferred } from "../../lib/deferred";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { useDesktopExtensions } from "../../live/desktopExtensions";
import { desktopProtectedMedia } from "../../live/desktopProtectedMedia";
import type { DesktopBrowserExtensions } from "../../shell/data";
import { DefaultBrowserSection } from "../browserImport/DefaultBrowserSection";
import {
  type AddressesWriter,
  type CardsWriter,
  ImportSection,
} from "../browserImport/ImportSection";
import {
  DownloadsSection,
  ExtensionsSection,
  HomeSection,
  ProtectedMediaLine,
  SearchSection,
  SignOutAll,
  SiteSettingsRow,
  SitesSection,
  SpellingSection,
  StartupSection,
} from "../BrowserSettings";
import { ConnectionsSection } from "../ConnectionsSection";
import { secretsReady } from "../secrets/parts";
import { Section } from "../SettingsSection";
import { useSettingPlace } from "./offered";
import type { SettingsAsked } from "./place";
import type { SettingsProps } from "./props";
import { PlaceLink } from "./rows";

/** J3 Link for Chrome's section, fetched as its page first opens. */
const ChromeLink = deferred(() =>
  import("../browserImport/ChromeLinkSection").then((section) => section.ChromeLinkSection),
);

type BrowserSub = Extract<SettingsPlace, { readonly page: "browser" }>["sub"];
type BrowserSubTag = Extract<SettingsSubPage, NonNullable<BrowserSub>>["_tag"];

/**
 * Settings → Browser. In the desktop app, J3 Browser's settings in the order
 * Chrome has them: a row each, with how it stands, which opens a page one
 * level down. In a browser there are only the sites whose data J3 Bots
 * carries, on the page itself.
 */
export function BrowserPage({
  sub,
  data,
  intents,
}: SettingsProps & {
  readonly sub: BrowserSub;
}) {
  const onlySites = useSettingPlace("clearSiteData")?.sub === null;
  switch (sub?._tag) {
    case undefined:
      return onlySites ? (
        <>
          <Sites data={data} intents={intents} />
          <ClearSites data={data} intents={intents} />
        </>
      ) : (
        <BrowserRows data={data} intents={intents} />
      );
    case "defaultBrowser":
      return intents.browserImport === undefined ? null : (
        <DefaultBrowserSection handle={intents.browserImport.defaultBrowser} />
      );
    case "import":
      return <BringIn data={data} intents={intents} />;
    case "privacy":
      return (
        <>
          {intents.openSiteSettings !== undefined && (
            <SiteSettingsRow open={intents.openSiteSettings} />
          )}
          <Sites data={data} intents={intents} />
          {intents.connections !== undefined && (
            <ConnectionsSection connections={intents.connections} />
          )}
          <ClearSites data={data} intents={intents} />
        </>
      );
    case "searchEngine":
      return intents.browserSearch === undefined ? null : (
        <SearchSection browser={intents.browserSearch} />
      );
    case "startup":
      return (
        <>
          {intents.startup !== undefined && <StartupSection startup={intents.startup} />}
          {intents.home !== undefined && <HomeSection home={intents.home} />}
        </>
      );
    case "languages":
      return intents.spelling === undefined ? null : (
        <SpellingSection spelling={intents.spelling} />
      );
    case "downloads":
      return intents.browserDownloads === undefined ? null : (
        <DownloadsSection browser={intents.browserDownloads} />
      );
    case "extensions":
      return intents.browserExtensions === undefined ? null : (
        <ExtensionsSection {...intents.browserExtensions} />
      );
  }
}

/** The first page: a row for each part, and what holds protected video back while something does. */
function BrowserRows({ data, intents }: SettingsProps) {
  const { t, plural } = useI18n();
  const signIns = data.browserSignIns;
  const sites =
    signIns?._tag === "ready" && signIns.value.status === "ready"
      ? signIns.value.sites.length
      : null;
  const onOpen = intents.showSettingsPlace;
  return (
    <>
      <Section>
        <div className="flex flex-col">
          {intents.browserImport !== undefined && (
            <>
              <DefaultBrowserRow handle={intents.browserImport.defaultBrowser} onOpen={onOpen} />
              <SubPageRow sub="import" onOpen={onOpen} />
            </>
          )}
          <SubPageRow
            sub="privacy"
            now={
              sites === null
                ? undefined
                : sites === 0
                  ? t("settings.browser.sites.none")
                  : plural("settings.browser.sites", sites)
            }
            onOpen={onOpen}
          />
          {intents.browserSearch !== undefined && (
            <SearchEngineRow browser={intents.browserSearch} onOpen={onOpen} />
          )}
          {(intents.startup !== undefined || intents.home !== undefined) && (
            <SubPageRow
              sub="startup"
              now={
                intents.startup === undefined
                  ? undefined
                  : t(`desktopBrowser.startup.${intents.startup.chosen._tag}`)
              }
              onOpen={onOpen}
            />
          )}
          {intents.spelling !== undefined && (
            <LanguagesRow chosen={intents.spelling.chosen} onOpen={onOpen} />
          )}
          {intents.browserDownloads !== undefined && (
            <DownloadsRow browser={intents.browserDownloads} onOpen={onOpen} />
          )}
          {intents.browserExtensions !== undefined && (
            <ExtensionsRow {...intents.browserExtensions} onOpen={onOpen} />
          )}
        </div>
      </Section>
      {desktopProtectedMedia !== null && <ProtectedMediaLine bridge={desktopProtectedMedia} />}
    </>
  );
}

interface RowProps {
  readonly onOpen: (place: SettingsPlace) => void;
}

/** The way to one part of the browser's settings, with how it stands under its name. */
function SubPageRow({
  sub,
  now,
  onOpen,
}: RowProps & { readonly sub: BrowserSubTag; readonly now?: string | undefined }) {
  const i18n = useI18n();
  return (
    <PlaceLink
      to={{ page: "browser", sub: { _tag: sub } }}
      label={settingsSubPageWords(sub, i18n).title}
      {...(now === undefined ? undefined : { hint: now })}
      onOpen={onOpen}
    />
  );
}

function DefaultBrowserRow({
  handle,
  onOpen,
}: RowProps & { readonly handle: DefaultBrowserHandle }) {
  const { t } = useI18n();
  const { refresh, state } = handle;
  // The person may have changed it in the system's settings since.
  useEffect(refresh, []);
  const is = state?.isDefault;
  return (
    <SubPageRow
      sub="defaultBrowser"
      now={is === "yes" || is === "no" ? t(`settings.browser.default.${is}`) : undefined}
      onOpen={onOpen}
    />
  );
}

function SearchEngineRow({
  browser,
  onOpen,
}: RowProps & { readonly browser: DesktopBrowserBridge }) {
  const bar = useDesktopBrowser(browser)?.addressBar;
  return (
    <SubPageRow
      sub="searchEngine"
      now={bar?.engines.find(({ id }) => id === bar.engine)?.name}
      onOpen={onOpen}
    />
  );
}

function LanguagesRow({
  chosen,
  onOpen,
}: RowProps & Pick<NonNullable<SettingsProps["intents"]["spelling"]>, "chosen">) {
  const { t, locale } = useI18n();
  const checked = chosen ?? [locale];
  return (
    <SubPageRow
      sub="languages"
      now={
        checked.length === 0
          ? t("settings.browser.spelling.off")
          : checked.map((language) => LANGUAGE_NAMES[language]).join(", ")
      }
      onOpen={onOpen}
    />
  );
}

function DownloadsRow({ browser, onOpen }: RowProps & { readonly browser: DesktopBrowserBridge }) {
  const { t } = useI18n();
  const settings = useDesktopBrowserHere(browser)?.downloadSettings;
  return (
    <SubPageRow
      sub="downloads"
      now={settings?.ask === true ? t("settings.browser.downloads.ask") : settings?.folder}
      onOpen={onOpen}
    />
  );
}

function ExtensionsRow({ extensions, onOpen }: RowProps & DesktopBrowserExtensions) {
  const { t, plural } = useI18n();
  const state = useDesktopExtensions(extensions);
  const on =
    state === null || state.unavailable !== null
      ? null
      : state.extensions.filter((extension) => extension.on).length;
  return (
    <SubPageRow
      sub="extensions"
      now={
        on === null
          ? undefined
          : on === 0
            ? t("settings.browser.extensions.none")
            : plural("settings.browser.extensions", on)
      }
      onOpen={onOpen}
    />
  );
}

/** The sites that keep data, each with its own Clear data; a server older than the list has none. */
function Sites({ data, intents }: SettingsProps) {
  const signIns = data.browserSignIns;
  return signIns?._tag === "unsupported" ? null : (
    <SitesSection
      signIns={signIns?._tag === "ready" ? signIns.value : null}
      connected={data.connected}
      onSignOutSite={intents.signOutSite}
    />
  );
}

/** Sign-ins locked with the secrets can be cleared only once the secrets can be read. */
function ClearSites({ data, intents }: SettingsProps) {
  const signIns = data.browserSignIns;
  const locked = signIns?._tag === "ready" && signIns.value.status === "locked";
  return <SignOutAll connected={data.connected && !locked} onSignOut={intents.signOutBrowser} />;
}

const decodeAddress = Schema.decodeUnknownOption(SavedAddress);
const decodeCard = Schema.decodeUnknownOption(SavedCard);

const passwordsFile = {
  page: "secrets",
  sub: null,
  setting: "passwordsFile",
} as const satisfies SettingsAsked;

/**
 * Another browser's data, brought in once, or kept in step by J3 Link for
 * Chrome; and the way to a file of passwords, which is with the secrets.
 */
function BringIn({ data, intents }: SettingsProps) {
  const { t } = useI18n();
  const { browserImport, secrets } = intents;
  if (browserImport === undefined) return null;
  const ready = secretsReady(data.secrets);
  const addresses: AddressesWriter | null =
    data.addresses && ready
      ? (found) =>
          secrets
            .importAddresses(
              found.flatMap((fields) => Option.toArray(decodeAddress(Redacted.make(fields)))),
            )
            .then((result) => (result._tag === "done" ? result.value : null))
      : null;
  const cards: CardsWriter | null =
    data.cards && ready
      ? (found) =>
          secrets
            .importCards(
              found.flatMap((fields) => Option.toArray(decodeCard(Redacted.make(fields)))),
            )
            .then((result) => (result._tag === "done" ? result.value : null))
      : null;
  return (
    <>
      <ImportSection
        bridge={browserImport.bridge}
        bookmarks={browserImport.bookmarks}
        addresses={addresses}
        cards={cards}
      />
      <ChromeLink.Component connected={data.connected} onSignOutSite={intents.signOutSite} />
      <PlaceLink
        to={passwordsFile}
        label={t("desktopBrowser.import.passwords.title")}
        onOpen={intents.showSettingsPlace}
      />
    </>
  );
}
