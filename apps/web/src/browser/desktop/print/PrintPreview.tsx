// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { DesktopBrowserCommand } from "@j3-bots/desktop-bridge";
import {
  type BrowserPrinter,
  MAX_PRINT_COPIES,
  PRINT_SCALE,
  type PrintMargins,
  type PrintPaper,
  type PrintPreviewResult,
  type PrintSettings,
} from "@j3-bots/desktop-bridge/print";
import type { KeyWith } from "@j3-bots/i18n";
import { ChevronDownIcon } from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { dialogTitle } from "../../../components/ui/dialog";
import { lineField } from "../../../components/ui/field";
import { Icon } from "../../../components/ui/icon";
import { Kbd } from "../../../components/ui/kbd";
import { Select } from "../../../components/ui/select";
import { cn } from "../../../lib/cn";
import { type DesktopPrintBridge, desktopPrint } from "../../../live/desktopPrint";
import { marginsInInches, rememberSettings, rememberedSettings } from "./remembered";

// Chrome's print preview, over the tab's page: the page as it will print on
// the left, drawn by Chromium's PDF viewer in a view the main process lays
// over the box left for it, and how it prints on the right. Every change
// draws the preview again. Print sends it to the printer, or asks where to
// save the PDF; the system's own dialog is one link away.

/** How long the preview waits after a change before it is drawn again, so typing draws it once. */
const SETTLE_MS = 250;

const PAPERS: ReadonlyArray<{ readonly paper: PrintPaper; readonly label: KeyWith }> = [
  { paper: "letter", label: "desktopBrowser.print.paperLetter" },
  { paper: "legal", label: "desktopBrowser.print.paperLegal" },
  { paper: "tabloid", label: "desktopBrowser.print.paperTabloid" },
  { paper: "a3", label: "desktopBrowser.print.paperA3" },
  { paper: "a4", label: "desktopBrowser.print.paperA4" },
  { paper: "a5", label: "desktopBrowser.print.paperA5" },
];

type PagesChoice = PrintSettings["pages"]["_tag"];
type MarginsChoice = PrintMargins["_tag"];
const PAGES_CHOICES: ReadonlyArray<PagesChoice> = ["all", "odd", "even", "custom"];
const MARGINS_CHOICES: ReadonlyArray<MarginsChoice> = ["default", "none", "minimum", "custom"];

/** Which of `choices` a native select's value names, if any. */
const oneOf = <A extends string>(choices: ReadonlyArray<A>, value: string): A | undefined =>
  choices.find((choice) => choice === value);
type Side = "top" | "bottom" | "left" | "right";
const SIDES: ReadonlyArray<{ readonly side: Side; readonly label: KeyWith }> = [
  { side: "top", label: "desktopBrowser.print.top" },
  { side: "bottom", label: "desktopBrowser.print.bottom" },
  { side: "left", label: "desktopBrowser.print.left" },
  { side: "right", label: "desktopBrowser.print.right" },
];

/** A margin's points (1/72 inch) in the unit typed here, and back. */
const toUnit = (points: number, inches: boolean) =>
  Math.round((inches ? points / 72 : (points / 72) * 25.4) * 100) / 100;
const fromUnit = (value: number, inches: boolean) => (inches ? value * 72 : (value / 25.4) * 72);

/** The custom margins to start from: Chromium's default, about 1 cm on each side. */
const CUSTOM_START = { top: 28, right: 28, bottom: 28, left: 28 } as const;

/** Whether `one` and `other` pick the same pages, so a preview of either counts them. */
const samePages = (one: PrintSettings["pages"], other: PrintSettings["pages"]) =>
  one._tag === "custom"
    ? other._tag === "custom" && one.ranges === other.ranges
    : one._tag === other._tag;

/** A whole number typed in a field, kept between `min` and `max`; `null` while it is none. */
const wholeIn = (typed: string, min: number, max: number): number | null => {
  const value = Number.parseInt(typed, 10);
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null;
};

interface PrintPreviewProps {
  /** The tab whose page is printed; `null` while the preview is closed. */
  readonly tab: BrowserTabRef | null;
  /** Where the tab's page lies, which the preview fills, as Chrome's does. */
  readonly container: HTMLElement;
  readonly onClose: () => void;
  readonly command: (command: DesktopBrowserCommand) => void;
  readonly mac: boolean;
}

/** The print preview, in the desktop app; in a browser, which prints no page of its own, none. */
export function PrintPreview(props: PrintPreviewProps) {
  return desktopPrint === null ? null : <Preview bridge={desktopPrint} {...props} />;
}

function Preview({
  bridge,
  tab,
  container,
  onClose,
  command,
  mac,
}: PrintPreviewProps & { readonly bridge: DesktopPrintBridge }) {
  const { t, plural } = useI18n();
  const titleId = useId();
  // The tab it shows, kept as it closes.
  const [shownTab, setShownTab] = useState(tab);
  if (tab !== null && tab !== shownTab) setShownTab(tab);
  const open = tab !== null;
  const [settings, setSettings] = useState<PrintSettings>(rememberedSettings);
  const [printers, setPrinters] = useState<ReadonlyArray<BrowserPrinter>>([]);
  const [result, setResult] = useState<PrintPreviewResult | null>(null);
  // What the result is for: a newer change makes it stale until the next one comes.
  const [resultFor, setResultFor] = useState<PrintSettings | null>(null);
  // Typed fields, kept as typed while what they hold is not a number yet.
  const [ranges, setRanges] = useState("");
  const [copies, setCopies] = useState("1");
  const [scaleTyped, setScaleTyped] = useState(String(settings.scale));
  const [customScale, setCustomScale] = useState(settings.scale !== 100);
  const [more, setMore] = useState(false);
  // Set once the dialog has finished opening: the pages are drawn where it settled.
  const [settled, setSettled] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const printButton = useRef<HTMLButtonElement>(null);
  const asked = useRef(0);
  const inches = marginsInInches();
  const printer = settings.destination._tag === "printer";

  // Each time it opens: the person's last settings, and the printers there are now.
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      const remembered = rememberedSettings();
      setSettings(remembered);
      setResult(null);
      setResultFor(null);
      setRanges("");
      setCopies("1");
      setScaleTyped(String(remembered.scale));
      setCustomScale(remembered.scale !== 100);
    } else setSettled(false);
  }
  useEffect(() => {
    if (!open) return;
    let live = true;
    void bridge.printers().then((found) => {
      if (!live) return;
      setPrinters(found);
      // A printer printed to last that is gone: a PDF again.
      setSettings((now) => {
        const { destination } = now;
        return destination._tag === "printer" &&
          !found.some((each) => each.name === destination.name)
          ? { ...now, destination: { _tag: "pdf" } }
          : now;
      });
    });
    return () => {
      live = false;
    };
  }, [open, bridge]);

  // The preview drawn again a moment after each change, the latest only; at once as it opens.
  const drawn = useRef(false);
  useEffect(() => {
    if (!open || shownTab === null) {
      drawn.current = false;
      return;
    }
    const ask = ++asked.current;
    const timer = setTimeout(
      () => {
        void bridge.preview({ tab: shownTab, settings }).then((answer) => {
          if (asked.current !== ask) return;
          setResult(answer ?? { _tag: "failed" });
          setResultFor(settings);
        });
      },
      drawn.current ? SETTLE_MS : 0,
    );
    drawn.current = true;
    return () => clearTimeout(timer);
  }, [open, bridge, shownTab, settings]);

  // Escape in the pages, which have the keys once clicked, closes it as Escape here does.
  const escape = useEffectEvent(() => onClose());
  useEffect(() => bridge.onEscape(() => escape()), [bridge]);

  // The pages lie where the box is, once there is a page to show and the dialog has settled.
  const showsPages = settled && result !== null && result._tag !== "failed";
  useLayoutEffect(() => {
    const element = area.current;
    if (!open || shownTab === null || element === null) return;
    let last = "";
    const report = () => {
      const { left, top, width, height } = element.getBoundingClientRect();
      const bounds = showsPages
        ? { x: left, y: top, width, height }
        : { x: 0, y: 0, width: 0, height: 0 };
      const said = `${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`;
      if (said === last) return;
      last = said;
      bridge.place({ tab: shownTab, bounds });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    window.addEventListener("resize", report);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", report);
    };
  }, [open, bridge, shownTab, showsPages]);
  // Closed, or gone: its view and its PDF go at once, before the dialog fades.
  useEffect(() => {
    if (!open) return;
    return () => bridge.place(null);
  }, [open, bridge]);

  const change = (next: Partial<PrintSettings>) => setSettings((now) => ({ ...now, ...next }));
  const current = resultFor === settings ? result : null;
  const pages = result?._tag === "shown" ? result.pages : null;
  // Printable while the preview catches up with a change, unless the change is to which pages.
  const canPrint =
    current === null
      ? result?._tag === "shown" && resultFor !== null && samePages(resultFor.pages, settings.pages)
      : current._tag === "shown";
  const print = () => {
    if (shownTab === null || !canPrint) return;
    rememberSettings(settings);
    onClose();
    bridge.print({ tab: shownTab, settings });
  };
  const systemPrint = () => {
    if (shownTab === null) return;
    onClose();
    command({ _tag: "systemPrint", tab: shownTab });
  };

  const setPages = (choice: PagesChoice) =>
    change({ pages: choice === "custom" ? { _tag: "custom", ranges } : { _tag: choice } });
  const setMargins = (choice: MarginsChoice) =>
    change({
      margins:
        choice === "custom"
          ? settings.margins._tag === "custom"
            ? settings.margins
            : { _tag: "custom", ...CUSTOM_START }
          : { _tag: choice },
    });
  const marginsChoice =
    !printer && settings.margins._tag === "minimum" ? "none" : settings.margins._tag;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      onOpenChangeComplete={(next) => setSettled(next)}
    >
      <Dialog.Portal container={container}>
        {/* No move as it opens: the pages, a view of the app's, show where the dialog lies. */}
        <Dialog.Popup
          aria-labelledby={titleId}
          initialFocus={printButton}
          className="absolute inset-0 z-50 flex bg-surface text-foreground outline-none transition-opacity duration-(--duration-state) ease-out data-ending-style:opacity-0 data-starting-style:opacity-0"
        >
          <div
            ref={area}
            role="img"
            aria-label={t("desktopBrowser.print.preview")}
            className="relative flex min-w-0 flex-1 items-center justify-center bg-muted"
          >
            {result === null ? (
              <p className="text-sm text-muted-foreground">{t("desktopBrowser.print.loading")}</p>
            ) : (
              result._tag === "failed" && (
                <p className="max-w-xs text-center text-sm text-muted-foreground">
                  {t("desktopBrowser.print.previewFailed")}
                </p>
              )
            )}
          </div>
          <div className="flex w-80 shrink-0 flex-col border-s border-border">
            <div className="flex items-baseline justify-between gap-3 px-5 pt-5 pb-3">
              <Dialog.Title id={titleId} className={dialogTitle}>
                {t("desktopBrowser.print.print")}
              </Dialog.Title>
              {pages !== null && (
                <p className="text-sm text-muted-foreground tabular-nums">
                  {printer
                    ? plural("desktopBrowser.print.sheets", pages * settings.copies)
                    : plural("desktopBrowser.print.pages", pages)}
                </p>
              )}
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-4">
              <Row label={t("desktopBrowser.print.destination")}>
                {(id) => (
                  <Select
                    id={id}
                    value={
                      settings.destination._tag === "printer"
                        ? `printer:${settings.destination.name}`
                        : "pdf"
                    }
                    onChange={(event) => {
                      const value = event.target.value;
                      change({
                        destination: value.startsWith("printer:")
                          ? { _tag: "printer", name: value.slice("printer:".length) }
                          : { _tag: "pdf" },
                      });
                    }}
                  >
                    <option value="pdf">{t("desktopBrowser.print.pdf")}</option>
                    {printers.map((each) => (
                      <option key={each.name} value={`printer:${each.name}`}>
                        {each.displayName}
                      </option>
                    ))}
                  </Select>
                )}
              </Row>
              <Row label={t("desktopBrowser.print.pagesLabel")}>
                {(id) => (
                  <div className="flex flex-col gap-2">
                    <Select
                      id={id}
                      value={settings.pages._tag}
                      onChange={(event) => {
                        const choice = oneOf(PAGES_CHOICES, event.target.value);
                        if (choice !== undefined) setPages(choice);
                      }}
                    >
                      <option value="all">{t("desktopBrowser.print.pagesAll")}</option>
                      <option value="odd">{t("desktopBrowser.print.pagesOdd")}</option>
                      <option value="even">{t("desktopBrowser.print.pagesEven")}</option>
                      <option value="custom">{t("desktopBrowser.print.custom")}</option>
                    </Select>
                    {settings.pages._tag === "custom" && (
                      <>
                        <input
                          // Typed with the list just picked, as Chrome puts the caret there.
                          autoFocus
                          aria-label={t("desktopBrowser.print.ranges")}
                          placeholder={t("desktopBrowser.print.rangesHint")}
                          className={lineField}
                          value={ranges}
                          aria-invalid={current?._tag === "badRange"}
                          onChange={(event) => {
                            setRanges(event.target.value);
                            change({
                              pages: { _tag: "custom", ranges: event.target.value.slice(0, 256) },
                            });
                          }}
                        />
                        {current?._tag === "badRange" && (
                          <p role="alert" className="text-xs text-blocked">
                            {t("desktopBrowser.print.badRange", { total: current.total })}
                          </p>
                        )}
                      </>
                    )}
                    {current?._tag === "noPages" && (
                      <p role="alert" className="text-xs text-blocked">
                        {t("desktopBrowser.print.noPages")}
                      </p>
                    )}
                  </div>
                )}
              </Row>
              <Row label={t("desktopBrowser.print.layout")}>
                {(id) => (
                  <Select
                    id={id}
                    value={settings.landscape ? "landscape" : "portrait"}
                    onChange={(event) => change({ landscape: event.target.value === "landscape" })}
                  >
                    <option value="portrait">{t("desktopBrowser.print.portrait")}</option>
                    <option value="landscape">{t("desktopBrowser.print.landscape")}</option>
                  </Select>
                )}
              </Row>
              {printer && (
                <>
                  <Row label={t("desktopBrowser.print.copies")}>
                    {(id) => (
                      <div className="flex items-center gap-3">
                        <input
                          id={id}
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={MAX_PRINT_COPIES}
                          className={cn(lineField, "w-20")}
                          value={copies}
                          onChange={(event) => {
                            setCopies(event.target.value);
                            const value = wholeIn(event.target.value, 1, MAX_PRINT_COPIES);
                            if (value !== null) change({ copies: value });
                          }}
                          onBlur={() => setCopies(String(settings.copies))}
                        />
                        {settings.copies > 1 && (
                          <label className="flex items-center gap-2 text-sm">
                            <Checkbox
                              checked={settings.collate}
                              onCheckedChange={(collate) => change({ collate })}
                            />
                            {t("desktopBrowser.print.collate")}
                          </label>
                        )}
                      </div>
                    )}
                  </Row>
                  <Row label={t("desktopBrowser.print.color")}>
                    {(id) => (
                      <Select
                        id={id}
                        value={settings.color ? "color" : "gray"}
                        onChange={(event) => change({ color: event.target.value === "color" })}
                      >
                        <option value="color">{t("desktopBrowser.print.inColor")}</option>
                        <option value="gray">{t("desktopBrowser.print.blackAndWhite")}</option>
                      </Select>
                    )}
                  </Row>
                </>
              )}
              <button
                type="button"
                aria-expanded={more}
                onClick={() => setMore((now) => !now)}
                className="pressable -mx-2 flex items-center justify-between rounded-md px-2 py-1.5 text-sm font-medium hover:bg-muted"
              >
                {t("desktopBrowser.print.more")}
                <Icon
                  icon={ChevronDownIcon}
                  className={cn(
                    "text-muted-foreground transition-transform duration-(--duration-fast) motion-reduce:transition-none",
                    more && "rotate-180",
                  )}
                />
              </button>
              {more && (
                <>
                  <Row label={t("desktopBrowser.print.paperSize")}>
                    {(id) => (
                      <Select
                        id={id}
                        value={settings.paper}
                        onChange={(event) => {
                          const picked = PAPERS.find(({ paper }) => paper === event.target.value);
                          if (picked !== undefined) change({ paper: picked.paper });
                        }}
                      >
                        {PAPERS.map(({ paper, label }) => (
                          <option key={paper} value={paper}>
                            {t(label)}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Row>
                  <Row label={t("desktopBrowser.print.margins")}>
                    {(id) => (
                      <div className="flex flex-col gap-2">
                        <Select
                          id={id}
                          value={marginsChoice}
                          onChange={(event) => {
                            const choice = oneOf(MARGINS_CHOICES, event.target.value);
                            if (choice !== undefined) setMargins(choice);
                          }}
                        >
                          <option value="default">{t("desktopBrowser.print.default")}</option>
                          <option value="none">{t("desktopBrowser.print.marginsNone")}</option>
                          {printer && (
                            <option value="minimum">
                              {t("desktopBrowser.print.marginsMinimum")}
                            </option>
                          )}
                          <option value="custom">{t("desktopBrowser.print.custom")}</option>
                        </Select>
                        {settings.margins._tag === "custom" && (
                          <CustomMargins
                            margins={settings.margins}
                            inches={inches}
                            onChange={(margins) => change({ margins })}
                          />
                        )}
                      </div>
                    )}
                  </Row>
                  <Row label={t("desktopBrowser.print.scale")}>
                    {(id) => (
                      <div className="flex items-center gap-2">
                        <Select
                          id={id}
                          className="flex-1"
                          value={customScale ? "custom" : "default"}
                          onChange={(event) => {
                            const custom = event.target.value === "custom";
                            setCustomScale(custom);
                            if (!custom) {
                              setScaleTyped("100");
                              change({ scale: 100 });
                            }
                          }}
                        >
                          <option value="default">{t("desktopBrowser.print.default")}</option>
                          <option value="custom">{t("desktopBrowser.print.custom")}</option>
                        </Select>
                        {customScale && (
                          <input
                            type="number"
                            inputMode="numeric"
                            aria-label={t("desktopBrowser.print.scalePercent")}
                            min={PRINT_SCALE.minimum}
                            max={PRINT_SCALE.maximum}
                            className={cn(lineField, "w-20")}
                            value={scaleTyped}
                            onChange={(event) => {
                              setScaleTyped(event.target.value);
                              const value = wholeIn(
                                event.target.value,
                                PRINT_SCALE.minimum,
                                PRINT_SCALE.maximum,
                              );
                              if (value !== null) change({ scale: value });
                            }}
                            onBlur={() => setScaleTyped(String(settings.scale))}
                          />
                        )}
                      </div>
                    )}
                  </Row>
                  <fieldset className="flex flex-col gap-2">
                    <legend className="mb-1.5 text-xs font-medium text-muted-foreground">
                      {t("desktopBrowser.print.options")}
                    </legend>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={settings.headerFooter}
                        onCheckedChange={(headerFooter) => change({ headerFooter })}
                      />
                      {t("desktopBrowser.print.headerFooter")}
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={settings.background}
                        onCheckedChange={(background) => change({ background })}
                      />
                      {t("desktopBrowser.print.background")}
                    </label>
                  </fieldset>
                </>
              )}
              <button
                type="button"
                onClick={systemPrint}
                className="pressable -mx-2 mt-auto flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted"
              >
                {t("desktopBrowser.print.system")}
                <Kbd>{mac ? "⌥⌘P" : "Ctrl+Shift+P"}</Kbd>
              </button>
            </div>
            <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
              <Dialog.Close render={<Button />}>{t("desktopBrowser.print.cancel")}</Dialog.Close>
              <Button ref={printButton} variant="primary" disabled={!canPrint} onClick={print}>
                {printer ? t("desktopBrowser.print.print") : t("desktopBrowser.print.save")}
              </Button>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** A setting: its name over its control, which `children` draws with the id the name labels. */
function Row({
  label,
  children,
}: {
  readonly label: string;
  readonly children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** The four margins the person types, in inches or millimetres as their region writes them. */
function CustomMargins({
  margins,
  inches,
  onChange,
}: {
  readonly margins: Extract<PrintMargins, { readonly _tag: "custom" }>;
  readonly inches: boolean;
  readonly onChange: (margins: PrintMargins) => void;
}) {
  const { t } = useI18n();
  const unit = inches
    ? t("desktopBrowser.print.unitInches")
    : t("desktopBrowser.print.unitMillimetres");
  return (
    <div className="grid grid-cols-2 gap-2">
      {SIDES.map(({ side, label }) => (
        <MarginField
          key={side}
          label={t(label)}
          unit={unit}
          points={margins[side]}
          inches={inches}
          onPoints={(points) => onChange({ ...margins, [side]: points })}
        />
      ))}
    </div>
  );
}

function MarginField({
  label,
  unit,
  points,
  inches,
  onPoints,
}: {
  readonly label: string;
  readonly unit: string;
  readonly points: number;
  readonly inches: boolean;
  readonly onPoints: (points: number) => void;
}) {
  const id = useId();
  const [typed, setTyped] = useState(String(toUnit(points, inches)));
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </label>
      <div className="flex items-center gap-1.5">
        <input
          id={id}
          type="number"
          inputMode="decimal"
          min={0}
          step={inches ? 0.05 : 1}
          className={lineField}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            const value = Number.parseFloat(event.target.value);
            if (Number.isFinite(value) && value >= 0)
              onPoints(Math.min(1000, fromUnit(value, inches)));
          }}
          onBlur={() => setTyped(String(toUnit(points, inches)))}
        />
        <span className="text-xs text-muted-foreground">{unit}</span>
      </div>
    </div>
  );
}
