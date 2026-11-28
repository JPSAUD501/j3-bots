// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { SecretsResult, SecretsView } from "@j3-bots/client-runtime";
import {
  type BrowserTabRef,
  type LoginOfferMatch,
  type LoginSaveOutcome,
  type PersonFillOutcome,
  type Secret,
  type SecretId,
  siteOriginOf,
} from "@j3-bots/contracts";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import * as Option from "effect/Option";
import { KeyRoundIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../../app/context";
import type { SecretsIntents } from "../../components/secrets/parts";
import { useSecretsFailureText } from "../../components/secrets/parts";
import { Button } from "../../components/ui/button";
import { MenuItem } from "../../components/ui/menu";
import { cn } from "../../lib/cn";
import { usePersonLogins } from "../context";
import { control, popup } from "./controls";

// The person's own logins in the desktop's browser (decision 0114): after
// they sign in on a site, the strip above the page offers to save the login
// in Secrets, for them; on a page of a site they saved one for, a key in the
// address bar fills it. The app takes what they sent, and the server has the
// app type it; neither value ever comes to this page.

/** What the desktop's browser asks of the person's logins. */
export interface BrowserLogins {
  /** The person's logins, as their secrets list them. */
  readonly saved: ReadonlyArray<Secret>;
  readonly match: SecretsIntents["matchOffer"];
  readonly save: SecretsIntents["saveFromTab"];
  readonly fill: SecretsIntents["fillTab"];
}

/**
 * The person's logins for the desktop's browser, from their secrets; none
 * while the server does not save and fill them, or the secrets cannot be
 * used.
 */
export function useBrowserLogins(secrets: {
  readonly view: SecretsView;
  readonly intents: Pick<SecretsIntents, "matchOffer" | "saveFromTab" | "fillTab">;
}): BrowserLogins | undefined {
  const on = usePersonLogins();
  const { view, intents } = secrets;
  const list = view._tag === "ready" && view.status.state === "ready" ? view.secrets : null;
  return useMemo(
    () =>
      !on || list === null
        ? undefined
        : {
            saved: list.filter((secret) => secret.forYou && secret.kind._tag === "login"),
            match: intents.matchOffer,
            save: intents.saveFromTab,
            fill: intents.fillTab,
          },
    [on, list, intents],
  );
}

/** The logins saved for the exact origin of the tab's page, by name. */
export const loginsFor = (logins: BrowserLogins, tab: DesktopBrowserTab): ReadonlyArray<Secret> => {
  if (tab.private) return [];
  const origin = Option.getOrNull(siteOriginOf(URL.parse(tab.url)?.origin ?? ""));
  if (origin === null) return [];
  return logins.saved
    .filter((secret) => secret.kind._tag === "login" && secret.kind.origins.includes(origin))
    .toSorted((a, b) => a.name.localeCompare(b.name));
};

/**
 * The site a login is for, as the person reads it: the origin's host, with
 * its port, since a login is kept for that exact origin.
 */
const hostOf = (url: string): string => URL.parse(url)?.host ?? url;

/** A line about a login on one page of a tab: it goes when the tab moves on. */
export interface LoginNotice {
  readonly tab: BrowserTabRef;
  readonly url: string;
  readonly text: string;
}

/** The sentence for what saving a login did. */
const savedText = (outcome: LoginSaveOutcome, t: ReturnType<typeof useI18n>["t"]): string => {
  switch (outcome) {
    case "added":
      return t("desktopBrowser.logins.saved");
    case "updated":
      return t("desktopBrowser.logins.updated");
    case "unchanged":
      return t("desktopBrowser.logins.unchanged");
  }
};

/** Why a login was not filled, in a sentence; null when it was. */
const filledText = (
  outcome: PersonFillOutcome,
  t: ReturnType<typeof useI18n>["t"],
): string | null => {
  if (outcome._tag === "filled") return null;
  switch (outcome.reason) {
    case "origin":
      return t("desktopBrowser.logins.refused.origin");
    case "insecure":
      return t("desktopBrowser.logins.refused.insecure");
    case "loading":
      return t("desktopBrowser.logins.refused.loading");
    case "navigated":
      return t("desktopBrowser.logins.refused.navigated");
    case "field":
      return t("desktopBrowser.logins.refused.field");
    case "held":
      return t("desktopBrowser.logins.refused.held");
    case "bots":
      return t("desktopBrowser.logins.refused.bots");
  }
};

const stripClass = "flex h-11 shrink-0 items-center justify-end px-2";
const pillClass =
  "flex h-9 min-w-0 items-center gap-2 rounded-full border border-border bg-surface ps-3 pe-1 text-sm shadow-raised";
const closeClass =
  "pressable-round inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4";

/**
 * The strip's offer to save the login the person just signed in with, as
 * the app noticed it: the site and the username, Save and Not now. The
 * server compares it with the saved logins first: one saved already is not
 * offered, and a new password for a saved one is offered as an update. A
 * comparison that fails offers to save it.
 */
export function LoginOfferStrip({
  tab,
  logins,
  command,
  onNotice,
}: {
  readonly tab: DesktopBrowserTab;
  readonly logins: BrowserLogins;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onNotice: (notice: LoginNotice) => void;
}) {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  const [saving, setSaving] = useState(false);
  const [match, setMatch] = useState<LoginOfferMatch | null>(null);
  const offer = tab.loginOffer;
  const offerId = offer?.id ?? null;
  // Each offer is compared once: the strip is drawn anew for the next one.
  useEffect(() => {
    if (offerId === null) return;
    let current = true;
    void logins.match(tab.ref, offerId).then((result) => {
      if (!current) return;
      const found = result._tag === "done" ? result.value : "new";
      // Saved already: nothing to ask, and the app forgets it now.
      if (found === "same") command({ _tag: "dismissLoginOffer", tab: tab.ref, offer: offerId });
      setMatch(found);
    });
    return () => {
      current = false;
    };
  }, [logins, command, tab.ref, offerId]);
  if (offer === null || match === null || match === "same") return null;
  const updating = match === "changed";
  const notice = (text: string) => onNotice({ tab: tab.ref, url: tab.url, text });
  const save = () => {
    setSaving(true);
    void logins.save(tab.ref, offer.id).then((result) => {
      setSaving(false);
      notice(
        result._tag === "done"
          ? savedText(result.value.outcome, t)
          : // The offer ended meanwhile: it expired, or the page signed in again.
            result.failure._tag === "refused" &&
              result.failure.error._tag === "NotFound" &&
              result.failure.error.resource === "browser-tab"
            ? t("desktopBrowser.logins.offerGone")
            : failureText(result.failure),
      );
    });
  };
  return (
    <div className="flex h-13 shrink-0 items-center justify-end px-2">
      <div
        className="flex min-w-0 items-center gap-2.5 rounded-xl border border-border bg-surface py-1.5 ps-3 pe-1.5 shadow-raised"
        role="region"
        aria-label={t("desktopBrowser.logins.offer.label")}
      >
        <KeyRoundIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-col leading-tight">
          <span className="truncate text-sm">
            {t(updating ? "desktopBrowser.logins.offer.update" : "desktopBrowser.logins.offer")}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {t("desktopBrowser.logins.offer.detail", {
              username: offer.username,
              site: hostOf(offer.origin),
            })}
          </span>
        </span>
        <Button size="sm" variant="primary" className="h-7" disabled={saving} onClick={save}>
          {t(
            updating
              ? "desktopBrowser.logins.offer.updateSave"
              : "desktopBrowser.logins.offer.save",
          )}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7"
          disabled={saving}
          onClick={() => command({ _tag: "dismissLoginOffer", tab: tab.ref, offer: offer.id })}
        >
          {t("desktopBrowser.logins.offer.notNow")}
        </Button>
      </div>
    </div>
  );
}

/** A line in the strip about a login on this page, until it is closed or the tab moves on. */
export function LoginNoticeStrip({
  text,
  onClose,
}: {
  readonly text: string;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className={stripClass}>
      <div className={pillClass} role="status">
        <KeyRoundIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate">{text}</span>
        <button
          type="button"
          className={closeClass}
          aria-label={t("desktopBrowser.logins.notice.close")}
          onClick={onClose}
        >
          <XIcon />
        </button>
      </div>
    </div>
  );
}

/**
 * The key in the address bar, on a page of a site the person saved a login
 * for: it lists them by name, and the one chosen is filled into the page.
 */
export function LoginKey({
  tab,
  logins,
  fitting,
  onNotice,
  onOpen,
}: {
  readonly tab: DesktopBrowserTab;
  readonly logins: BrowserLogins;
  /** The logins for the page's origin, as `loginsFor` gives them. */
  readonly fitting: ReadonlyArray<Secret>;
  readonly onNotice: (notice: LoginNotice) => void;
  /** The list opens or closes, over the page. */
  readonly onOpen: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  const fill = (id: SecretId) => {
    const at = { tab: tab.ref, url: tab.url };
    void logins.fill(tab.ref, id).then((result: SecretsResult<PersonFillOutcome>) => {
      const text =
        result._tag === "done" ? filledText(result.value, t) : failureText(result.failure);
      if (text !== null) onNotice({ ...at, text });
    });
  };
  return (
    <MenuPrimitive.Root onOpenChange={onOpen}>
      <MenuPrimitive.Trigger
        className={cn(control, "-me-2 size-7")}
        aria-label={t("desktopBrowser.logins.key")}
        title={t("desktopBrowser.logins.key")}
      >
        <KeyRoundIcon />
      </MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner side="bottom" align="end" sideOffset={10} className="z-50">
          <MenuPrimitive.Popup className={cn(popup, "min-w-56")}>
            <MenuPrimitive.Group>
              <MenuPrimitive.GroupLabel className="px-2.5 pt-1 pb-1.5 text-xs text-muted-foreground">
                {t("desktopBrowser.logins.key.heading", { site: hostOf(tab.url) })}
              </MenuPrimitive.GroupLabel>
              {fitting.map((secret) => (
                <MenuItem key={secret.id} onClick={() => fill(secret.id)}>
                  <span className="truncate">{secret.name}</span>
                </MenuItem>
              ))}
            </MenuPrimitive.Group>
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}
