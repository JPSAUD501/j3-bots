// SPDX-License-Identifier: AGPL-3.0-or-later
import { isProbablyReaderable, Readability } from "@mozilla/readability";

// Reader mode, in the page (docs/architecture/browser.md, "Reader mode"):
// built on its own (`dist/reader.js`, with Mozilla's Readability, Apache-2.0,
// whose license the app carries in `dist/notices/readability`), and run by
// the main process in a world of the page's own, apart from the page's
// scripts (`reader.ts`). It says whether the page reads as an article, and
// shows that article over the page, in a closed shadow root the page's
// scripts cannot reach, or takes it away.

interface PageReader {
  /** Whether the page reads as an article. */
  readonly readable: () => boolean;
  /** Shows the page's article over it; false when it has none. */
  readonly show: () => boolean;
  readonly hide: () => void;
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
  min-height: 100%;
  box-sizing: border-box;
  padding: 48px 24px 96px;
  background: #fbfaf7;
  color: #1f1e1c;
  font: 400 19px/1.65 "Iowan Old Style", "Charter", Georgia, "Times New Roman", serif;
  -webkit-font-smoothing: antialiased;
}
article { max-width: 680px; margin: 0 auto; overflow-wrap: break-word; }
.site, .byline {
  font: 500 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #6b6863;
}
.site { margin: 0 0 12px; letter-spacing: 0.02em; }
h1.title { font-size: 36px; line-height: 1.2; margin: 0 0 12px; font-weight: 700; }
.byline { margin: 0 0 32px; }
.content h1, .content h2, .content h3, .content h4 { line-height: 1.3; margin: 1.6em 0 0.5em; }
.content h1 { font-size: 30px; }
.content h2 { font-size: 26px; }
.content h3 { font-size: 22px; }
.content p, .content ul, .content ol, .content blockquote, .content figure, .content pre, .content table { margin: 0 0 1.1em; }
.content img, .content video, .content svg { max-width: 100%; height: auto; }
.content figure { margin-inline: 0; }
.content figcaption { font: 400 14px/1.5 system-ui, sans-serif; color: #6b6863; margin-top: 6px; }
.content a { color: #1c5fb8; }
.content blockquote { margin-inline: 0; padding-inline-start: 18px; border-inline-start: 3px solid #d9d5cd; color: #4a4844; }
.content pre, .content code { font: 15px/1.5 ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
.content pre { overflow-x: auto; padding: 14px 16px; border-radius: 8px; background: #f0ede6; }
.content table { border-collapse: collapse; display: block; overflow-x: auto; }
.content td, .content th { border: 1px solid #d9d5cd; padding: 6px 10px; }
@media (prefers-color-scheme: dark) {
  .page { background: #1d1c1a; color: #e8e5df; }
  .site, .byline, .content figcaption { color: #a09c95; }
  .content a { color: #8ab4f8; }
  .content blockquote { border-color: #4a4742; color: #c9c5be; }
  .content pre { background: #2a2926; }
  .content td, .content th { border-color: #4a4742; }
}
`;

/**
 * The article over the page while it shows, and the page's body it made
 * inert, if the body was not already: the one to give back, even after the
 * page put another in its place.
 */
let shown: { readonly host: HTMLElement; readonly inerted: HTMLElement | null } | null = null;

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
  shown = { host, inerted };
  document.documentElement.append(host);
  // The keys scroll the article.
  host.focus({ preventScroll: true });
  return true;
};

const reader: PageReader = {
  readable: () => shown !== null || isProbablyReaderable(document),
  show,
  hide,
};

// This world's global, where the main process finds it: once, however often the script runs.
if (!("j3Reader" in globalThis)) Object.assign(globalThis, { j3Reader: reader });
