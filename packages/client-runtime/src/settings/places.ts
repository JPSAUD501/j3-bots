// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ConnectorId, ProviderId, SecretId, Skill } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";

/**
 * Settings' pages in the order they are listed, in groups set apart by space:
 * the person and the device in front of them, then what the bots run on and
 * use, then this setup. A client lists a page while it has a setting to offer
 * on it (`offeredPages`). `computer` and `phone` are one place, what is about
 * the device itself: a desktop app has the first, the phone app the second.
 */
export const settingsGroups = [
  ["general", "appearance", "notifications", "voice", "computer", "phone"],
  ["accounts", "usage", "connectors", "secrets", "browser"],
  ["devices", "telegram", "where", "about"],
] as const;

/** A page of Settings, named for what a person goes there to do. */
export type SettingsPage = (typeof settingsGroups)[number][number];

/** What opens one level under a page: what is technical, or about one thing the page lists. */
interface SubPages {
  readonly voice: { readonly _tag: "words" };
  readonly accounts:
    | { readonly _tag: "advanced" }
    | { readonly _tag: "account"; readonly providerId: ProviderId };
  readonly connectors:
    | { readonly _tag: "t3code" }
    | {
        readonly _tag: "connector";
        readonly connectorId: ConnectorId;
        /** Starts its sign-in as it opens. */
        readonly signIn: boolean;
      }
    | { readonly _tag: "skill"; readonly scope: Skill["scope"]; readonly name: Skill["name"] };
  readonly secrets:
    | { readonly _tag: "checkup" }
    | { readonly _tag: "add" }
    | {
        readonly _tag: "secret";
        readonly secretId: SecretId;
        /** What listed it, which Back returns to. */
        readonly from: "page" | "checkup";
      };
  /** J3 Browser's own, in the order Chrome's settings have them. */
  readonly browser:
    | { readonly _tag: "defaultBrowser" }
    | { readonly _tag: "import" }
    | { readonly _tag: "privacy" }
    | { readonly _tag: "searchEngine" }
    | { readonly _tag: "startup" }
    | { readonly _tag: "languages" }
    | { readonly _tag: "downloads" }
    | { readonly _tag: "extensions" };
  readonly about: { readonly _tag: "channel" } | { readonly _tag: "licenses" };
}

type SubPageOf<Page> = Page extends keyof SubPages ? SubPages[Page] : never;

/** Somewhere in Settings: a page, or what opens under it, which only its own page has. */
export type SettingsPlace = {
  [Page in SettingsPage]: { readonly page: Page; readonly sub: SubPageOf<Page> | null };
}[SettingsPage];

export type SettingsSubPage = NonNullable<SettingsPlace["sub"]>;

/** A sub-page with a name of its own; the others are named by what they are about, or by the button that opens them. */
export type NamedSubPage = Exclude<
  SettingsSubPage["_tag"],
  "account" | "connector" | "skill" | "secret" | "add"
>;

interface PlaceWords {
  readonly title: string;
  readonly description: string;
}

/** Whether a sub-page has a name of its own, rather than that of what it is about. */
export const isNamedSubPage = (
  sub: SettingsSubPage,
): sub is SettingsSubPage & { readonly _tag: NamedSubPage } =>
  sub._tag !== "account" &&
  sub._tag !== "connector" &&
  sub._tag !== "skill" &&
  sub._tag !== "secret" &&
  sub._tag !== "add";

/** A page's name, in the list and over it, and the line under that name. */
export const settingsPageWords = (page: SettingsPage, { t }: I18n): PlaceWords => ({
  title: t(`settings.page.${page}`),
  description: t(`settings.page.${page}.description`),
});

/** The same of a sub-page with a name of its own. */
export const settingsSubPageWords = (sub: NamedSubPage, { t }: I18n): PlaceWords => ({
  title: t(`settings.sub.${sub}`),
  description: t(`settings.sub.${sub}.description`),
});
