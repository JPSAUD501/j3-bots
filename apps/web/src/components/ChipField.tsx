// SPDX-License-Identifier: AGPL-3.0-or-later
import { FILE_MARK, isMark, type Mark } from "@j3-bots/client-runtime/presentation";
import {
  type ClipboardEvent,
  type CompositionEvent,
  type DragEvent,
  type FormEvent,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/cn";
import { useFoldedHeight } from "../lib/useFoldedHeight";

/*
 * A text field whose text holds files, quoted passages and picked mentions:
 * an editable element whose text is the draft's, each of its marks drawn as
 * its chip (a file's `FILE_MARK`, a passage's `QUOTE_MARK`, a page's
 * `PAGE_MARK`), and each run of
 * text given as a chip, as a picked mention, drawn as one in its place. The browser edits the element as it would any
 * editable text, so typing, the caret, selection, the keyboard's composition
 * and undo are its own; the field reads the element back after each edit.
 * Only a change made elsewhere, as a file attached or a mention picked, draws
 * the element anew.
 *
 * The element holds text, the chips and line breaks. Chips are not editable:
 * the browser moves the caret over one and deletes one whole, a mark's as the
 * one character of its mark, a run's as all of its text. Each mark's chip is
 * an element the field keeps by its key, so its content stays the same
 * element while the text around it changes; a run's is kept by its order.
 * Copied or cut, a chip is the text it gives (`copy`), and a run its text.
 */

const CHIP = "data-chip";
const MARK = "data-mark";
const RUN = "data-run";
// Elements a browser may wrap a line in while editing.
const BLOCKS = new Set(["DIV", "P"]);

const chipKey = (node: Node): string | null =>
  node instanceof HTMLElement ? node.getAttribute(CHIP) : null;

/** The mark a chip's element stands for. */
const markOf = (node: HTMLElement): Mark => {
  const mark = node.getAttribute(MARK) ?? "";
  return isMark(mark) ? mark : FILE_MARK;
};

/** `text` without the marks it holds as text, as pasted: they are no chip's. */
const unmarked = (text: string) => Array.from(text, (char) => (isMark(char) ? "" : char)).join("");

const holdsMark = (text: string) => Array.from(text).some(isMark);

/** The text a run's chip stands for, or null when `node` is no run's chip. */
const runText = (node: Node): string | null =>
  node instanceof HTMLElement ? node.getAttribute(RUN) : null;

const isChip = (node: Node) => chipKey(node) !== null || runText(node) !== null;

/**
 * The last thing in `root` the text ends with. A line break there draws no
 * line of its own, so it is no line of the text: a browser adds one after a
 * text ending in a new line or a chip, so the caret can stand there.
 */
function lastLeaf(root: HTMLElement): Node | null {
  let node = root.lastChild;
  while (node !== null && !isChip(node) && node.lastChild !== null) node = node.lastChild;
  return node;
}

/** A run of the text drawn as a chip: where it starts, and its text. */
interface DrawnRun {
  readonly at: number;
  readonly text: string;
}

interface Reading {
  readonly text: string;
  /** The chips' keys, in the order they stand, and their elements. */
  readonly keys: ReadonlyArray<string>;
  readonly chipHosts: ReadonlyArray<HTMLElement>;
  /** The runs drawn as chips, in the order they stand, and their elements. */
  readonly runs: ReadonlyArray<DrawnRun>;
  readonly runHosts: ReadonlyArray<HTMLElement>;
  /** Where each point asked for stands in the text, or null when it is not in the field. */
  readonly at: ReadonlyArray<number | null>;
  /** The element holds a mark as text, as pasted: it is no chip's, and is read as nothing. */
  readonly stray: boolean;
}

/** `root`'s text as its marks stand for chips, and where `points` stand in it. */
function read(
  root: HTMLElement,
  points: ReadonlyArray<{ readonly node: Node; readonly offset: number }> = [],
): Reading {
  let text = "";
  const keys: Array<string> = [];
  const chipHosts: Array<HTMLElement> = [];
  const runs: Array<DrawnRun> = [];
  const runHosts: Array<HTMLElement> = [];
  const at: Array<number | null> = points.map(() => null);
  let stray = false;
  const last = lastLeaf(root);
  const mark = (node: Node, child: number | null) => {
    for (const [index, point] of points.entries()) {
      if (point.node === node && (child === null || point.offset === child))
        at[index] = text.length;
    }
  };
  const visit = (node: Node) => {
    if (node instanceof Text) {
      for (const [index, point] of points.entries()) {
        if (point.node === node) {
          at[index] = text.length + unmarked(node.data.slice(0, point.offset)).length;
        }
      }
      if (holdsMark(node.data)) stray = true;
      text += unmarked(node.data);
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const run = runText(node);
    if (run !== null) {
      // A point inside a run's chip stands after it.
      for (const [index, point] of points.entries()) {
        if (node.contains(point.node)) at[index] = text.length + run.length;
      }
      runs.push({ at: text.length, text: run });
      runHosts.push(node);
      text += run;
      return;
    }
    const key = chipKey(node);
    if (key !== null) {
      // A point inside a chip stands after it.
      for (const [index, point] of points.entries()) {
        if (node.contains(point.node)) at[index] = text.length + 1;
      }
      text += markOf(node);
      keys.push(key);
      chipHosts.push(node);
      return;
    }
    if (node.tagName === "BR") {
      if (node !== last) text += "\n";
      return;
    }
    if (node !== root && BLOCKS.has(node.tagName) && text !== "" && !text.endsWith("\n")) {
      text += "\n";
    }
    for (const [index, child] of node.childNodes.entries()) {
      mark(node, index);
      visit(child);
    }
    mark(node, node.childNodes.length);
  };
  visit(root);
  return { text, keys, chipHosts, runs, runHosts, at, stray };
}

/** The field's text, each chip as its mark. */
export const fieldText = (element: HTMLElement): string => read(element).text;

/** The field's selection, start first, or null when it is not in the field. */
export function fieldSelection(element: HTMLElement): readonly [number, number] | null {
  const selection = element.ownerDocument.getSelection();
  if (selection === null || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return null;
  const [start, end] = read(element, [
    { node: range.startContainer, offset: range.startOffset },
    { node: range.endContainer, offset: range.endOffset },
  ]).at;
  return start === null || start === undefined || end === null || end === undefined
    ? null
    : [start, end];
}

/** The point in `root` that stands at `offset` in its text, as the field draws it. */
function pointAt(root: HTMLElement, offset: number): { node: Node; index: number } {
  let length = 0;
  for (const [index, child] of root.childNodes.entries()) {
    if (child instanceof Text) {
      if (length + child.data.length >= offset) return { node: child, index: offset - length };
      length += child.data.length;
    } else if (chipKey(child) !== null) {
      if (length >= offset) return { node: root, index };
      length += 1;
    } else {
      const run = runText(child);
      if (run === null) continue;
      if (length >= offset) return { node: root, index };
      length += run.length;
      // A point inside a run stands after its chip.
      if (length > offset) return { node: root, index: index + 1 };
    }
  }
  return { node: root, index: root.childNodes.length };
}

/** Selects from `start` to `end` in the field's text, as the field draws it. */
export function selectInField(element: HTMLElement, start: number, end: number = start) {
  const selection = element.ownerDocument.getSelection();
  if (selection === null) return;
  const from = pointAt(element, start);
  const to = pointAt(element, end);
  selection.setBaseAndExtent(from.node, from.index, to.node, to.index);
}

/** An edit of the field, as its `input` event and the field tell it. */
export interface FieldChange {
  /** The field's text after it, each chip as its mark. */
  readonly text: string;
  /** The marks' chips' keys, in the order they stand after it. */
  readonly order: ReadonlyArray<string>;
  /** The field's selection after it. */
  readonly selection: readonly [number, number];
  readonly inputType: string | null;
  readonly data: string | null;
}

/**
 * A mark's chip in the field: its key, the mark it stands for (a file's by
 * default), what it shows, and the text it gives when copied (none by default).
 */
export interface FieldChip {
  readonly key: string;
  readonly mark?: Mark;
  readonly content: ReactNode;
  readonly copy?: string;
}

/** A run of the field's text drawn as a chip, as a picked mention: where it starts, its text, and what it shows. */
export interface FieldRun {
  readonly at: number;
  readonly text: string;
  readonly content: ReactNode;
}

/** The runs that fit `value`: each where its text stands, in order, none over another. */
function fittingRuns(value: string, runs: ReadonlyArray<FieldRun>): ReadonlyArray<FieldRun> {
  const fitting: Array<FieldRun> = [];
  let end = 0;
  for (const run of runs.toSorted((a, b) => a.at - b.at)) {
    if (run.text === "" || run.at < end || !value.startsWith(run.text, run.at)) continue;
    if (holdsMark(run.text)) continue;
    fitting.push(run);
    end = run.at + run.text.length;
  }
  return fitting;
}

const sameRuns = (a: ReadonlyArray<DrawnRun>, b: ReadonlyArray<DrawnRun>) =>
  a.length === b.length &&
  a.every((run, index) => run.at === b[index]?.at && run.text === b[index]?.text);

const sameElements = (a: ReadonlyArray<HTMLElement>, b: ReadonlyArray<HTMLElement>) =>
  a.length === b.length && a.every((element, index) => element === b[index]);

type ChipFieldProps = Omit<
  HTMLAttributes<HTMLDivElement>,
  "children" | "onChange" | "onInput" | "contentEditable" | "placeholder"
> & {
  readonly ref: RefObject<HTMLDivElement | null>;
  /** Which draft this is: another one takes its place at once, at its own height. */
  readonly draftKey: string;
  /** The text, with a mark where each chip stands. */
  readonly value: string;
  /** The chips, in the order of their marks, whichever kind each is. */
  readonly chips: ReadonlyArray<FieldChip>;
  /** Runs of `value` drawn as chips, each deleted whole; one that no longer fits it is text. */
  readonly runs?: ReadonlyArray<FieldRun>;
  /** The field keeps its focus and caret, and takes no edit. */
  readonly readOnly: boolean;
  /** Shown while the field holds nothing, on one line. */
  readonly placeholder: string;
  /**
   * A reply shown in place of `placeholder`, ending in the `key` that takes
   * it. It shows whole: the field grows with it as it would with that text
   * typed, past the height at which typed text scrolls, and eases there and
   * back. Only the key is pressed in it; elsewhere, the field is.
   */
  readonly suggestion?: { readonly text: string; readonly key: ReactNode } | undefined;
  readonly onChange: (change: FieldChange) => void;
};

/**
 * A field of plain text, with each of a draft's files and passages drawn as a
 * chip where its mark stands, and each of `runs` as a chip in its place.
 * Pasted text arrives as plain text; a new line is the text's own.
 */
export function ChipField({
  ref,
  draftKey,
  value,
  chips,
  runs: givenRuns = [],
  readOnly,
  placeholder,
  suggestion,
  onChange,
  className,
  onBeforeInput,
  onPaste,
  onDrop,
  onDragStart,
  onCompositionStart,
  onCompositionEnd,
  onCopy,
  onCut,
  ...rest
}: ChipFieldProps) {
  const box = useRef<HTMLDivElement>(null);
  const offered = value === "" ? suggestion : undefined;
  useFoldedHeight(box, offered?.text ?? "", draftKey);
  // Each chip's element, by its file's key, kept while the file is in the draft.
  const [hosts, setHosts] = useState<ReadonlyMap<string, HTMLElement>>(new Map());
  // Each run's chip element, in the order the runs stand.
  const [runHosts, setRunHosts] = useState<ReadonlyArray<HTMLElement>>([]);
  // The keyboard is composing text: the element is not drawn anew under it for a run alone.
  const [composing, setComposing] = useState(false);
  const order = chips.map((chip) => chip.key);
  const runs = fittingRuns(value, givenRuns);
  // Draws the field anew when its text, chips or runs changed elsewhere than in it.
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const kept = new Map(
      chips.map((chip) => {
        const host = hosts.get(chip.key) ?? element.ownerDocument.createElement("span");
        host.setAttribute(CHIP, chip.key);
        host.setAttribute(MARK, chip.mark ?? FILE_MARK);
        host.contentEditable = "false";
        return [chip.key, host] as const;
      }),
    );
    if (kept.size !== hosts.size || order.some((key) => kept.get(key) !== hosts.get(key))) {
      setHosts(kept);
    }
    const shown = read(element);
    const sameText =
      !shown.stray &&
      shown.text === value &&
      shown.keys.length === order.length &&
      shown.keys.every((key, index) => key === order[index]) &&
      // The chips drawn are the elements their content goes in: an effect run again with the
      // hosts of a render before (as React's strict mode does) draws its own.
      shown.chipHosts.every((host, index) => host === kept.get(order[index] ?? ""));
    // Only a run changed while the keyboard composes: drawn once it has.
    if (sameText && (composing || sameRuns(shown.runs, runs))) {
      // The browser may have deleted a run's chip, moving the next ones up.
      if (sameRuns(shown.runs, runs) && !sameElements(shown.runHosts, runHosts)) {
        setRunHosts(shown.runHosts);
      }
      return;
    }
    const focused = element.ownerDocument.activeElement === element;
    const selection = focused ? fieldSelection(element) : null;
    const doc = element.ownerDocument;
    const nextRunHosts = runs.map((run, index) => {
      const host = shown.runHosts[index] ?? doc.createElement("span");
      host.setAttribute(RUN, run.text);
      host.contentEditable = "false";
      return host;
    });
    const nodes: Array<Node> = [];
    let chip = 0;
    // The text of `[from, to)`, with each chip where its mark stands.
    const plain = (from: number, to: number) => {
      let start = from;
      for (let at = from; at < to; at += 1) {
        if (!isMark(value.charAt(at))) continue;
        if (at > start) nodes.push(doc.createTextNode(value.slice(start, at)));
        const host = kept.get(order[chip] ?? "");
        chip += 1;
        if (host !== undefined) nodes.push(host);
        start = at + 1;
      }
      if (to > start) nodes.push(doc.createTextNode(value.slice(start, to)));
    };
    let cursor = 0;
    for (const [index, run] of runs.entries()) {
      plain(cursor, run.at);
      const host = nextRunHosts[index];
      if (host !== undefined) nodes.push(host);
      cursor = run.at + run.text.length;
    }
    plain(cursor, value.length);
    // The caret can then stand on the last line, or after the last chip.
    const last = runs.at(-1);
    if (
      value.endsWith("\n") ||
      isMark(value.charAt(value.length - 1)) ||
      (last !== undefined && last.at + last.text.length === value.length)
    ) {
      nodes.push(doc.createElement("br"));
    }
    element.replaceChildren(...nodes);
    if (!sameElements(nextRunHosts, runHosts)) setRunHosts(nextRunHosts);
    if (selection !== null) {
      const [start, end] = selection;
      selectInField(element, Math.min(start, value.length), Math.min(end, value.length));
    }
  });

  const follow = (event: FormEvent<HTMLDivElement>) => {
    const element = event.currentTarget;
    const told = event.nativeEvent instanceof InputEvent ? event.nativeEvent : null;
    const reading = read(element);
    const selection = fieldSelection(element) ?? [reading.text.length, reading.text.length];
    onChange({
      text: reading.text,
      order: reading.keys,
      selection,
      inputType: told?.inputType ?? null,
      data: told?.data ?? null,
    });
  };

  // What a copy or cut of the field takes: its text, each chip as the text it gives.
  const copied = (element: HTMLElement): string | null => {
    const selection = fieldSelection(element);
    if (selection === null || selection[0] === selection[1]) return null;
    const giving = new Map(chips.map((chip) => [chip.key, chip.copy ?? ""]));
    let chipIndex = markCountBefore(value, selection[0]);
    let text = "";
    for (const char of value.slice(selection[0], selection[1])) {
      if (!isMark(char)) {
        text += char;
        continue;
      }
      text += giving.get(order[chipIndex] ?? "") ?? "";
      chipIndex += 1;
    }
    return text;
  };

  return (
    <div
      ref={box}
      className="relative grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] *:col-start-1 *:row-start-1"
    >
      <div
        ref={ref}
        role="textbox"
        aria-multiline
        aria-readonly={readOnly || undefined}
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        spellCheck
        onBeforeInput={(event) => {
          if (readOnly) event.preventDefault();
          else onBeforeInput?.(event);
        }}
        onInput={follow}
        onCompositionStart={(event: CompositionEvent<HTMLDivElement>) => {
          setComposing(true);
          onCompositionStart?.(event);
        }}
        onCompositionEnd={(event: CompositionEvent<HTMLDivElement>) => {
          // Drawn again once it ends, with what it held back.
          setComposing(false);
          onCompositionEnd?.(event);
        }}
        onPaste={(event: ClipboardEvent<HTMLDivElement>) => {
          onPaste?.(event);
          if (readOnly && !event.defaultPrevented) event.preventDefault();
        }}
        onDragStart={(event: DragEvent<HTMLDivElement>) => {
          // A selection holding a chip is not dragged: the browser would drop it as its drawn
          // text, and take the file or the passage out of the draft.
          const selection = fieldSelection(event.currentTarget);
          if (selection !== null && holdsMark(value.slice(selection[0], selection[1]))) {
            event.preventDefault();
            return;
          }
          onDragStart?.(event);
        }}
        onDrop={(event: DragEvent<HTMLDivElement>) => {
          onDrop?.(event);
          if (readOnly && !event.defaultPrevented) event.preventDefault();
        }}
        onCopy={(event: ClipboardEvent<HTMLDivElement>) => {
          onCopy?.(event);
          if (event.defaultPrevented) return;
          const text = copied(event.currentTarget);
          if (text === null) return;
          event.preventDefault();
          event.clipboardData.setData("text/plain", text);
        }}
        onCut={(event: ClipboardEvent<HTMLDivElement>) => {
          onCut?.(event);
          if (event.defaultPrevented) return;
          const text = copied(event.currentTarget);
          if (text === null) return;
          event.preventDefault();
          event.clipboardData.setData("text/plain", text);
          // Taken out as the browser's own cut would, so the field follows it, and undo brings it back.
          if (!readOnly) event.currentTarget.ownerDocument.execCommand("delete");
        }}
        {...rest}
        className={cn("whitespace-pre-wrap break-words outline-none", className)}
      />
      {value === "" &&
        (offered === undefined ? (
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-0 truncate text-muted-foreground",
              className,
            )}
          >
            {placeholder}
          </span>
        ) : (
          <div
            className={cn(
              "pointer-events-none whitespace-pre-wrap break-words text-muted-foreground",
              className,
              "max-h-none",
            )}
          >
            <span aria-hidden>{offered.text}</span> {offered.key}
          </div>
        ))}
      {chips.map((chip) => {
        const host = hosts.get(chip.key);
        return host === undefined ? null : createPortal(chip.content, host, chip.key);
      })}
      {runs.map((run, index) => {
        const host = runHosts[index];
        return host === undefined ? null : createPortal(run.content, host, `run-${index}`);
      })}
    </div>
  );
}

/** Where a drop at (`x`, `y`) lands in the field's text, or null when it lands outside it. */
export function dropOffset(element: HTMLElement, x: number, y: number): number | null {
  const document = element.ownerDocument;
  const position =
    "caretPositionFromPoint" in document ? document.caretPositionFromPoint(x, y) : null;
  if (position === null || !element.contains(position.offsetNode)) return null;
  return read(element, [{ node: position.offsetNode, offset: position.offset }]).at[0] ?? null;
}

/** How many marks `text` holds before `end`: the index of the next chip. */
const markCountBefore = (text: string, end: number) =>
  Array.from(text.slice(0, end)).filter(isMark).length;
