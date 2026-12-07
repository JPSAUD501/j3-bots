// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { ScreenshotArea } from "@j3-bots/desktop-bridge/screenshot";
import type { KeyWith } from "@j3-bots/i18n";
import {
  CropIcon,
  HighlighterIcon,
  type LucideIcon,
  MoveUpRightIcon,
  PenLineIcon,
  Redo2Icon,
  TypeIcon,
  Undo2Icon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { Icon } from "../../../components/ui/icon";
import { Segmented } from "../../../components/ui/segmented";
import { cn } from "../../../lib/cn";
import { type DesktopScreenshotBridge, desktopScreenshot } from "../../../live/desktopScreenshot";
import {
  type Corner,
  drawMark,
  type Mark,
  oppositeOf,
  type Point,
  pictureOf,
  type Rect,
  rectBetween,
  rectMoved,
  TEXT_FONT,
  TEXT_SIZE,
} from "./drawing";

// A screenshot of the page in front, from the menu or `Ctrl+Shift+S`, as
// Chrome's: taken first, of what the tab shows, then laid over the page to
// pick an area of by dragging, and to draw on with a pen, a highlighter, text
// and arrows, before it is copied or saved. The whole page is a choice away;
// taking it, the editor steps aside so the page is shown, as Chromium draws a
// page it lays out past its edge only while it is shown.

type Tool = "select" | "pen" | "highlighter" | "text" | "arrow";

const TOOLS: ReadonlyArray<{
  readonly tool: Tool;
  readonly icon: LucideIcon;
  readonly label: KeyWith;
}> = [
  { tool: "select", icon: CropIcon, label: "desktopBrowser.screenshot.select" },
  { tool: "pen", icon: PenLineIcon, label: "desktopBrowser.screenshot.pen" },
  { tool: "highlighter", icon: HighlighterIcon, label: "desktopBrowser.screenshot.highlighter" },
  { tool: "text", icon: TypeIcon, label: "desktopBrowser.screenshot.text" },
  { tool: "arrow", icon: MoveUpRightIcon, label: "desktopBrowser.screenshot.arrow" },
];

const COLORS: ReadonlyArray<{ readonly color: string; readonly label: KeyWith }> = [
  { color: "#e53935", label: "desktopBrowser.screenshot.red" },
  { color: "#fdd835", label: "desktopBrowser.screenshot.yellow" },
  { color: "#43a047", label: "desktopBrowser.screenshot.green" },
  { color: "#1e88e5", label: "desktopBrowser.screenshot.blue" },
  { color: "#111111", label: "desktopBrowser.screenshot.black" },
  { color: "#ffffff", label: "desktopBrowser.screenshot.white" },
];

/** The space kept around the picture, in CSS pixels: the room's padding, `p-6`. */
const MARGIN = 24;

/** A screenshot asked for: of `tab`'s page, anew each time `at` changes. */
export interface ScreenshotAsk {
  readonly tab: BrowserTabRef;
  readonly at: number;
}

interface ScreenshotEditorProps {
  /** The screenshot asked for; `null` once it is done with. */
  readonly asked: ScreenshotAsk | null;
  /** Where the tab's page lies, which the editor fills. */
  readonly container: HTMLElement;
  /** The editor lies over the page, or no longer does. */
  readonly onCover: (covers: boolean) => void;
  readonly onClose: () => void;
}

/** The screenshot's editor, in the desktop app; in a browser, which shows no page of its own, none. */
export function ScreenshotEditor(props: ScreenshotEditorProps) {
  return desktopScreenshot === null ? null : <Editor bridge={desktopScreenshot} {...props} />;
}

/** The picture being edited: of which tab, what of its page, and its pixels. */
interface Picture {
  readonly tab: BrowserTabRef;
  readonly area: ScreenshotArea;
  readonly image: ImageBitmap;
}

/** What a drag on the picture is doing. */
type Drag =
  | { readonly _tag: "select"; readonly anchor: Point }
  | { readonly _tag: "move"; readonly from: Point; readonly start: Rect }
  | { readonly _tag: "draw"; readonly mark: Mark };

function Editor({
  bridge,
  asked,
  container,
  onCover,
  onClose,
}: ScreenshotEditorProps & { readonly bridge: DesktopScreenshotBridge }) {
  const { t } = useI18n();
  const titleId = useId();
  const [picture, setPicture] = useState<Picture | null>(null);
  // A picture to take once nothing of the editor lies over the page.
  const [taking, setTaking] = useState<{
    readonly tab: BrowserTabRef;
    readonly area: ScreenshotArea;
  } | null>(null);
  // Whether the dialog is shown at all, its closing included.
  const [shown, setShown] = useState(false);
  const [tool, setTool] = useState<Tool>("select");
  const [color, setColor] = useState(COLORS[0]?.color ?? "#e53935");
  const [marks, setMarks] = useState<ReadonlyArray<Mark>>([]);
  const [undone, setUndone] = useState<ReadonlyArray<Mark>>([]);
  const [crop, setCrop] = useState<Rect | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [typing, setTyping] = useState<{ readonly at: Point; readonly text: string } | null>(null);
  // The picture's size on screen, in CSS pixels: it fits the room the editor has.
  const [fit, setFit] = useState<{ readonly width: number; readonly height: number } | null>(null);
  // The room the picture lies in, once the dialog has put it on the page.
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const [base, setBase] = useState<HTMLCanvasElement | null>(null);
  const [draft, setDraft] = useState<HTMLCanvasElement | null>(null);
  const copyButton = useRef<HTMLButtonElement>(null);

  // A new screenshot asked for: what the tab shows, taken anew, edits and all forgotten.
  const [askedAt, setAskedAt] = useState<number | null>(null);
  const at = asked?.at ?? null;
  if (at !== askedAt) {
    setAskedAt(at);
    // Done with: nothing more to take.
    setTaking(asked === null ? null : { tab: asked.tab, area: "visible" });
    setPicture(null);
  }
  const open = asked !== null && picture !== null && taking === null;
  useEffect(() => onCover(open), [onCover, open]);

  // The picture taken once the dialog is gone from over the page, the latest asked only.
  const asks = useRef(0);
  const take = useEffectEvent((tab: BrowserTabRef, area: ScreenshotArea) => {
    const ask = ++asks.current;
    void bridge.take({ tab, area }).then(async (answer) => {
      if (asks.current !== ask) return;
      // None taken: the app said why in a dialog of its own.
      if (answer?._tag !== "taken") return onClose();
      const image = await createImageBitmap(
        new Blob([new Uint8Array(answer.png)], { type: "image/png" }),
      );
      if (asks.current !== ask) return image.close();
      picture?.image.close();
      setPicture({ tab, area, image });
      setMarks([]);
      setUndone([]);
      setCrop(null);
      setTyping(null);
      setTool("select");
      setTaking(null);
    });
  });
  useEffect(() => {
    if (taking === null || shown) return;
    take(taking.tab, taking.area);
  }, [taking, shown]);

  // The picture's size on screen: what the tab shows fits the room; the whole page fits its width.
  const image = picture?.image ?? null;
  useLayoutEffect(() => {
    if (image === null || scroller === null || picture === null) return;
    const measure = () => {
      const room = {
        width: Math.max(1, scroller.clientWidth - MARGIN * 2),
        height: Math.max(1, scroller.clientHeight - MARGIN * 2),
      };
      const natural = {
        width: image.width / devicePixelRatio,
        height: image.height / devicePixelRatio,
      };
      const scale =
        picture.area === "page"
          ? Math.min(1, room.width / natural.width)
          : Math.min(1, room.width / natural.width, room.height / natural.height);
      setFit({ width: natural.width * scale, height: natural.height * scale });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [image, picture, scroller]);
  // How many of the picture's pixels a pixel on screen is.
  const unit = image === null || fit === null ? 1 : image.width / fit.width;

  // The picture and what is drawn on it; the mark being drawn on a canvas of its own.
  useEffect(() => {
    const context = base?.getContext("2d") ?? null;
    if (image === null || base === null || context === null) return;
    context.clearRect(0, 0, base.width, base.height);
    context.drawImage(image, 0, 0);
    for (const mark of marks) drawMark(context, mark);
  }, [image, marks, base]);
  useEffect(() => {
    const context = draft?.getContext("2d") ?? null;
    if (draft === null || context === null) return;
    context.clearRect(0, 0, draft.width, draft.height);
    if (drag?._tag === "draw") drawMark(context, drag.mark);
  }, [drag, draft]);

  const size =
    image === null ? { width: 1, height: 1 } : { width: image.width, height: image.height };
  /** Where a pointer is on the picture, in its pixels. */
  const pointOf = (event: PointerEvent): Point => {
    const box = surface.current?.getBoundingClientRect();
    if (box === undefined || box.width === 0) return { x: 0, y: 0 };
    const scale = size.width / box.width;
    return { x: (event.clientX - box.left) * scale, y: (event.clientY - box.top) * scale };
  };
  const inside = (point: Point, rect: Rect) =>
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height;

  const add = (mark: Mark) => {
    setMarks((now) => [...now, mark]);
    setUndone([]);
  };
  const commitText = () => {
    if (typing !== null && typing.text.trim() !== "") {
      add({ _tag: "text", color, unit, at: typing.at, text: typing.text });
    }
    setTyping(null);
  };
  const undo = () => {
    const last = marks.at(-1);
    if (last === undefined) return;
    setMarks(marks.slice(0, -1));
    setUndone([...undone, last]);
  };
  const redo = () => {
    const last = undone.at(-1);
    if (last === undefined) return;
    setUndone(undone.slice(0, -1));
    setMarks([...marks, last]);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || image === null) return;
    const point = pointOf(event);
    if (tool === "text") {
      // The press would take the focus the new field is given.
      event.preventDefault();
      commitText();
      setTyping({ at: point, text: "" });
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "select") {
      setDrag(
        crop !== null && inside(point, crop)
          ? { _tag: "move", from: point, start: crop }
          : { _tag: "select", anchor: point },
      );
      if (crop === null || !inside(point, crop)) setCrop(rectBetween(point, point, size));
      return;
    }
    const mark: Mark =
      tool === "arrow"
        ? { _tag: "arrow", color, unit, from: point, to: point }
        : { _tag: "stroke", kind: tool, color, unit, points: [point] };
    setDrag({ _tag: "draw", mark });
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (drag === null) return;
    const point = pointOf(event);
    switch (drag._tag) {
      case "select":
        return setCrop(rectBetween(drag.anchor, point, size));
      case "move":
        return setCrop(
          rectMoved(drag.start, { x: point.x - drag.from.x, y: point.y - drag.from.y }, size),
        );
      case "draw": {
        const { mark } = drag;
        if (mark._tag === "arrow") return setDrag({ _tag: "draw", mark: { ...mark, to: point } });
        if (mark._tag === "stroke") {
          return setDrag({ _tag: "draw", mark: { ...mark, points: [...mark.points, point] } });
        }
        return;
      }
    }
  };
  const onPointerUp = () => {
    if (drag === null) return;
    if (drag._tag === "draw") add(drag.mark);
    // A click with no area dragged picks none: the whole picture again.
    if (drag._tag === "select" && crop !== null && (crop.width < 2 || crop.height < 2))
      setCrop(null);
    setDrag(null);
  };
  /** A corner of the area, dragged: the corner across from it stays. */
  const onCornerDown = (corner: Corner) => (event: PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0 || crop === null) return;
    event.stopPropagation();
    surface.current?.setPointerCapture(event.pointerId);
    setDrag({ _tag: "select", anchor: oppositeOf(crop, corner) });
  };

  /** The picture as made, cut to the area picked, sent to be copied or saved; the editor closes. */
  const keep = (to: "clipboard" | "file") => {
    if (picture === null) return;
    // Text still being typed is drawn too, as it shows.
    const typed: ReadonlyArray<Mark> =
      typing !== null && typing.text.trim() !== ""
        ? [{ _tag: "text", color, unit, at: typing.at, text: typing.text }]
        : [];
    void pictureOf(picture.image, [...marks, ...typed], crop).then((png) => {
      onClose();
      bridge.keep({ tab: picture.tab, png, to });
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement) return;
    const mod = event.ctrlKey || event.metaKey;
    if (!mod) return;
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) undo();
    else if ((key === "z" && event.shiftKey) || key === "y") redo();
    else if (key === "c") keep("clipboard");
    else return;
    event.preventDefault();
  };
  const setArea = (area: ScreenshotArea) => {
    if (picture === null || area === picture.area) return;
    commitText();
    setTaking({ tab: picture.tab, area });
  };

  const percent = (value: number, of: number) => `${(value / of) * 100}%`;
  const cursor =
    tool === "text" ? "cursor-text" : drag?._tag === "move" ? "cursor-move" : "cursor-crosshair";

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      onOpenChangeComplete={setShown}
    >
      <Dialog.Portal container={container}>
        <Dialog.Popup
          aria-labelledby={titleId}
          initialFocus={copyButton}
          onKeyDown={onKeyDown}
          className="absolute inset-0 z-50 flex flex-col bg-surface text-foreground outline-none transition-opacity duration-(--duration-state) ease-out data-ending-style:opacity-0 data-starting-style:opacity-0"
        >
          <div className="flex h-12 shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-3">
            <Dialog.Title id={titleId} className="sr-only">
              {t("desktopBrowser.screenshot.title")}
            </Dialog.Title>
            <div className="w-60 shrink-0">
              <Segmented
                value={picture?.area ?? "visible"}
                onChange={setArea}
                labelledBy={titleId}
                options={[
                  { value: "visible", label: t("desktopBrowser.screenshot.visible") },
                  { value: "page", label: t("desktopBrowser.screenshot.page") },
                ]}
              />
            </div>
            <span aria-hidden className="mx-2 h-5 w-px shrink-0 bg-border" />
            {TOOLS.map((each) => (
              <ToolButton
                key={each.tool}
                icon={each.icon}
                label={t(each.label)}
                pressed={tool === each.tool}
                onClick={() => {
                  commitText();
                  setTool(each.tool);
                }}
              />
            ))}
            <span aria-hidden className="mx-2 h-5 w-px shrink-0 bg-border" />
            <div
              role="radiogroup"
              aria-label={t("desktopBrowser.screenshot.color")}
              className="flex shrink-0 items-center gap-1"
            >
              {COLORS.map((each) => (
                <button
                  key={each.color}
                  type="button"
                  role="radio"
                  aria-checked={color === each.color}
                  aria-label={t(each.label)}
                  onClick={() => setColor(each.color)}
                  className="pressable-round flex size-7 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent aria-checked:bg-muted-strong"
                >
                  <span
                    className="size-4 rounded-full border border-border"
                    style={{ backgroundColor: each.color }}
                  />
                </button>
              ))}
            </div>
            <span aria-hidden className="mx-2 h-5 w-px shrink-0 bg-border" />
            <ToolButton
              icon={Undo2Icon}
              label={t("desktopBrowser.screenshot.undo")}
              disabled={marks.length === 0}
              onClick={undo}
            />
            <ToolButton
              icon={Redo2Icon}
              label={t("desktopBrowser.screenshot.redo")}
              disabled={undone.length === 0}
              onClick={redo}
            />
            <div className="ms-auto flex shrink-0 items-center gap-2 ps-3">
              <Dialog.Close render={<Button size="sm" />}>
                {t("desktopBrowser.screenshot.cancel")}
              </Dialog.Close>
              <Button size="sm" onClick={() => keep("file")}>
                {t("desktopBrowser.screenshot.save")}
              </Button>
              <Button
                ref={copyButton}
                size="sm"
                variant="primary"
                onClick={() => keep("clipboard")}
              >
                {t("desktopBrowser.screenshot.copy")}
              </Button>
            </div>
          </div>
          <div ref={setScroller} className="flex min-h-0 flex-1 overflow-auto bg-muted p-6">
            {image !== null && fit !== null && (
              <div
                ref={surface}
                role="application"
                aria-label={t("desktopBrowser.screenshot.picture")}
                className={cn(
                  "relative m-auto shrink-0 touch-none overflow-hidden shadow-raised",
                  cursor,
                )}
                style={{ width: fit.width, height: fit.height }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              >
                <canvas
                  ref={setBase}
                  width={image.width}
                  height={image.height}
                  className="absolute inset-0 size-full"
                />
                <canvas
                  ref={setDraft}
                  width={image.width}
                  height={image.height}
                  className="absolute inset-0 size-full"
                />
                {crop !== null && crop.width > 0 && crop.height > 0 && (
                  <div
                    className="pointer-events-none absolute outline-1 outline-white shadow-[0_0_0_100vmax_rgb(0_0_0/0.45)]"
                    style={{
                      left: percent(crop.x, size.width),
                      top: percent(crop.y, size.height),
                      width: percent(crop.width, size.width),
                      height: percent(crop.height, size.height),
                    }}
                  >
                    {tool === "select" &&
                      (["nw", "ne", "sw", "se"] as const).map((corner) => (
                        <span
                          key={corner}
                          onPointerDown={onCornerDown(corner)}
                          className={cn(
                            "pointer-events-auto absolute size-3 rounded-xs border border-black/40 bg-white",
                            corner === "nw" && "-start-1.5 -top-1.5 cursor-nwse-resize",
                            corner === "ne" && "-end-1.5 -top-1.5 cursor-nesw-resize",
                            corner === "sw" && "-start-1.5 -bottom-1.5 cursor-nesw-resize",
                            corner === "se" && "-end-1.5 -bottom-1.5 cursor-nwse-resize",
                          )}
                        />
                      ))}
                  </div>
                )}
                {typing !== null && (
                  <input
                    // Typed where it was clicked, as it will be drawn.
                    autoFocus
                    aria-label={t("desktopBrowser.screenshot.textField")}
                    value={typing.text}
                    onChange={(event) => setTyping({ ...typing, text: event.target.value })}
                    onPointerDown={(event) => event.stopPropagation()}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commitText();
                      else if (event.key === "Escape") {
                        event.stopPropagation();
                        setTyping(null);
                      }
                    }}
                    onBlur={commitText}
                    className="field-sizing-content absolute min-w-24 border-none bg-transparent p-0 font-semibold leading-none outline-1 outline-dashed outline-current"
                    style={{
                      left: percent(typing.at.x, size.width),
                      top: percent(typing.at.y, size.height),
                      color,
                      font: `600 ${TEXT_SIZE}px ${TEXT_FONT}`,
                    }}
                  />
                )}
              </div>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ToolButton({
  icon,
  label,
  pressed,
  disabled = false,
  onClick,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  /** A tool's button, pressed while it is the tool; none for an action. */
  readonly pressed?: boolean | undefined;
  readonly disabled?: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className="pressable-round inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 aria-pressed:bg-muted-strong aria-pressed:text-foreground"
    >
      <Icon icon={icon} />
    </button>
  );
}
