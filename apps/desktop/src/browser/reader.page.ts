// SPDX-License-Identifier: AGPL-3.0-or-later
import { isProbablyReaderable, Readability } from "@mozilla/readability";

// Reader mode, in the page (docs/architecture/browser.md, "Reader mode"):
// built on its own (`dist/reader.js`, with Mozilla's Readability, Apache-2.0,
// whose license the app carries in `dist/notices/readability`), and run by
// the main process in a world of the page's own, apart from the page's
// scripts (`reader.ts`). It says whether the page reads as an article, and
// shows that article over the page, in a closed shadow root the page's
// scripts cannot reach, or takes it away. It sets how the article looks, as
// the side panel's controls say, gives its sentences to be read aloud, and
// marks the one being read.

/** How the article looks, in CSS values the main process chose. */
interface Look {
  readonly font: string;
  readonly size: string;
  readonly lines: string;
  readonly letters: string;
  readonly theme: string;
}

/** What is being read aloud: a sentence, and a word in it, by characters. */
interface Mark {
  readonly sentence: number;
  readonly word: { readonly start: number; readonly end: number } | null;
}

interface PageReader {
  /** Whether the page reads as an article. */
  readonly readable: () => boolean;
  /** Shows the page's article over it; false when it has none. */
  readonly show: () => boolean;
  readonly hide: () => void;
  readonly look: (look: unknown) => void;
  /** The article's sentences and language; `null` with no article shown. */
  readonly text: () => { readonly lang: string; readonly sentences: ReadonlyArray<string> } | null;
  readonly mark: (mark: unknown) => void;
}

/** What an article keeps of the page: no script, frame, form or style of its own. */
const DROPPED = [
  "script",
  "style",
  "link",
  "meta",
  "noscript",
  "template",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "form",
  "input",
  "button",
  "select",
  "textarea",
].join(",");

/** An address that runs a script where a link or a picture would be. */
const SCRIPTED = /^\s*(?:javascript|vbscript|data:text\/html)/i;

/** Takes out of `root` what no article needs, and every way it had to run a script or style itself. */
const cleaned = (root: Element) => {
  for (const each of root.querySelectorAll(DROPPED)) each.remove();
  for (const each of [root, ...root.querySelectorAll("*")]) {
    // The names first: taking an attribute out changes the element's live list of them.
    for (const name of each.getAttributeNames()) {
      const value = each.getAttribute(name) ?? "";
      const lower = name.toLowerCase();
      if (
        lower.startsWith("on") ||
        lower === "style" ||
        lower === "class" ||
        ((lower === "href" || lower === "src" || lower === "srcset" || lower === "action") &&
          SCRIPTED.test(value))
      ) {
        each.removeAttribute(name);
      }
    }
  }
  return root;
};

const SHEET = `
:host { all: initial; color-scheme: light dark; }
.page {
  --bg: #fbfaf7; --fg: #1f1e1c; --muted: #6b6863; --link: #1c5fb8; --rule: #d9d5cd;
  --quote: #4a4844; --code: #f0ede6; --sentence: rgb(255 200 60 / 0.2); --word: rgb(255 190 40 / 0.55);
  --font: "Iowan Old Style", "Charter", Georgia, "Times New Roman", serif;
  --size: 19px; --lines: 1.65; --letters: normal;
  position: relative;
  min-height: 100%;
  box-sizing: border-box;
  padding: 48px 24px 96px;
  background: var(--bg);
  color: var(--fg);
  font: 400 var(--size)/var(--lines) var(--font);
  letter-spacing: var(--letters);
  -webkit-font-smoothing: antialiased;
}
.page[data-theme="dark"] {
  --bg: #1d1c1a; --fg: #e8e5df; --muted: #a09c95; --link: #8ab4f8; --rule: #4a4742;
  --quote: #c9c5be; --code: #2a2926; --sentence: rgb(255 210 90 / 0.14); --word: rgb(255 200 70 / 0.38);
}
@media (prefers-color-scheme: dark) {
  .page[data-theme="default"] {
    --bg: #1d1c1a; --fg: #e8e5df; --muted: #a09c95; --link: #8ab4f8; --rule: #4a4742;
    --quote: #c9c5be; --code: #2a2926; --sentence: rgb(255 210 90 / 0.14); --word: rgb(255 200 70 / 0.38);
  }
}
.page[data-theme="sepia"] {
  --bg: #f4ecd8; --fg: #5b4636; --muted: #8a7560; --link: #8c4b1f; --rule: #dccbb0;
  --quote: #6e5a48; --code: #ebdfc6;
}
.marks { position: absolute; inset: 0; pointer-events: none; }
.marks div { position: absolute; border-radius: 3px; }
.marks .sentence { background: var(--sentence); }
.marks .word { background: var(--word); }
article { position: relative; max-width: 680px; margin: 0 auto; overflow-wrap: break-word; }
.site, .byline {
  font: 500 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
  letter-spacing: normal;
  color: var(--muted);
}
.site { margin: 0 0 12px; letter-spacing: 0.02em; }
h1.title { font-size: 1.9em; line-height: 1.2; margin: 0 0 12px; font-weight: 700; }
.byline { margin: 0 0 32px; }
.content h1, .content h2, .content h3, .content h4 { line-height: 1.3; margin: 1.6em 0 0.5em; }
.content h1 { font-size: 1.58em; }
.content h2 { font-size: 1.37em; }
.content h3 { font-size: 1.16em; }
.content p, .content ul, .content ol, .content blockquote, .content figure, .content pre, .content table { margin: 0 0 1.1em; }
.content img, .content video, .content svg { max-width: 100%; height: auto; }
.content figure { margin-inline: 0; }
.content figcaption { font: 400 14px/1.5 system-ui, sans-serif; color: var(--muted); margin-top: 6px; }
.content a { color: var(--link); }
.content blockquote { margin-inline: 0; padding-inline-start: 18px; border-inline-start: 3px solid var(--rule); color: var(--quote); }
.content pre, .content code { font: 0.8em/1.5 ui-monospace, "SF Mono", Menlo, Consolas, monospace; letter-spacing: normal; }
.content pre { overflow-x: auto; padding: 14px 16px; border-radius: 8px; background: var(--code); }
.content table { border-collapse: collapse; display: block; overflow-x: auto; }
.content td, .content th { border: 1px solid var(--rule); padding: 6px 10px; }
`;

/**
 * The article over the page while it shows, and the page's body it made
 * inert, if the body was not already: the one to give back, even after the
 * page put another in its place.
 */
let shown: {
  readonly host: HTMLElement;
  readonly inerted: HTMLElement | null;
  readonly page: HTMLElement;
  readonly body: HTMLElement;
  readonly marks: HTMLElement;
  /** The article's sentences, once they were asked for. */
  sentences: ReadonlyArray<Sentence> | null;
  /** What is marked as being read aloud. */
  marked: Mark | null;
  /** Draws the mark again as the article's lines move: the view resized. */
  readonly resized: ResizeObserver;
} | null = null;

/** The look the main process last set: every article shown takes it. */
let lastLook: Look | null = null;

/** A sentence of the article: its text, and the text nodes it lies in. */
interface Sentence {
  readonly text: string;
  /** Each piece of a text node, `at` characters into the sentence. */
  readonly pieces: ReadonlyArray<{
    readonly node: Text;
    readonly start: number;
    readonly end: number;
    readonly at: number;
  }>;
}

/** Sets each of `styles` on `element` as `!important`, as a page's policy against style attributes allows. */
const style = (element: HTMLElement, styles: Readonly<Record<string, string>>) => {
  for (const [property, value] of Object.entries(styles)) {
    element.style.setProperty(property, value, "important");
  }
};

const paragraph = (className: string, text: string) => {
  const element = document.createElement("p");
  element.className = className;
  element.textContent = text;
  return element;
};

const hide = () => {
  if (shown === null) return;
  shown.marks.replaceChildren();
  shown.resized.disconnect();
  shown.host.remove();
  if (shown.inerted !== null) shown.inerted.inert = false;
  shown = null;
};

const show = () => {
  if (shown !== null) return true;
  // Readability takes its document apart: it reads a copy, with the page's address for its links.
  const copy = document.cloneNode(true);
  if (!(copy instanceof Document)) return false;
  const article = new Readability<Node>(copy, { serializer: (node) => node }).parse();
  const content = article?.content;
  if (article === null || !(content instanceof Element)) return false;

  const host = document.createElement("j3-reader");
  host.setAttribute("tabindex", "-1");
  // A modal view over the page: a screen reader reads the article, not the page left under it.
  host.setAttribute("role", "dialog");
  host.setAttribute("aria-modal", "true");
  host.setAttribute("aria-label", article.title || document.title);
  style(host, {
    display: "block",
    position: "fixed",
    inset: "0",
    "z-index": "2147483647",
    overflow: "auto",
    // Its scroll stops at its ends, rather than go on to the page's.
    "overscroll-behavior": "contain",
    outline: "none",
    margin: "0",
    padding: "0",
    border: "0",
  });
  const shadow = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(SHEET);
  shadow.adoptedStyleSheets = [sheet];

  const page = document.createElement("div");
  page.className = "page";
  const marks = document.createElement("div");
  marks.className = "marks";
  page.append(marks);
  const body = document.createElement("article");
  if (article.lang) body.lang = article.lang;
  if (article.dir) body.dir = article.dir;
  if (article.siteName) body.append(paragraph("site", article.siteName));
  const title = document.createElement("h1");
  title.className = "title";
  title.textContent = article.title || document.title;
  body.append(title);
  if (article.byline) body.append(paragraph("byline", article.byline));
  // Cleaned in the copy, which has no window to load or run anything, before it joins the page.
  const text = document.importNode(cleaned(content), true);
  const wrapper = document.createElement("div");
  wrapper.className = "content";
  wrapper.append(text);
  body.append(wrapper);
  page.append(body);
  shadow.append(page);

  // The page under it keeps its styles: the article, opaque, covers the view. Its body is
  // inert meanwhile, so the person's screen reader and finding in the page have the article
  // alone; it is outside the body, at the root.
  const under = document.body;
  const inerted = under !== null && !under.inert ? under : null;
  if (inerted !== null) inerted.inert = true;
  const resized = new ResizeObserver(() => draw(false));
  resized.observe(body);
  shown = { host, inerted, page, body, marks, sentences: null, marked: null, resized };
  if (lastLook !== null) applyLook(page, lastLook);
  document.documentElement.append(host);
  // The keys scroll the article.
  host.focus({ preventScroll: true });
  return true;
};

const isLook = (value: unknown): value is Look =>
  typeof value === "object" &&
  value !== null &&
  ["font", "size", "lines", "letters", "theme"].every(
    (key) => typeof Reflect.get(value, key) === "string",
  );

const applyLook = (page: HTMLElement, look: Look) => {
  page.dataset["theme"] = look.theme;
  // Set through the style object, which a page's policy against style attributes lets through.
  page.style.setProperty("--font", look.font);
  page.style.setProperty("--size", look.size);
  page.style.setProperty("--lines", look.lines);
  page.style.setProperty("--letters", look.letters);
  // Where a sentence lies moves with the type.
  draw(false);
};

const look = (asked: unknown) => {
  if (!isLook(asked)) return;
  lastLook = asked;
  if (shown !== null) applyLook(shown.page, asked);
};

/** The article's sentences, each in the text nodes it lies in, block by block. */
const sentencesOf = (root: HTMLElement, lang: string): ReadonlyArray<Sentence> => {
  // The block a text node reads in: its nearest ancestor that is not laid out inline.
  const blockOf = (node: Node) => {
    for (let at = node.parentElement; at !== null; at = at.parentElement) {
      if (at === root || getComputedStyle(at).display !== "inline") return at;
    }
    return root;
  };
  const blocks: Array<{ readonly block: Element; readonly nodes: Array<Text> }> = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue;
    const block = blockOf(node);
    const last = blocks.at(-1);
    if (last !== undefined && last.block === block) last.nodes.push(node);
    else blocks.push({ block, nodes: [node] });
  }
  const segmenter = new Intl.Segmenter(lang === "" ? undefined : lang, { granularity: "sentence" });
  const sentences: Array<Sentence> = [];
  for (const { nodes } of blocks) {
    const text = nodes.map((node) => node.data).join("");
    const starts: Array<number> = [];
    let length = 0;
    for (const node of nodes) {
      starts.push(length);
      length += node.data.length;
    }
    for (const { segment, index } of segmenter.segment(text)) {
      // A sentence without the spaces around it, so what is marked is what is read.
      const lead = segment.length - segment.trimStart().length;
      const trimmed = segment.trim();
      if (trimmed === "") continue;
      const from = index + lead;
      const to = from + trimmed.length;
      const pieces = nodes.flatMap((node, at) => {
        const nodeStart = starts[at] ?? 0;
        const start = Math.max(from, nodeStart);
        const end = Math.min(to, nodeStart + node.data.length);
        return start < end
          ? [{ node, start: start - nodeStart, end: end - nodeStart, at: start - from }]
          : [];
      });
      sentences.push({ text: trimmed, pieces });
    }
  }
  return sentences;
};

const text = () => {
  if (shown === null) return null;
  const lang = shown.body.lang;
  shown.sentences ??= sentencesOf(shown.body, lang);
  return { lang, sentences: shown.sentences.map((sentence) => sentence.text) };
};

/** The range of `sentence` from `start` to `end` characters into it; all of it with none. */
const rangeOf = (sentence: Sentence, start = 0, end = sentence.text.length) => {
  const inside = sentence.pieces.filter(
    (piece) => piece.at < end && piece.at + (piece.end - piece.start) > start,
  );
  const first = inside[0];
  const last = inside.at(-1);
  if (first === undefined || last === undefined) return null;
  const range = document.createRange();
  range.setStart(first.node, first.start + Math.max(0, start - first.at));
  range.setEnd(last.node, Math.min(last.end, last.start + (end - last.at)));
  return range;
};

const isMark = (value: unknown): value is Mark | null => {
  if (value === null) return true;
  if (typeof value !== "object") return false;
  const sentence = Reflect.get(value, "sentence");
  const word = Reflect.get(value, "word");
  return (
    typeof sentence === "number" &&
    (word === null ||
      (typeof word === "object" &&
        typeof Reflect.get(word, "start") === "number" &&
        typeof Reflect.get(word, "end") === "number"))
  );
};

const mark = (asked: unknown) => {
  if (shown === null || !isMark(asked)) return;
  shown.marked = asked;
  draw(true);
};

/** Draws what is marked where it lies now, and with `follow` brings it into view. */
const draw = (follow: boolean) => {
  if (shown === null) return;
  const { host, page, marks, marked } = shown;
  marks.replaceChildren();
  const sentence = marked === null ? undefined : shown.sentences?.[marked.sentence];
  if (marked === null || sentence === undefined) return;
  const origin = page.getBoundingClientRect();
  const box = (range: Range | null, className: string) => {
    for (const rect of range?.getClientRects() ?? []) {
      const piece = document.createElement("div");
      piece.className = className;
      style(piece, {
        left: `${rect.left - origin.left - 2}px`,
        top: `${rect.top - origin.top}px`,
        width: `${rect.width + 4}px`,
        height: `${rect.height}px`,
      });
      marks.append(piece);
    }
  };
  const whole = rangeOf(sentence);
  box(whole, "sentence");
  if (marked.word !== null) box(rangeOf(sentence, marked.word.start, marked.word.end), "word");
  if (!follow) return;
  // The sentence read is kept in view, a third of the way down.
  const top = whole?.getBoundingClientRect().top;
  if (top === undefined) return;
  const view = host.getBoundingClientRect();
  if (top < view.top + 48 || top > view.bottom - 96) {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    host.scrollBy({ top: top - view.top - view.height / 3, behavior: still ? "auto" : "smooth" });
  }
};

const reader: PageReader = {
  readable: () => shown !== null || isProbablyReaderable(document),
  show,
  hide,
  look,
  text,
  mark,
};

// This world's global, where the main process finds it: once, however often the script runs.
if (!("j3Reader" in globalThis)) Object.assign(globalThis, { j3Reader: reader });
