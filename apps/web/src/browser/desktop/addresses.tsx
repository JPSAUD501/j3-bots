// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SecretsView } from "@j3-bots/client-runtime";
import type {
  BrowserTabRef,
  FormOfferMatch,
  FormSaveOutcome,
  PersonFormOutcome,
  SecretId,
} from "@j3-bots/contracts";
import type {
  AutofillLook,
  BrowserAutofill,
  DesktopBrowserCommand,
  DesktopBrowserTab,
} from "@j3-bots/desktop-bridge";
import { MapPinIcon } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import type { SecretsIntents } from "../../components/secrets/parts";
import { useSecretsFailureText } from "../../components/secrets/parts";
import { Button } from "../../components/ui/button";
import type { DesktopBrowserBridge } from "../../live/desktop";
import { usePersonAddresses } from "../context";
import { PageStrip } from "./PageStrip";

// The person's own addresses in the desktop's browser (decision 0144): after
// they send a form with an address, the strip above the page offers to save
// it in Secrets, for them; in a field an address fills, the app lists the
// saved ones under it, and the one picked fills the form. The app takes what
// they sent and fills what they pick, with the server between; no address
// ever comes to this page, only the line that names it.

/** What the desktop's browser asks of the person's addresses. */
export interface BrowserAddresses {
  readonly entries: SecretsIntents["autofillForTab"];
  readonly fill: SecretsIntents["fillFormTab"];
  readonly match: SecretsIntents["matchFormOffer"];
  readonly save: SecretsIntents["saveFormFromTab"];
}

/**
 * The person's addresses for the desktop's browser; none while the server
 * does not keep them, or the secrets cannot be used.
 */
export function useBrowserAddresses(secrets: {
  readonly view: SecretsView;
  readonly intents: Pick<
    SecretsIntents,
    "autofillForTab" | "fillFormTab" | "matchFormOffer" | "saveFormFromTab"
  >;
}): BrowserAddresses | undefined {
  const on = usePersonAddresses();
  const { view, intents } = secrets;
  const ready = view._tag === "ready" && view.status.state === "ready";
  return useMemo(
    () =>
      !on || !ready
        ? undefined
        : {
            entries: intents.autofillForTab,
            fill: intents.fillFormTab,
            match: intents.matchFormOffer,
            save: intents.saveFormFromTab,
          },
    [on, ready, intents],
  );
}

/** A line about an address on one page of a tab: it goes when the tab moves on. */
export interface AddressNotice {
  readonly tab: BrowserTabRef;
  readonly url: string;
  readonly text: string;
}

type Translate = ReturnType<typeof useI18n>["t"];

const savedText = (outcome: FormSaveOutcome, t: Translate): string =>
  outcome === "added"
    ? t("desktopBrowser.addresses.saved")
    : t("desktopBrowser.addresses.unchanged");

/** Why an address was not filled, in a sentence; null when it was. */
const filledText = (outcome: PersonFormOutcome, t: Translate): string | null => {
  if (outcome._tag === "filled") return null;
  switch (outcome.reason) {
    case "origin":
      return t("desktopBrowser.addresses.refused.origin");
    case "insecure":
      return t("desktopBrowser.addresses.refused.insecure");
    case "loading":
      return t("desktopBrowser.addresses.refused.loading");
    case "navigated":
      return t("desktopBrowser.addresses.refused.navigated");
    case "field":
      return t("desktopBrowser.addresses.refused.field");
    case "held":
      return t("desktopBrowser.addresses.refused.held");
    case "bots":
      return t("desktopBrowser.addresses.refused.bots");
  }
};

/**
 * The strip's offer to save the address the person just sent in a form, as
 * the app noticed it: the line that names it, Save and Not now. The server
 * compares it with the saved addresses first: one saved already is not
 * offered. A comparison that fails offers to save it.
 */
export function FormOfferStrip({
  tab,
  addresses,
  command,
  onNotice,
}: {
  readonly tab: DesktopBrowserTab;
  readonly addresses: BrowserAddresses;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onNotice: (notice: AddressNotice) => void;
}) {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  const [saving, setSaving] = useState(false);
  const [match, setMatch] = useState<FormOfferMatch | null>(null);
  const offer = tab.formOffer;
  const offerId = offer?.id ?? null;
  // Each offer is compared once: the strip is drawn anew for the next one.
  useEffect(() => {
    if (offerId === null) return;
    let current = true;
    void addresses.match(tab.ref, offerId).then((result) => {
      if (!current) return;
      const found = result._tag === "done" ? result.value : "new";
      // Saved already: nothing to ask, and the app forgets it now.
      if (found === "same") command({ _tag: "dismissFormOffer", tab: tab.ref, offer: offerId });
      setMatch(found);
    });
    return () => {
      current = false;
    };
  }, [addresses, command, tab.ref, offerId]);
  if (offer === null || match !== "new") return null;
  const save = () => {
    setSaving(true);
    void addresses.save(tab.ref, offer.id).then((result) => {
      setSaving(false);
      onNotice({
        tab: tab.ref,
        url: tab.url,
        text:
          result._tag === "done"
            ? savedText(result.value.outcome, t)
            : // The offer ended meanwhile: it expired, or the page sent another.
              result.failure._tag === "refused" &&
                result.failure.error._tag === "NotFound" &&
                result.failure.error.resource === "browser-tab"
              ? t("desktopBrowser.addresses.offerGone")
              : failureText(result.failure),
      });
    });
  };
  const dismiss = () => command({ _tag: "dismissFormOffer", tab: tab.ref, offer: offer.id });
  return (
    <PageStrip
      icon={<MapPinIcon />}
      label={t("desktopBrowser.addresses.offer.label")}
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
      {t("desktopBrowser.addresses.offer")}{" "}
      <span className="text-muted-foreground">{offer.label}</span>
    </PageStrip>
  );
}

/** The app's menus' colors and type now, for the list the app draws under a field. */
const lookNow = (): AutofillLook => {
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
 * Answers the app's asks for the person's saved addresses: lists them under
 * the field that asked, and fills the one picked. Nothing is listed while
 * the person has none for the page; a fill that is refused says why.
 */
export function useAutofill({
  bridge,
  addresses,
  tabs,
  command,
  onNotice,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly addresses: BrowserAddresses | undefined;
  /** The browser's tabs now: a notice is for the page the fill was asked on. */
  readonly tabs: ReadonlyArray<DesktopBrowserTab>;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly onNotice: (notice: AddressNotice) => void;
}): void {
  const { t } = useI18n();
  const failureText = useSecretsFailureText();
  /** The addresses each ask listed, by row: what a pick names. */
  const listed = useRef(new Map<string, ReadonlyArray<SecretId>>());
  const heard = useEffectEvent((autofill: BrowserAutofill) => {
    if (addresses === undefined) return;
    switch (autofill._tag) {
      case "asked": {
        const { ask, tab, kind } = autofill;
        void addresses.entries(tab, kind).then((result) => {
          if (result._tag !== "done" || result.value.length === 0) return;
          const entries = result.value.slice(0, 50);
          // Only the latest ask's rows are kept: an older list is gone.
          listed.current = new Map([[ask, entries.map((entry) => entry.id)]]);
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
        const id = listed.current.get(autofill.ask)?.[autofill.row];
        listed.current = new Map();
        if (id === undefined) return;
        const { tab } = autofill;
        const url = tabs.find((each) => each.ref === tab)?.url;
        if (url === undefined) return;
        void addresses.fill(tab, id).then((result) => {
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

/** A line in the strip about an address on this page, until it is closed or the tab moves on. */
export function AddressNoticeStrip({
  text,
  onClose,
}: {
  readonly text: string;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <PageStrip
      icon={<MapPinIcon />}
      label={t("desktopBrowser.addresses.notice.label")}
      onDismiss={onClose}
      closeLabel={t("desktopBrowser.addresses.notice.close")}
      live
    >
      {text}
    </PageStrip>
  );
}
