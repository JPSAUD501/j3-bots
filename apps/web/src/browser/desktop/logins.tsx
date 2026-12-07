// SPDX-License-Identifier: AGPL-3.0-or-later
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { SecretsResult, SecretsView } from "@j3-bots/client-runtime";
import {
  type BrowserLoginOffer,
  type BrowserTabRef,
  type LoginOfferMatch,
  type LoginSaveOutcome,
  type OfferLeak,
  type PersonFillOutcome,
  type Secret,
  type SecretId,
  siteOriginOf,
} from "@j3-bots/contracts";
import type {
  BrowserAutofill,
  DesktopBrowserCommand,
  DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { KeyRoundIcon } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import type { SecretsIntents } from "../../components/secrets/parts";
import { useSecretsFailureText } from "../../components/secrets/parts";
import { Button } from "../../components/ui/button";
import {
  alertPanel,
  dialogActions,
  dialogBackdrop,
  dialogDescription,
  dialogTitle,
} from "../../components/ui/dialog";
import { MenuItem } from "../../components/ui/menu";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { cn } from "../../lib/cn";
import { usePasswordCheckup, usePersonLogins, useSiteSignIns } from "../context";
import { control, popup } from "./controls";
import { lookNow } from "./overlayLook";
import { PageStrip } from "./PageStrip";
import { Icon } from "../../components/ui/icon";

// The person's own logins in the desktop's browser (decision 0114): after
// they sign in on a site, the strip above the page offers to save the login
// in Secrets, for them; on a page of a site they saved one for, the app lists
// them under the sign-in field the person is in, and a key in the address bar
// does too, and the one picked is filled. The app takes what they sent, and
// the server has the app type it; neither value ever comes to this page. A
// sign-in with a password found in a data breach is warned about, as Chrome
// does (decision 0176): the server checks it, from what the app holds.

/** What the desktop's browser asks of the person's logins. */
export interface BrowserLogins {
  /** The person's logins, as their secrets list them. */
  readonly saved: ReadonlyArray<Secret>;
  readonly match: SecretsIntents["matchOffer"];
  readonly save: SecretsIntents["saveFromTab"];
  /** The person's logins on a tab's page, by their user names. */
  readonly accounts: SecretsIntents["accountsForTab"];
  readonly fill: SecretsIntents["fillTab"];
  /**
   * Signs in with a login where a site asks over HTTP (decision 0162); none
   * while the server does not (`siteSignIns`).
   */
  readonly signIn: SecretsIntents["signInTab"] | null;
  /**
   * Whether a sign-in's password was found in a data breach (decision 0176);
   * none while the server does not check (`passwordCheckup`).
   */
  readonly checkLeak: SecretsIntents["checkOffer"] | null;
}

/**
 * The person's logins for the desktop's browser, from their secrets; none
 * while the server does not save and fill them, or the secrets cannot be
 * used.
 */
export function useBrowserLogins(secrets: {
  readonly view: SecretsView;
  readonly intents: Pick<
    SecretsIntents,
    "matchOffer" | "checkOffer" | "saveFromTab" | "accountsForTab" | "fillTab" | "signInTab"
  >;
}): BrowserLogins | undefined {
  const on = usePersonLogins();
  const signIns = useSiteSignIns();
  const checkup = usePasswordCheckup();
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
            accounts: intents.accountsForTab,
            fill: intents.fillTab,
            signIn: signIns ? intents.signInTab : null,
            checkLeak: checkup ? intents.checkOffer : null,
          },
    [on, signIns, checkup, list, intents],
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

/** A sign-in on a tab with a password found in a data breach, to warn the person of. */
export interface LeakWarning {
  readonly tab: BrowserTabRef;
  /** The offer the sign-in made: each is warned about once. */
  readonly offer: BrowserLoginOffer;
  /** The site it was sent to. */
  readonly origin: string;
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

/**
 * The strip's offer to save the login the person just signed in with, as
 * the app noticed it: the site and the username, Save and Not now. The
 * server compares it with the saved logins first: one saved already is not
 * offered, and a new password for a saved one is offered as an update. A
 * comparison that fails offers to save it. Meanwhile the server checks its
 * password for leaks, saved or not, and one found in a breach is warned
 * about (`onLeak`).
 */
export function LoginOfferStrip({
  tab,
  logins,
  command,
  onNotice,
  onLeak,
}: {
  readonly tab: DesktopBrowserTab;
  readonly logins: BrowserLogins;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onNotice: (notice: LoginNotice) => void;
  readonly onLeak: (warning: LeakWarning) => void;
}) {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  const [saving, setSaving] = useState(false);
  const [match, setMatch] = useState<LoginOfferMatch | null>(null);
  const offer = tab.loginOffer;
  const offerId = offer?.id ?? null;
  const origin = offer?.origin ?? null;
  // The strip is drawn anew for each offer, whose password is checked once.
  const leakCheck = useRef<Promise<OfferLeak | null> | null>(null);
  const warn = useEffectEvent(onLeak);
  // Each offer is compared once: the strip is drawn anew for the next one.
  useEffect(() => {
    if (offerId === null || origin === null) return;
    let current = true;
    const { checkLeak } = logins;
    if (leakCheck.current === null) {
      leakCheck.current =
        checkLeak === null
          ? Promise.resolve(null)
          : checkLeak(tab.ref, offerId).then((result) =>
              result._tag === "done" ? result.value : null,
            );
      void leakCheck.current.then((leak) => {
        if (leak === "leaked") warn({ tab: tab.ref, offer: offerId, origin });
      });
    }
    const checked = leakCheck.current;
    void logins.match(tab.ref, offerId).then((result) => {
      if (!current) return;
      const found = result._tag === "done" ? result.value : "new";
      // Saved already: nothing to ask, and the app forgets it once its password is checked.
      if (found === "same") {
        void checked.then(() =>
          command({ _tag: "dismissLoginOffer", tab: tab.ref, offer: offerId }),
        );
      }
      setMatch(found);
    });
    return () => {
      current = false;
    };
  }, [logins, command, tab.ref, offerId, origin]);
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
  const dismiss = () => command({ _tag: "dismissLoginOffer", tab: tab.ref, offer: offer.id });
  return (
    <PageStrip
      icon={<Icon icon={KeyRoundIcon} />}
      label={t("desktopBrowser.logins.offer.label")}
      onDismiss={() => {
        if (!saving) dismiss();
      }}
      actions={
        <>
          <Button size="sm" disabled={saving} onClick={dismiss}>
            {t("desktopBrowser.logins.offer.notNow")}
          </Button>
          <Button size="sm" variant="primary" disabled={saving} onClick={save}>
            {t(
              updating
                ? "desktopBrowser.logins.offer.updateSave"
                : "desktopBrowser.logins.offer.save",
            )}
          </Button>
        </>
      }
    >
      {t(updating ? "desktopBrowser.logins.offer.update" : "desktopBrowser.logins.offer")}{" "}
      <span className="text-muted-foreground">
        {t("desktopBrowser.logins.offer.detail", {
          username: offer.username,
          site: hostOf(offer.origin),
        })}
      </span>
    </PageStrip>
  );
}

/**
 * Chrome's warning after a sign-in with a password found in a data breach
 * (decision 0176), over the browser's window: Change password opens the
 * site's page for changing it, by the address sites keep for that
 * (`/.well-known/change-password`), in a new tab beside this one.
 */
export function LeakDialog({
  warning,
  onClose,
  command,
}: {
  readonly warning: LeakWarning | null;
  readonly onClose: () => void;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  // The last one warned about, which the dialog keeps showing as it closes.
  const [last, setLast] = useState(warning);
  if (warning !== null && warning !== last) setLast(warning);
  const shown = warning ?? last;
  const change = () => {
    if (warning === null) return;
    command({
      _tag: "open",
      input: new URL("/.well-known/change-password", warning.origin).href,
      beside: warning.tab,
    });
    onClose();
  };
  return (
    <AlertDialog.Root open={warning !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className={cn(dialogBackdrop, "z-50")} />
        <AlertDialog.Popup className={cn(alertPanel("sm"), "z-50")}>
          <AlertDialog.Title className={dialogTitle}>
            {t("desktopBrowser.logins.leak.title")}
          </AlertDialog.Title>
          <AlertDialog.Description className={dialogDescription}>
            {t("desktopBrowser.logins.leak.body", {
              site: shown === null ? "" : hostOf(shown.origin),
            })}
          </AlertDialog.Description>
          <div className={dialogActions}>
            <AlertDialog.Close render={<Button />}>
              {t("desktopBrowser.logins.leak.close")}
            </AlertDialog.Close>
            <Button variant="primary" onClick={change}>
              {t("desktopBrowser.logins.leak.change")}
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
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
    <PageStrip
      icon={<Icon icon={KeyRoundIcon} />}
      label={t("desktopBrowser.logins.notice.label")}
      onDismiss={onClose}
      closeLabel={t("desktopBrowser.logins.notice.close")}
      live
    >
      {text}
    </PageStrip>
  );
}

/**
 * The key in the address bar, on a page of a site the person saved a login
 * for: it lists them by account, as the person knows them, and the one
 * chosen is filled into the page, which then has the keys, in the filled
 * field, as a browser's autofill leaves them.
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
  const accounts = useAccounts(logins.accounts, tab, fitting);
  const trigger = useRef<HTMLButtonElement>(null);
  // A login picked from the list: the host hands the page the keys once it is filled, so the
  // list gives none back to the key, which would take them from the field.
  const picked = useRef(false);
  const fill = (id: SecretId) => {
    picked.current = true;
    const at = { tab: tab.ref, url: tab.url };
    void logins.fill(tab.ref, id).then((result: SecretsResult<PersonFillOutcome>) => {
      const text =
        result._tag === "done" ? filledText(result.value, t) : failureText(result.failure);
      if (text === null) return;
      // Nothing was filled: the keys go back where the person was.
      trigger.current?.focus();
      onNotice({ ...at, text });
    });
  };
  const rows = loginRows(fitting, accounts);
  return (
    <MenuPrimitive.Root
      onOpenChange={(open) => {
        if (open) picked.current = false;
        onOpen(open);
      }}
    >
      <MenuPrimitive.Trigger
        ref={trigger}
        className={cn(control, "-me-2 size-7")}
        aria-label={t("desktopBrowser.logins.key")}
        title={t("desktopBrowser.logins.key")}
      >
        <Icon icon={KeyRoundIcon} />
      </MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner side="bottom" align="end" sideOffset={10} className="z-50">
          <MenuPrimitive.Popup finalFocus={() => !picked.current} className={cn(popup, "min-w-56")}>
            <MenuPrimitive.Group>
              <MenuPrimitive.GroupLabel className="px-2.5 pt-1 pb-1.5 text-xs text-muted-foreground">
                {t("desktopBrowser.logins.key.heading", { site: hostOf(tab.url) })}
              </MenuPrimitive.GroupLabel>
              {rows.map(({ id, label, aside }) => (
                <MenuItem key={id} onClick={() => fill(id)}>
                  <span className="truncate">{label}</span>
                  {aside !== null && (
                    <span className="ms-auto truncate ps-3 text-xs text-muted-foreground">
                      {aside}
                    </span>
                  )}
                </MenuItem>
              ))}
            </MenuPrimitive.Group>
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

/** A row of the key's list: a login by its account, or by its name when it has none. */
export interface LoginRow {
  readonly id: SecretId;
  readonly label: string;
  /** Its name, beside a label another row has too, to tell the two apart. */
  readonly aside: string | null;
}

/** The key's rows for `fitting`, by the accounts read for them (`null`: none read yet). */
export function loginRows(
  fitting: ReadonlyArray<Secret>,
  accounts: ReadonlyMap<SecretId, string> | null,
): ReadonlyArray<LoginRow> {
  const labelled = fitting.map((secret) => {
    const account = accounts?.get(secret.id) ?? "";
    return { secret, label: account === "" ? secret.name : account };
  });
  return labelled.map(({ secret, label }) => ({
    id: secret.id,
    label,
    aside:
      label !== secret.name &&
      labelled.some((other) => other.secret !== secret && other.label === label)
        ? secret.name
        : null,
  }));
}

/**
 * The user names of the person's logins on the tab's page, by login, read
 * as the key shows and again as its page or the logins change; null until
 * read, or when they cannot be, and the list names the logins by name.
 */
function useAccounts(
  read: BrowserLogins["accounts"],
  tab: DesktopBrowserTab,
  fitting: ReadonlyArray<Secret>,
): ReadonlyMap<SecretId, string> | null {
  // What the answer is for: the page, and the logins as they are, so one renamed or given
  // another user name is read again.
  // The server answers for the page's origin: another address on it is the same answer.
  const origin = URL.parse(tab.url)?.origin ?? tab.url;
  const asked = [
    tab.ref,
    origin,
    ...fitting.map((secret) => `${secret.id}@${DateTime.toEpochMillis(secret.updatedAt)}`),
  ].join("\n");
  const [accounts, setAccounts] = useState<{
    readonly asked: string;
    readonly names: ReadonlyMap<SecretId, string>;
  } | null>(null);
  const { ref } = tab;
  useEffect(() => {
    let current = true;
    void read(ref).then((result) => {
      if (!current || result._tag !== "done") return;
      setAccounts({
        asked,
        names: new Map(result.value.map((account) => [account.id, account.username])),
      });
    });
    return () => {
      current = false;
    };
  }, [read, ref, asked]);
  return accounts !== null && accounts.asked === asked ? accounts.names : null;
}

/** The most a row under a field may say, as the app takes it. */
const ROW_TEXT = 300;

/**
 * Answers the app's asks for the person's logins under a sign-in field of
 * the page (decision 0114): lists their logins for its origin, by user name
 * as the key does, and fills the one picked. Nothing is listed while they
 * have none for the page, nor in a private tab; a fill that is refused says
 * why. Under a field for a new password, where a login can be saved, it
 * offers a strong password, which the app makes and puts in when picked:
 * it never comes to this page.
 */
export function useLoginAutofill({
  bridge,
  logins,
  tabs,
  command,
  onNotice,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly logins: BrowserLogins | undefined;
  /** The browser's tabs now: what the page asking is, and the notice's page. */
  readonly tabs: ReadonlyArray<DesktopBrowserTab>;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onNotice: (notice: LoginNotice) => void;
}): void {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  /** What the latest ask listed, by row: what a pick names. */
  const listed = useRef(new Map<string, ReadonlyArray<SecretId>>());
  /** The latest ask that listed a strong password to suggest, whose pick has the app make one. */
  const suggesting = useRef<string | null>(null);
  const heard = useEffectEvent((autofill: BrowserAutofill) => {
    if (logins === undefined) return;
    switch (autofill._tag) {
      case "asked": {
        const { ask } = autofill;
        if (autofill.kind === "newPassword") {
          // Where a login can be saved for the person: the one made is offered to save once sent.
          const tab = tabs.find((each) => each.ref === autofill.tab);
          const origin = tab === undefined ? null : URL.parse(tab.url)?.origin;
          if (tab === undefined || tab.private || origin === undefined || origin === null) return;
          if (Option.isNone(siteOriginOf(origin))) return;
          suggesting.current = ask;
          listed.current = new Map();
          command({
            _tag: "showAutofill",
            ask,
            rows: [t("desktopBrowser.logins.suggested")],
            look: lookNow(),
          });
          return;
        }
        if (autofill.kind !== "login") return;
        const tab = tabs.find((each) => each.ref === autofill.tab);
        const fitting = tab === undefined ? [] : loginsFor(logins, tab).slice(0, 50);
        if (tab === undefined || fitting.length === 0) return;
        void logins.accounts(tab.ref).then((result) => {
          const rows = loginRows(
            fitting,
            result._tag === "done"
              ? new Map(result.value.map((account) => [account.id, account.username]))
              : null,
          );
          listed.current = new Map([[ask, rows.map((row) => row.id)]]);
          command({
            _tag: "showAutofill",
            ask,
            rows: rows.map(({ label, aside }) =>
              (aside === null ? label : `${label} · ${aside}`).slice(0, ROW_TEXT),
            ),
            look: lookNow(),
          });
        });
        return;
      }
      case "picked": {
        if (suggesting.current === autofill.ask) {
          suggesting.current = null;
          command({ _tag: "suggestPassword", tab: autofill.tab });
          return;
        }
        const id = listed.current.get(autofill.ask)?.[autofill.row];
        listed.current = new Map();
        const url = tabs.find((each) => each.ref === autofill.tab)?.url;
        if (id === undefined || url === undefined) return;
        const { tab } = autofill;
        void logins.fill(tab, id).then((result) => {
          const text =
            result._tag === "done" ? filledText(result.value, t) : failureText(result.failure);
          if (text !== null) onNotice({ tab, url, text });
        });
        return;
      }
    }
  });
  useEffect(() => bridge.onAutofill(heard), [bridge]);
}
