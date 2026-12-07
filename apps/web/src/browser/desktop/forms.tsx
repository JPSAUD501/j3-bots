// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SecretsView } from "@j3-bots/client-runtime";
import type {
  BrowserTabRef,
  FormKind,
  FormOfferMatch,
  PersonFormOutcome,
  SecretId,
} from "@j3-bots/contracts";
import type {
  AutofillLook,
  BrowserAutofill,
  DesktopBrowserCommand,
  DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import { CreditCardIcon, MapPinIcon } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import type { SecretsIntents } from "../../components/secrets/parts";
import { useSecretsFailureText } from "../../components/secrets/parts";
import { Button } from "../../components/ui/button";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { usePersonAddresses, usePersonCards } from "../context";
import { PageStrip } from "./PageStrip";
import { Icon } from "../../components/ui/icon";

// The person's own addresses and cards in the desktop's browser (decisions
// 0144 and 0146): after they send a form with one, the strip above the page
// offers to save it in Secrets, for them; in a field one fills, the app lists
// the saved ones under it, and the one picked fills the form. The app takes
// what they sent and fills what they pick, with the server between; no
// address or card ever comes to this page, only the line that names it.

/** What the desktop's browser asks of the person's addresses and cards. */
export interface BrowserForms {
  /** Whether the server keeps cards too: a card field's ask goes unanswered when not. */
  readonly cards: boolean;
  readonly entries: SecretsIntents["autofillForTab"];
  readonly fill: SecretsIntents["fillFormTab"];
  readonly match: SecretsIntents["matchFormOffer"];
  readonly save: SecretsIntents["saveFormFromTab"];
}

/**
 * The person's addresses and cards for the desktop's browser; none while the
 * server keeps neither, or the secrets cannot be used.
 */
export function useBrowserForms(secrets: {
  readonly view: SecretsView;
  readonly intents: Pick<
    SecretsIntents,
    "autofillForTab" | "fillFormTab" | "matchFormOffer" | "saveFormFromTab"
  >;
}): BrowserForms | undefined {
  const on = usePersonAddresses();
  const cards = usePersonCards();
  const { view, intents } = secrets;
  const ready = view._tag === "ready" && view.status.state === "ready";
  return useMemo(
    () =>
      !on || !ready
        ? undefined
        : {
            cards,
            entries: intents.autofillForTab,
            fill: intents.fillFormTab,
            match: intents.matchFormOffer,
            save: intents.saveFormFromTab,
          },
    [on, cards, ready, intents],
  );
}

/** A line about an address or a card on one page of a tab: it goes when the tab moves on. */
export interface FormNotice {
  readonly kind: FormKind;
  readonly tab: BrowserTabRef;
  readonly url: string;
  readonly text: string;
}

type Translate = ReturnType<typeof useI18n>["t"];

/** The strip's words and icon for each kind. */
const WORDS = {
  address: {
    icon: MapPinIcon,
    offerLabel: "desktopBrowser.addresses.offer.label",
    offer: "desktopBrowser.addresses.offer",
    saved: "desktopBrowser.addresses.saved",
    unchanged: "desktopBrowser.addresses.unchanged",
    offerGone: "desktopBrowser.addresses.offerGone",
    noticeLabel: "desktopBrowser.addresses.notice.label",
    refused: {
      origin: "desktopBrowser.addresses.refused.origin",
      insecure: "desktopBrowser.addresses.refused.insecure",
      loading: "desktopBrowser.addresses.refused.loading",
      navigated: "desktopBrowser.addresses.refused.navigated",
      field: "desktopBrowser.addresses.refused.field",
      held: "desktopBrowser.addresses.refused.held",
      bots: "desktopBrowser.addresses.refused.bots",
    },
  },
  card: {
    icon: CreditCardIcon,
    offerLabel: "desktopBrowser.cards.offer.label",
    offer: "desktopBrowser.cards.offer",
    saved: "desktopBrowser.cards.saved",
    unchanged: "desktopBrowser.cards.unchanged",
    offerGone: "desktopBrowser.cards.offerGone",
    noticeLabel: "desktopBrowser.cards.notice.label",
    refused: {
      origin: "desktopBrowser.cards.refused.origin",
      insecure: "desktopBrowser.cards.refused.insecure",
      loading: "desktopBrowser.cards.refused.loading",
      navigated: "desktopBrowser.cards.refused.navigated",
      field: "desktopBrowser.cards.refused.field",
      held: "desktopBrowser.cards.refused.held",
      bots: "desktopBrowser.cards.refused.bots",
    },
  },
} as const;

/**
 * Why an address or card was not filled, in a sentence; null when it was,
 * or when the person turned down the fill themselves.
 */
const filledText = (outcome: PersonFormOutcome, kind: FormKind, t: Translate): string | null =>
  outcome._tag === "filled" || outcome.reason === "declined"
    ? null
    : t(WORDS[kind].refused[outcome.reason]);

/**
 * The offer a tab's strip shows: its card, when the server keeps cards, else
 * its address. A form sent with both is offered as the card alone.
 */
export const offerOf = (
  tab: DesktopBrowserTab,
  forms: BrowserForms,
): {
  readonly kind: FormKind;
  readonly offer: NonNullable<DesktopBrowserTab["formOffer"]>;
} | null =>
  forms.cards && tab.cardOffer !== null
    ? { kind: "card", offer: tab.cardOffer }
    : tab.formOffer !== null
      ? { kind: "address", offer: tab.formOffer }
      : null;

/**
 * The strip's offer to save the address or card the person just sent in a
 * form, as the app noticed it: the line that names it, Save and Not now. The
 * server compares it with the saved ones first: one saved already is not
 * offered. A comparison that fails offers to save it.
 */
export function FormOfferStrip({
  tab,
  kind,
  offer,
  forms,
  command,
  onNotice,
}: {
  readonly tab: DesktopBrowserTab;
  readonly kind: FormKind;
  readonly offer: NonNullable<DesktopBrowserTab["formOffer"]>;
  readonly forms: BrowserForms;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onNotice: (notice: FormNotice) => void;
}) {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  const [saving, setSaving] = useState(false);
  const [match, setMatch] = useState<FormOfferMatch | null>(null);
  const words = WORDS[kind];
  const offerId = offer.id;
  // Each offer is compared once: the strip is drawn anew for the next one.
  useEffect(() => {
    let current = true;
    void forms.match(tab.ref, offerId).then((result) => {
      if (!current) return;
      const found = result._tag === "done" ? result.value : "new";
      // Saved already: nothing to ask, and the app forgets it now.
      if (found === "same") command({ _tag: "dismissFormOffer", tab: tab.ref, offer: offerId });
      setMatch(found);
    });
    return () => {
      current = false;
    };
  }, [forms, command, tab.ref, offerId]);
  if (match !== "new") return null;
  const save = () => {
    setSaving(true);
    void forms.save(tab.ref, offer.id).then((result) => {
      setSaving(false);
      onNotice({
        kind,
        tab: tab.ref,
        url: tab.url,
        text:
          result._tag === "done"
            ? t(result.value.outcome === "added" ? words.saved : words.unchanged)
            : // The offer ended meanwhile: it expired, or the page sent another.
              result.failure._tag === "refused" &&
                result.failure.error._tag === "NotFound" &&
                result.failure.error.resource === "browser-tab"
              ? t(words.offerGone)
              : failureText(result.failure),
      });
    });
  };
  const dismiss = () => command({ _tag: "dismissFormOffer", tab: tab.ref, offer: offer.id });
  return (
    <PageStrip
      icon={<Icon icon={words.icon} />}
      label={t(words.offerLabel)}
      onDismiss={() => {
        if (!saving) dismiss();
      }}
      actions={
        <>
          <Button size="sm" disabled={saving} onClick={dismiss}>
            {t("desktopBrowser.addresses.offer.notNow")}
          </Button>
          <Button size="sm" variant="primary" disabled={saving} onClick={save}>
            {t("desktopBrowser.addresses.offer.save")}
          </Button>
        </>
      }
    >
      {t(words.offer)} <span className="text-muted-foreground">{offer.label}</span>
      {kind === "card" && (
        <span className="text-muted-foreground"> {t("desktopBrowser.cards.offer.hint")}</span>
      )}
    </PageStrip>
  );
}

/** The app's menus' colors and type now, for the list the app draws under a field. */
export const lookNow = (): AutofillLook => {
  const root = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) => {
    const value = root.getPropertyValue(name).trim();
    return value === "" ? fallback : value;
  };
  return {
    background: token("--surface", "Canvas"),
    foreground: token("--foreground", "CanvasText"),
    muted: token("--muted-foreground", "GrayText"),
    highlight: token("--muted", "Highlight"),
    highlightForeground: token("--foreground", "HighlightText"),
    border: token("--border", "GrayText"),
    font: getComputedStyle(document.body).fontFamily || "system-ui",
    radius: "8px",
  };
};

/**
 * Answers the app's asks for the person's saved addresses and cards: lists
 * them under the field that asked, and fills the one picked. Nothing is
 * listed while the person has none for the page; a fill that is refused says
 * why.
 */
export function useAutofill({
  bridge,
  forms,
  tabs,
  command,
  onNotice,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly forms: BrowserForms | undefined;
  /** The browser's tabs now: a notice is for the page the fill was asked on. */
  readonly tabs: ReadonlyArray<DesktopBrowserTab>;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onNotice: (notice: FormNotice) => void;
}): void {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  /** What each ask listed, by row, with its kind: what a pick names. */
  const listed = useRef(
    new Map<string, { readonly kind: FormKind; readonly ids: ReadonlyArray<SecretId> }>(),
  );
  const heard = useEffectEvent((autofill: BrowserAutofill) => {
    if (forms === undefined) return;
    switch (autofill._tag) {
      case "asked": {
        const { ask, tab, kind } = autofill;
        // A login's field, and a new password's, are the logins' to answer (`useLoginAutofill`).
        if (kind === "login" || kind === "newPassword" || (kind === "card" && !forms.cards)) return;
        void forms.entries(tab, kind).then((result) => {
          if (result._tag !== "done" || result.value.length === 0) return;
          const entries = result.value.slice(0, 50);
          // Only the latest ask's rows are kept: an older list is gone.
          listed.current = new Map([[ask, { kind, ids: entries.map((entry) => entry.id) }]]);
          command({
            _tag: "showAutofill",
            ask,
            rows: entries.map((entry) => entry.label),
            look: lookNow(),
          });
        });
        return;
      }
      case "picked": {
        const asked = listed.current.get(autofill.ask);
        const id = asked?.ids[autofill.row];
        listed.current = new Map();
        if (asked === undefined || id === undefined) return;
        const { tab } = autofill;
        const url = tabs.find((each) => each.ref === tab)?.url;
        if (url === undefined) return;
        void forms.fill(tab, id).then((result) => {
          const text =
            result._tag === "done"
              ? filledText(result.value, asked.kind, t)
              : failureText(result.failure);
          if (text !== null) onNotice({ kind: asked.kind, tab, url, text });
        });
        return;
      }
    }
  });
  useEffect(() => bridge.onAutofill(heard), [bridge]);
}

/** A line in the strip about an address or card on this page, until it is closed or the tab moves on. */
export function FormNoticeStrip({
  kind,
  text,
  onClose,
}: {
  readonly kind: FormKind;
  readonly text: string;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <PageStrip
      icon={<Icon icon={WORDS[kind].icon} />}
      label={t(WORDS[kind].noticeLabel)}
      onDismiss={onClose}
      closeLabel={t("desktopBrowser.addresses.notice.close")}
      live
    >
      {text}
    </PageStrip>
  );
}
