// SPDX-License-Identifier: AGPL-3.0-or-later
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { AddressFields, CardFields } from "@j3-bots/contracts";
import type {
  ImportBrowser,
  ImportedBookmark,
  ImportPreview,
  ImportSignIns,
  ImportSource,
} from "@j3-bots/desktop-bridge/browserImport";
import { CheckIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useI18n } from "../../app/context";
import type { DesktopBrowserImport } from "../../live/desktopImport";
import { cn } from "../../lib/cn";
import { Section } from "../SettingsSection";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { ChoiceIndicator, choiceRow } from "../ui/choice";
import { SkeletonRows } from "../ui/skeleton";
import type { BookmarksWritten, ImportFolderNames } from "./bookmarks";
import { Icon } from "../ui/icon";

/** Each browser by the name it goes by, which no language translates. */
const BROWSER_NAMES: Record<ImportBrowser, string> = {
  chrome: "Google Chrome",
  chromium: "Chromium",
  edge: "Microsoft Edge",
  brave: "Brave",
  firefox: "Firefox",
};

/** A profile as the person knows it: its browser, and its own name where it has one. */
const sourceName = (source: ImportSource) =>
  source.profile === ""
    ? BROWSER_NAMES[source.browser]
    : `${BROWSER_NAMES[source.browser]} · ${source.profile}`;

/** Writes bookmarks brought in to the server, in folders of `names` (`writeImportedBookmarks`). */
export type BookmarksWriter = (
  bookmarks: ReadonlyArray<ImportedBookmark>,
  names: ImportFolderNames,
) => Promise<BookmarksWritten>;

/**
 * Saves addresses brought in to the server's secrets, for the person
 * (decision 0144): how many it saved, or `null` when it could not.
 */
export type AddressesWriter = (
  addresses: ReadonlyArray<AddressFields>,
) => Promise<{ readonly added: number } | null>;

/**
 * Saves cards brought in to the server's secrets, for the person (decision
 * 0146): how many it saved, or `null` when it could not.
 */
export type CardsWriter = (
  cards: ReadonlyArray<CardFields>,
) => Promise<{ readonly added: number } | null>;

/**
 * In the desktop app, bringing another browser's data into its browser: the
 * person picks a profile of another browser on this computer, sees what it
 * holds, and chooses what comes in. Its sign-ins are read only once they ask
 * for them, as the system may ask them first, and come in site by site.
 * Bookmarks are offered only where the server keeps them (`bookmarks`), and
 * addresses and cards where it keeps them and the secrets can be used
 * (`addresses`, `cards`). A card's number is read only when the person
 * brings cards in, as the system may ask them first, as for sign-ins.
 */
export function ImportSection({
  bridge,
  bookmarks,
  addresses,
  cards,
}: {
  readonly bridge: DesktopBrowserImport;
  readonly bookmarks: BookmarksWriter | null;
  readonly addresses: AddressesWriter | null;
  readonly cards: CardsWriter | null;
}) {
  const { t } = useI18n();
  const labelId = useId();
  const [sources, setSources] = useState<ReadonlyArray<ImportSource> | null>(null);
  const [chosen, setChosen] = useState<ImportSource | null>(null);
  useEffect(() => {
    let current = true;
    void bridge.sources().then((found) => {
      if (current) setSources(found);
    });
    return () => {
      current = false;
    };
  }, [bridge]);
  return (
    <Section title={t("desktopBrowser.import.title")}>
      <p className="text-2xs text-muted-foreground">{t("desktopBrowser.import.intro")}</p>
      {sources === null ? (
        <SkeletonRows />
      ) : sources.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("desktopBrowser.import.none")}</p>
      ) : (
        <>
          <span id={labelId} className="text-sm">
            {t("desktopBrowser.import.from")}
          </span>
          <RadioGroup
            aria-labelledby={labelId}
            value={chosen?.id ?? null}
            onValueChange={(picked: unknown) =>
              setChosen(sources.find((source) => source.id === picked) ?? null)
            }
            className="flex flex-col gap-1.5"
          >
            {sources.map((source) => (
              <Radio.Root
                key={source.id}
                value={source.id}
                className={cn(
                  choiceRow,
                  "group/option hover:bg-muted data-checked:border-foreground/60 data-checked:bg-muted",
                )}
              >
                <ChoiceIndicator shape="round">
                  <Radio.Indicator className="size-2 rounded-pill bg-background" />
                </ChoiceIndicator>
                <span className="min-w-0 truncate">{sourceName(source)}</span>
              </Radio.Root>
            ))}
          </RadioGroup>
          {chosen !== null && (
            <SourceImport
              key={chosen.id}
              bridge={bridge}
              source={chosen}
              bookmarks={bookmarks}
              addresses={addresses}
              cards={cards}
            />
          )}
        </>
      )}
    </Section>
  );
}

type SignInsStep = { readonly _tag: "idle" } | { readonly _tag: "reading" } | ImportSignIns;

type Run = { readonly _tag: "idle" } | { readonly _tag: "running" } | { readonly _tag: "failed" };

/**
 * What the runs so far brought in, added up. History and bookmarks come in
 * once: they are not offered again, so a second run adds no copy of them.
 */
interface Brought {
  /** The pages added to the history; `null` while it was not brought. */
  readonly history: number | null;
  /** How writing the bookmarks went; `null` while none were brought. */
  readonly bookmarks: BookmarksWritten | null;
  /** The sites whose sign-ins came in. */
  readonly sites: number;
  /** How saving the addresses went: how many were saved, or `null` when none could be; absent while none were brought. */
  readonly addresses?: { readonly added: number | null };
  /**
   * How bringing the cards went: how many were saved, `null` when none
   * could be, or `kept` when the system kept the browser's key; absent while
   * none were brought.
   */
  readonly cards?: { readonly added: number | null } | "kept";
}

/** What one profile holds, and bringing in what the person chose of it. */
function SourceImport({
  bridge,
  source,
  bookmarks,
  addresses,
  cards,
}: {
  readonly bridge: DesktopBrowserImport;
  readonly source: ImportSource;
  readonly bookmarks: BookmarksWriter | null;
  readonly addresses: AddressesWriter | null;
  readonly cards: CardsWriter | null;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const browser = BROWSER_NAMES[source.browser];
  const [preview, setPreview] = useState<ImportPreview | "failed" | null>(null);
  const [history, setHistory] = useState(true);
  const [withBookmarks, setWithBookmarks] = useState(true);
  const [withAddresses, setWithAddresses] = useState(true);
  // Payment cards come in only when the person ticks them.
  const [withCards, setWithCards] = useState(false);
  const [signIns, setSignIns] = useState<SignInsStep>({ _tag: "idle" });
  const [sites, setSites] = useState<ReadonlySet<string>>(new Set());
  const [run, setRun] = useState<Run>({ _tag: "idle" });
  const [brought, setBrought] = useState<Brought | null>(null);
  const resultLine = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let current = true;
    void bridge.preview(source.id).then((read) => {
      if (current) setPreview(read ?? "failed");
    });
    return () => {
      current = false;
    };
  }, [bridge, source.id]);

  if (preview === null) return <SkeletonRows count={3} />;
  if (preview === "failed" || preview._tag === "unreadable")
    return <p className="text-xs text-blocked">{t("desktopBrowser.import.unreadable")}</p>;

  const offersHistory = preview.history > 0 && brought?.history == null;
  const offersBookmarks = bookmarks !== null && preview.bookmarks > 0 && brought?.bookmarks == null;
  // Offered until they are saved: what is saved already, a second run would not save again.
  const offersAddresses =
    addresses !== null && preview.addresses > 0 && (brought?.addresses?.added ?? null) === null;
  const cardsSaved =
    brought?.cards !== undefined && brought.cards !== "kept" && brought.cards.added !== null;
  const offersCards =
    cards !== null &&
    preview.cards > 0 &&
    (preview.cardsReach === "open" || preview.cardsReach === "ask") &&
    !cardsSaved;
  // Cards the app cannot read here: said, never offered.
  const cardsOutOfReach =
    cards !== null &&
    preview.cards > 0 &&
    (preview.cardsReach === "protected" || preview.cardsReach === "no-tool")
      ? preview.cardsReach
      : null;
  const chosenHistory = offersHistory && history;
  const chosenBookmarks = offersBookmarks && withBookmarks;
  const chosenAddresses = offersAddresses && withAddresses;
  const chosenCards = offersCards && withCards;
  const nothingChosen =
    !chosenHistory && !chosenBookmarks && !chosenAddresses && !chosenCards && sites.size === 0;
  const readSignIns = () => {
    setSignIns({ _tag: "reading" });
    void bridge.signIns(source.id).then((read) => setSignIns(read ?? { _tag: "unreadable" }));
  };
  const bringIn = () => {
    if (nothingChosen || run._tag === "running") return;
    setRun({ _tag: "running" });
    void bridge
      .run({
        source: source.id,
        bookmarks: chosenBookmarks,
        history: chosenHistory,
        sites: [...sites],
        addresses: chosenAddresses,
        cards: chosenCards,
      })
      .then(async (result): Promise<Run> => {
        if (result === null || result._tag === "unreadable") return { _tag: "failed" };
        const added =
          result.bookmarks === null || bookmarks === null
            ? null
            : await bookmarks(result.bookmarks, {
                import: t("desktopBrowser.import.folder.import", { browser }),
                roots: {
                  other: t("desktopBrowser.import.folder.other"),
                  mobile: t("desktopBrowser.import.folder.mobile"),
                  menu: t("desktopBrowser.import.folder.menu"),
                },
                untitled: t("desktopBrowser.import.folder.untitled"),
              });
        const saved =
          result.addresses === null || addresses === null
            ? null
            : result.addresses.length === 0
              ? { added: 0 }
              : await addresses(result.addresses);
        const cardsSaved =
          result.cards === null || cards === null
            ? null
            : result.cards._tag === "kept"
              ? ("kept" as const)
              : result.cards.cards.length === 0
                ? { added: 0 }
                : { added: (await cards(result.cards.cards))?.added ?? null };
        // What was not ticked keeps Bring in; with nothing of it, the button goes, and focus,
        // which was on it, goes to what came, in the same step, before the dialog takes it back.
        const buttonGoes =
          !(offersHistory && !chosenHistory) &&
          !(offersBookmarks && !chosenBookmarks) &&
          !(offersAddresses && !chosenAddresses) &&
          !(offersCards && !chosenCards);
        flushSync(() => {
          setBrought((before) => ({
            history: chosenHistory
              ? (before?.history ?? 0) + result.history
              : (before?.history ?? null),
            bookmarks:
              added === null
                ? (before?.bookmarks ?? null)
                : {
                    added: (before?.bookmarks?.added ?? 0) + added.added,
                    complete: added.complete && (before?.bookmarks?.complete ?? true),
                  },
            sites: (before?.sites ?? 0) + result.sites,
            ...(chosenAddresses
              ? { addresses: { added: saved?.added ?? null } }
              : before?.addresses === undefined
                ? {}
                : { addresses: before.addresses }),
            ...(cardsSaved !== null
              ? { cards: cardsSaved }
              : before?.cards === undefined
                ? {}
                : { cards: before.cards }),
          }));
          // The sign-ins read were brought in or dropped: picking more sites reads them again.
          setSignIns({ _tag: "idle" });
          setSites(new Set());
        });
        if (buttonGoes) resultLine.current?.focus();
        return { _tag: "idle" };
      })
      .then(setRun, () => setRun({ _tag: "failed" }));
  };

  // What the profile's sign-ins are now: whether picking sites can still bring any in.
  const signInsState =
    signIns._tag === "idle" || signIns._tag === "reading" ? preview.signIns : signIns._tag;
  const sitesLeft =
    signInsState === "open" ||
    signInsState === "ask" ||
    signInsState === "refused" ||
    (signIns._tag === "sites" && signIns.sites.length > 0);
  // Bring in shows while there is something to tick; what is brought is said, never greyed out.
  const canBring =
    offersHistory ||
    offersBookmarks ||
    offersAddresses ||
    offersCards ||
    (signIns._tag === "sites" && signIns.sites.length > 0);

  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-3">
      {/* Always there, so what is brought in is announced as it comes, and focus can rest on it. */}
      <div ref={resultLine} role="status" tabIndex={-1} className="outline-none empty:sr-only">
        {brought !== null && <BroughtLines brought={brought} browser={browser} />}
      </div>
      {offersHistory && (
        <CheckLine checked={history} onChange={setHistory}>
          {i18n.plural("desktopBrowser.import.history", preview.history)}
        </CheckLine>
      )}
      {offersBookmarks && (
        <CheckLine checked={withBookmarks} onChange={setWithBookmarks}>
          {i18n.plural("desktopBrowser.import.bookmarks", preview.bookmarks)}
        </CheckLine>
      )}
      {offersBookmarks && withBookmarks && (
        <p className="text-2xs text-muted-foreground">{t("desktopBrowser.import.botsSearch")}</p>
      )}
      {offersAddresses && (
        <CheckLine checked={withAddresses} onChange={setWithAddresses}>
          {i18n.plural("desktopBrowser.import.addresses", preview.addresses)}
        </CheckLine>
      )}
      {offersAddresses && withAddresses && (
        <p className="text-2xs text-muted-foreground">
          {t("desktopBrowser.import.addressesForYou")}
        </p>
      )}
      {offersCards && (
        <CheckLine checked={withCards} onChange={setWithCards}>
          {i18n.plural("desktopBrowser.import.cards", preview.cards)}
        </CheckLine>
      )}
      {offersCards && withCards && (
        <p className="text-2xs text-muted-foreground">
          {preview.cardsReach === "ask" && `${t("desktopBrowser.import.cardsAsk", { browser })} `}
          {t("desktopBrowser.import.cardsForYou")}
        </p>
      )}
      {cardsOutOfReach !== null && (
        <p className="text-xs text-muted-foreground">
          {t(
            cardsOutOfReach === "protected"
              ? "desktopBrowser.import.cardsProtected"
              : "desktopBrowser.import.cardsNoTool",
            { browser },
          )}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <span className="text-sm">{t("desktopBrowser.import.signIns")}</span>
        <SignInsPart
          state={signInsState}
          step={signIns}
          browser={browser}
          sites={sites}
          onRead={readSignIns}
          onSites={setSites}
        />
      </div>
      {canBring ? (
        <div className="flex flex-col items-start gap-1.5">
          <Button
            size="sm"
            variant="primary"
            disabled={nothingChosen}
            aria-disabled={run._tag === "running"}
            onClick={bringIn}
          >
            {t(
              run._tag === "running"
                ? "desktopBrowser.import.running"
                : "desktopBrowser.import.run",
            )}
          </Button>
          {run._tag === "failed" && (
            <p role="alert" className="text-2xs text-blocked">
              {t("desktopBrowser.import.failed")}
            </p>
          )}
        </div>
      ) : (
        !sitesLeft && (
          <p className="text-xs text-muted-foreground">
            {t(
              brought !== null
                ? "desktopBrowser.import.nothingLeft"
                : "desktopBrowser.import.nothingHere",
              { browser },
            )}
          </p>
        )
      )}
    </div>
  );
}

function SignInsPart({
  state,
  step,
  browser,
  sites,
  onRead,
  onSites,
}: {
  /** What the profile's sign-ins are: some can never be read. */
  readonly state: Extract<ImportPreview, { _tag: "read" }>["signIns"] | ImportSignIns["_tag"];
  readonly step: SignInsStep;
  readonly browser: string;
  readonly sites: ReadonlySet<string>;
  readonly onRead: () => void;
  readonly onSites: (sites: ReadonlySet<string>) => void;
}) {
  const { t } = useI18n();
  const quiet = (text: string, alert = false) => (
    <p className={cn("text-xs", alert ? "text-blocked" : "text-muted-foreground")}>{text}</p>
  );
  switch (state) {
    case "protected":
      return quiet(t("desktopBrowser.import.signIns.protected", { browser }));
    case "no-tool":
      return quiet(t("desktopBrowser.import.signIns.noTool"));
    case "none":
      return quiet(t("desktopBrowser.import.signIns.none"));
    case "unreadable":
      return quiet(t("desktopBrowser.import.unreadable"), true);
    case "refused":
      return (
        <div className="flex flex-col items-start gap-2">
          {quiet(t("desktopBrowser.import.signIns.refused", { browser }), true)}
          <Button size="sm" onClick={onRead}>
            {t("desktopBrowser.import.signIns.read")}
          </Button>
        </div>
      );
    case "open":
    case "ask":
      return (
        <div className="flex flex-col items-start gap-2">
          {state === "ask" && quiet(t("desktopBrowser.import.signIns.ask", { browser }))}
          <Button
            size="sm"
            aria-disabled={step._tag === "reading"}
            onClick={() => {
              if (step._tag !== "reading") onRead();
            }}
          >
            {t(
              step._tag === "reading"
                ? "desktopBrowser.import.signIns.reading"
                : "desktopBrowser.import.signIns.read",
            )}
          </Button>
        </div>
      );
    case "sites":
      return step._tag === "sites" ? (
        <SitePicker found={step.sites} browser={browser} picked={sites} onChange={onSites} />
      ) : null;
  }
}

/** Each site the profile keeps cookies for, none picked until the person picks them. */
function SitePicker({
  found,
  browser,
  picked,
  onChange,
}: {
  readonly found: ReadonlyArray<{ readonly site: string; readonly cookies: number }>;
  readonly browser: string;
  readonly picked: ReadonlySet<string>;
  readonly onChange: (sites: ReadonlySet<string>) => void;
}) {
  const { t } = useI18n();
  if (found.length === 0)
    return (
      <p className="text-xs text-muted-foreground">
        {t("desktopBrowser.import.signIns.empty", { browser })}
      </p>
    );
  const all = picked.size === found.length;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs">{t("desktopBrowser.import.signIns.botsToo")}</p>
      <Button
        size="sm"
        variant="ghost-muted"
        className="self-start"
        onClick={() => onChange(all ? new Set() : new Set(found.map(({ site }) => site)))}
      >
        {t(all ? "desktopBrowser.import.signIns.clear" : "desktopBrowser.import.signIns.all")}
      </Button>
      <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
        {found.map(({ site }) => (
          <li key={site}>
            <CheckLine
              checked={picked.has(site)}
              onChange={(on) => {
                const next = new Set(picked);
                if (on) next.add(site);
                else next.delete(site);
                onChange(next);
              }}
            >
              {site}
            </CheckLine>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What the runs brought in, where the choices they took were. */
function BroughtLines({
  brought,
  browser,
}: {
  readonly brought: Brought;
  readonly browser: string;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const said = [
    brought.history !== null && brought.history > 0
      ? i18n.plural("desktopBrowser.import.done.history", brought.history)
      : null,
    brought.bookmarks !== null && brought.bookmarks.added > 0
      ? i18n.plural("desktopBrowser.import.done.bookmarks", brought.bookmarks.added)
      : null,
    brought.sites > 0 ? i18n.plural("desktopBrowser.import.done.sites", brought.sites) : null,
    brought.addresses?.added != null && brought.addresses.added > 0
      ? i18n.plural("desktopBrowser.import.done.addresses", brought.addresses.added)
      : null,
    brought.cards !== undefined &&
    brought.cards !== "kept" &&
    brought.cards.added !== null &&
    brought.cards.added > 0
      ? i18n.plural("desktopBrowser.import.done.cards", brought.cards.added)
      : null,
  ].filter((line) => line !== null);
  const addressesFailed = brought.addresses !== undefined && brought.addresses.added === null;
  const cardsFailed =
    brought.cards !== undefined && brought.cards !== "kept" && brought.cards.added === null;
  const cardsKept = brought.cards === "kept";
  return (
    <div className="flex flex-col gap-1">
      {said.length === 0 &&
      brought.bookmarks?.complete !== false &&
      !addressesFailed &&
      !cardsFailed &&
      !cardsKept ? (
        <span className="text-xs text-muted-foreground">
          {t("desktopBrowser.import.done.nothing")}
        </span>
      ) : (
        said.map((line) => (
          <span key={line} className="flex min-h-8 items-center gap-2.5 text-sm">
            <Icon icon={CheckIcon} className="text-success" />
            {line}
          </span>
        ))
      )}
      {brought.sites > 0 && (
        <span className="text-2xs text-muted-foreground">
          {t("desktopBrowser.import.done.sitesListed")}
        </span>
      )}
      {brought.bookmarks?.complete === false && (
        <span className="text-2xs text-blocked">
          {t("desktopBrowser.import.done.bookmarksFailed")}
        </span>
      )}
      {addressesFailed && (
        <span className="text-2xs text-blocked">
          {t("desktopBrowser.import.done.addressesFailed")}
        </span>
      )}
      {cardsFailed && (
        <span className="text-2xs text-blocked">{t("desktopBrowser.import.done.cardsFailed")}</span>
      )}
      {cardsKept && (
        <span className="text-2xs text-muted-foreground">
          {t("desktopBrowser.import.done.cardsKept", { browser })}
        </span>
      )}
    </div>
  );
}

function CheckLine({
  checked,
  onChange,
  children,
}: {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <label className="flex min-h-8 items-center gap-2.5 text-sm">
      <Checkbox checked={checked} onCheckedChange={onChange} />
      <span className="min-w-0 truncate">{children}</span>
    </label>
  );
}
