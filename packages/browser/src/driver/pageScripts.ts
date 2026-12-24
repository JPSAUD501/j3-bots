// SPDX-License-Identifier: AGPL-3.0-or-later
// The focus, field and option checks follow T3 Code v0.1.13,
// apps/server/src/preview/ServerBrowserPage.ts (MIT License, Copyright (c) 2026 T3 Tools Inc.;
// see this package's NOTICE).
//
// Functions that run in the page. Playwright sends each one's source, so none may use
// anything outside its own body. What they return comes from the page, whose script can
// change what they read: a caller checks it before trusting it.
//
// The page's own names are declared here, for this module alone: the few parts of the DOM
// these functions use. A program that imports the driver, such as the server's, has no DOM
// library, and must not get one, since its `fetch` and its streams are Node's. A program
// that has one, or has empty stand-ins for its names, gives Playwright's handles element
// types of its own; so a function an element is passed to takes it as unknown and checks
// it with these names, in the page.

/** The parts of a DOM node these functions use. */
interface PageNode {
  readonly isConnected: boolean;
  getRootNode(): PageNode;
}

/** The parts of a DOM element these functions use: what every element has, SVG's too. */
interface PageElement extends PageNode {
  readonly tagName: string;
  readonly shadowRoot: PageShadowRoot | null;
  readonly assignedSlot: PageElement | null;
  readonly parentElement: PageElement | null;
  readonly scrollLeft: number;
  readonly scrollTop: number;
  readonly scrollWidth: number;
  readonly scrollHeight: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
  closest(selectors: string): PageElement | null;
  contains(other: PageNode | null): boolean;
  getAttribute(name: string): string | null;
}

interface PageHTMLElement extends PageElement {
  readonly isContentEditable: boolean;
  readonly innerText: string;
  focus(): void;
}

interface PageInputElement extends PageHTMLElement {
  readonly type: string;
  readonly disabled: boolean;
  readonly readOnly: boolean;
  readonly checked: boolean;
  readonly indeterminate: boolean;
  value: string;
  /** Null for a type with no text selection, such as `email` or `number`. */
  readonly selectionStart: number | null;
  readonly selectionEnd: number | null;
  select(): void;
  getBoundingClientRect(): { readonly width: number; readonly height: number };
  dispatchEvent(event: PageEvent): boolean;
  readonly form: { querySelectorAll(selectors: string): ArrayLike<unknown> } | null;
  readonly autocomplete: string;
  /** -1 when the field sets no limit. */
  readonly maxLength: number;
  readonly name: string;
  readonly id: string;
}

/** An event, as a script makes one to tell the page a field changed. */
/** A frame element: where its box lies, and its border's width. */
interface PageFrameElement extends PageHTMLElement {
  readonly clientLeft: number;
  readonly clientTop: number;
  getBoundingClientRect(): { readonly left: number; readonly top: number };
}

interface PageEvent {
  readonly type: string;
}

interface PageTextAreaElement extends PageHTMLElement {
  readonly disabled: boolean;
  readonly readOnly: boolean;
}

interface PageLabelElement extends PageHTMLElement {
  readonly control: PageHTMLElement | null;
}

interface PageSelectElement extends PageHTMLElement {
  readonly options: ArrayLike<{ readonly value: string; readonly label: string }>;
}

interface PageShadowRoot extends PageNode {
  readonly host: PageElement;
  readonly activeElement: PageElement | null;
  elementFromPoint(x: number, y: number): PageElement | null;
}

interface PageDocument extends PageNode {
  readonly activeElement: PageElement | null;
  readonly body: PageHTMLElement | null;
  readonly scrollingElement: PageElement | null;
  readonly title: string;
  readonly readyState: string;
  elementFromPoint(x: number, y: number): PageElement | null;
  execCommand(command: string, showUi: boolean, value: string): boolean;
  querySelectorAll(selectors: string): ArrayLike<unknown>;
}

/** An event as a listener of the window hears it: a submit, a key, a click. */
interface PageDomEvent {
  readonly isTrusted: boolean;
  readonly target: unknown;
  readonly key?: unknown;
}

/** A DOM interface as `instanceof` checks against it. */
interface PageClass<T> {
  new (): T;
  readonly prototype: T;
}

declare const document: PageDocument;
declare const Document: PageClass<PageDocument>;
declare const Element: PageClass<PageElement>;
declare const ShadowRoot: PageClass<PageShadowRoot>;
declare const HTMLElement: PageClass<PageHTMLElement>;
declare const HTMLInputElement: PageClass<PageInputElement>;
declare const HTMLTextAreaElement: PageClass<PageTextAreaElement>;
declare const HTMLLabelElement: PageClass<PageLabelElement>;
declare const HTMLSelectElement: PageClass<PageSelectElement>;
declare const HTMLIFrameElement: PageClass<PageFrameElement>;
declare const Event: new (type: string, init: { readonly bubbles: boolean }) => PageEvent;
declare const location: { readonly href: string; readonly origin: string };
declare const getComputedStyle: (element: PageElement) => {
  readonly visibility: string;
  readonly paddingLeft: string;
  readonly paddingTop: string;
  readonly overflowX: string;
  readonly overflowY: string;
  readonly direction: string;
};
declare const innerWidth: number;
declare const innerHeight: number;
declare const devicePixelRatio: number;
declare const addEventListener: (
  type: string,
  listener: (event: PageDomEvent) => void,
  capture: boolean,
) => void;
declare const self: unknown;
declare const top: unknown;

/**
 * Focuses the target, or the element in focus when there is none, if it
 * takes typed text, and says whether focus is now in it.
 */
export const focusTextTarget = (target: unknown): boolean => {
  const nonText = [
    "button",
    "checkbox",
    "color",
    "file",
    "hidden",
    "image",
    "radio",
    "range",
    "reset",
    "submit",
  ];
  if (target !== null && !(target instanceof Element)) return false;
  let element = target ?? document.activeElement;
  if (target === null) {
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    // Focus inside a frame is checked in the frame, and an editable frame would pass as editable.
    if (element && ["IFRAME", "FRAME", "FENCEDFRAME", "OBJECT", "EMBED"].includes(element.tagName))
      return false;
  }
  if (!(element instanceof HTMLElement)) return false;
  const field =
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !nonText.includes(element.type));
  if (!(field || element.isContentEditable)) return false;
  if (
    (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) &&
    (element.disabled || element.readOnly)
  )
    return false;
  element.focus();
  const root = element.getRootNode();
  const active = root instanceof ShadowRoot || root instanceof Document ? root.activeElement : null;
  return active !== null && (active === element || element.contains(active));
};

/** Whether the focus is in the target already, or in the control it labels. */
export const holdsFocus = (target: unknown): boolean => {
  if (!(target instanceof Element)) return false;
  const element = target instanceof HTMLLabelElement ? (target.control ?? target) : target;
  const root = element.getRootNode();
  const active = root instanceof ShadowRoot || root instanceof Document ? root.activeElement : null;
  return active !== null && (active === element || element.contains(active));
};

/** Whether the target is, or labels, a picker or slider, which takes its value only from fill. */
export const isValueOnlyInput = (target: unknown): boolean => {
  if (!(target instanceof Element)) return false;
  const label = target.closest("label");
  const element =
    target instanceof HTMLLabelElement
      ? target.control
      : ((label instanceof HTMLLabelElement ? label.control : null) ?? target);
  return (
    element instanceof HTMLInputElement &&
    ["color", "date", "datetime-local", "month", "range", "time", "week"].includes(element.type)
  );
};

/**
 * Whether the target, or the control it labels, is checked: a box, a radio,
 * or an element with `aria-checked`. Null for any other element, and for
 * one checked only in part.
 */
export const checkedState = (target: unknown): boolean | null => {
  if (!(target instanceof Element)) return null;
  const element = target instanceof HTMLLabelElement ? (target.control ?? target) : target;
  if (element instanceof HTMLInputElement && ["checkbox", "radio"].includes(element.type))
    return element.indeterminate ? null : element.checked;
  const aria = element.getAttribute("aria-checked");
  return aria === "true" ? true : aria === "false" ? false : null;
};

/** A `<select>`'s options, or null for any other element. */
export const selectOptions = (
  element: unknown,
): ReadonlyArray<{ readonly value: string; readonly label: string }> | null =>
  element instanceof HTMLSelectElement
    ? Array.from(element.options, ({ value, label }) => ({ value, label: label.trim() }))
    : null;

/** Whether the point, in CSS pixels, lands in a field that takes typed text. */
export const editableAt = ([x, y]: readonly [number, number]): boolean => {
  const nonText = [
    "button",
    "checkbox",
    "color",
    "file",
    "hidden",
    "image",
    "radio",
    "range",
    "reset",
    "submit",
  ];
  let element = document.elementFromPoint(x, y);
  while (element?.shadowRoot) {
    const inner = element.shadowRoot.elementFromPoint(x, y);
    if (inner === null || inner === element) break;
    element = inner;
  }
  if (element === null) return false;
  const field = element.closest("input, textarea, [contenteditable]") ?? element;
  if (field instanceof HTMLElement && field.isContentEditable) return true;
  if (field instanceof HTMLTextAreaElement) return !field.disabled && !field.readOnly;
  return (
    field instanceof HTMLInputElement &&
    !nonText.includes(field.type) &&
    !field.disabled &&
    !field.readOnly
  );
};

/** Whether the page's visible text holds `text`. */
export const pageHasText = (text: string): boolean =>
  (document.body?.innerText ?? "").includes(text);

/** The element in focus, through open shadow roots: a frame's own element when the focus is in it. */
export const focusedElement = (): unknown => {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
};

/** The element at the point, in CSS pixels, through open shadow roots. */
export const elementAt = ([x, y]: readonly [number, number]): unknown => {
  let element = document.elementFromPoint(x, y);
  while (element?.shadowRoot) {
    const inner = element.shadowRoot.elementFromPoint(x, y);
    if (inner === null || inner === element) break;
    element = inner;
  }
  return element;
};

/**
 * What a wheel over `element` may scroll in its frame, the innermost first: each container around
 * it that scrolls, then the page itself.
 */
export const scrollersOf = (element: unknown): ReadonlyArray<unknown> => {
  const page = document.scrollingElement;
  const scrollers: Array<unknown> = [];
  let at = element instanceof Element ? element : null;
  while (at !== null) {
    const style = getComputedStyle(at);
    const scrolls = [style.overflowX, style.overflowY].some((flow) =>
      ["auto", "scroll", "overlay"].includes(flow),
    );
    if (at !== page && scrolls) scrollers.push(at);
    const root = at.getRootNode();
    at = at.assignedSlot ?? at.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
  if (page !== null) scrollers.push(page);
  return scrollers;
};

/** Where each scroller is, and how far it goes left, right, up and down from there. */
export const scrollPlaces = (scrollers: ReadonlyArray<unknown>) =>
  scrollers.map((scroller) => {
    if (!(scroller instanceof Element)) return { x: 0, y: 0, left: 0, right: 0, up: 0, down: 0 };
    const { scrollLeft: x, scrollTop: y } = scroller;
    const width = scroller.scrollWidth - scroller.clientWidth;
    // Written from right to left, it starts at its right end and goes below zero.
    const start = getComputedStyle(scroller).direction === "rtl" ? -width : 0;
    return {
      x,
      y,
      left: x - start,
      right: start + width - x,
      up: y,
      down: scroller.scrollHeight - scroller.clientHeight - y,
    };
  });

export const documentState = () => ({
  title: document.title,
  loading: document.readyState !== "complete",
});

export const viewportSize = () => ({
  width: innerWidth,
  height: innerHeight,
  ratio: devicePixelRatio,
});

/**
 * Where a frame element's content starts, in the viewport of the frame that
 * holds it: its box, past its border and padding. Null for anything else.
 */
export const frameOrigin = (
  element: unknown,
): { readonly x: number; readonly y: number } | null => {
  if (!(element instanceof HTMLIFrameElement)) return null;
  const box = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return {
    x: box.left + element.clientLeft + Number.parseFloat(style.paddingLeft),
    y: box.top + element.clientTop + Number.parseFloat(style.paddingTop),
  };
};

/** The document of the frame this runs in, to tell it from the one the frame shows next. */
export const ownDocument = () => document;

/** Whether the frame still shows `held`, a document it gave before (`ownDocument`). */
export const showsStill = (held: unknown) => held === document;

/** Whether the element is still in its document. */
export const isConnected = (element: unknown): boolean =>
  element instanceof Element && element.isConnected;

// ---------------------------------------------------------------------------
// Typing a saved login. These run in an isolated world of the page's top frame,
// whose names and prototypes the page's own script cannot reach.

/** The field a saved login types into: an input the page shows in its top frame. */
export type FillInput = PageInputElement;

/**
 * Types `value` into the focused field, in one step with the checks that it
 * may: the page is at `url`, loaded, and its focus is on an input of its top
 * frame (through open shadow roots) that `field` fits, shown and taking
 * input. Nothing of the page's runs between the checks and the typing, so
 * the page cannot move the focus in between. The value goes in through the
 * document's own editing, which can only reach this document: never an
 * embedded frame's. Focus inside an embedded frame leaves the frame's
 * element focused here, which is no input.
 *
 * Answers the field once the value is in it, exactly as typed; why not when
 * nothing was typed; `missed` when the field took it otherwise, after it is
 * put back as it was.
 */
export const typeLogin = (
  field: string,
  url: string,
  value: string,
): PageInputElement | "field" | "navigated" | "loading" | "missed" => {
  const fits: Readonly<Record<string, ReadonlyArray<string>>> = {
    username: ["text", "email", "tel"],
    password: ["password"],
    totp: ["text", "tel", "number", "password"],
  };
  if (location.href !== url) return "navigated";
  if (document.readyState !== "complete") return "loading";
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  if (!(element instanceof HTMLInputElement)) return "field";
  if (!(fits[field] ?? []).includes(element.type) || element.disabled || element.readOnly)
    return "field";
  const box = element.getBoundingClientRect();
  if (box.width < 1 || box.height < 1 || getComputedStyle(element).visibility !== "visible")
    return "field";
  const before = element.value;
  const start = element.selectionStart ?? before.length;
  const end = element.selectionEnd ?? before.length;
  const expected = before.slice(0, start) + value + before.slice(end);
  if (!document.execCommand("insertText", false, value)) return "field";
  if (element.isConnected && element.value === expected) return element;
  // The field took the value otherwise than typed (a `maxlength` cut it, or
  // the page rewrote it): what it holds now goes, so no part of a value is
  // left behind or submitted.
  element.value = before;
  element.dispatchEvent(new Event("input", { bubbles: true }));
  return "missed";
};

/** Whether the field left its page or the page emptied it itself. */
export const fieldGone = (field: PageInputElement): boolean =>
  !field.isConnected || field.value.length === 0;

/**
 * Empties the field and says whether it is empty: selected and deleted
 * through the document's editing, as a person's Backspace would, in one step
 * so the deletion cannot land elsewhere; then emptied outright if the page
 * kept anything.
 */
export const emptyField = (field: PageInputElement): boolean => {
  if (!field.isConnected) return true;
  field.focus();
  field.select();
  document.execCommand("delete", false, "");
  if (field.value.length > 0) {
    field.value = "";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  return field.value.length === 0;
};

// ---------------------------------------------------------------------------
// The person's logins in a desktop's tab (decision 0114). These run in an
// isolated world of the page's top frame too, which the page's script cannot
// see or call into.

/**
 * Watches the top frame's document for a sign-in the person sends: a form
 * submitted, Enter in a field, or a click on a button. Each time, it hands
 * `binding` (a function the host put in this world) what the sign-in holds:
 * the first password field that has a value, and the user name field with a
 * value before it, in its form if it has one; or, on a page that asks for
 * the user name first, that field alone. Nothing else of the page is read.
 * The host decides whether it was the person's and whether it was a sign-in.
 */
export const watchSignIns = (binding: string): void => {
  if (self !== top) return;
  const inputs = (from: { querySelectorAll(selectors: string): ArrayLike<unknown> }) =>
    Array.from(from.querySelectorAll("input")).filter(
      (input): input is PageInputElement => input instanceof HTMLInputElement,
    );
  const isName = (input: PageInputElement) =>
    ["text", "email", "tel"].includes(input.type) ||
    ["username", "email"].includes(input.autocomplete);
  const looksLikeName = (input: PageInputElement) =>
    input.type === "email" ||
    ["username", "email"].includes(input.autocomplete) ||
    /user|login|email|account/i.test(`${input.name} ${input.id}`);
  const report = () => {
    const send: unknown = Reflect.get(globalThis, binding);
    if (typeof send !== "function") return;
    const password = inputs(document).find(
      (input) => input.type === "password" && input.value !== "",
    );
    const scope = inputs(password?.form ?? document);
    const before = password === undefined ? scope : scope.slice(0, scope.indexOf(password));
    const name = before.filter((input) => isName(input) && input.value !== "").at(-1);
    if (password === undefined && (name === undefined || !looksLikeName(name))) return;
    Reflect.apply(send, undefined, [
      // The document's origin, read in this world, where the page cannot change what it reads.
      JSON.stringify({
        origin: location.origin,
        username: name?.value ?? "",
        password: password?.value ?? "",
      }),
    ]);
  };
  addEventListener(
    "submit",
    (event) => {
      if (event.isTrusted) report();
    },
    true,
  );
  addEventListener(
    "keydown",
    (event) => {
      if (event.isTrusted && event.key === "Enter" && event.target instanceof HTMLInputElement)
        report();
    },
    true,
  );
  addEventListener(
    "click",
    (event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const pressed = event.target.closest(
        'button, input[type="submit"], input[type="image"], [role="button"]',
      );
      if (pressed !== null) report();
    },
    true,
  );
};

/** Whether the top frame shows a password field: a page that still asks for one did not sign in. */
export const asksForPassword = (): boolean =>
  Array.from(document.querySelectorAll('input[type="password"]')).some((input) => {
    if (!(input instanceof HTMLInputElement)) return false;
    const box = input.getBoundingClientRect();
    return box.width >= 1 && box.height >= 1 && getComputedStyle(input).visibility === "visible";
  });

/**
 * The most characters the field the person is in takes for a new password,
 * once the page is at `url` and loaded: the focused field of the top frame,
 * a password field whose `autocomplete` asks for a new one. Null when the
 * field sets no limit; otherwise why there is none to fill.
 */
export const newPasswordLength = (
  url: string,
): number | null | "field" | "navigated" | "loading" => {
  if (location.href !== url) return "navigated";
  if (document.readyState !== "complete") return "loading";
  const focused = document.activeElement;
  if (
    !(focused instanceof HTMLInputElement) ||
    focused.type !== "password" ||
    focused.disabled ||
    focused.readOnly ||
    !focused.autocomplete.toLowerCase().split(/\s+/).includes("new-password")
  )
    return "field";
  return focused.maxLength > 0 ? focused.maxLength : null;
};

/**
 * Puts `password`, made for the person, into the new password field they
 * are in, and into each other field of its form, shown, that asks for a new
 * password, as a sign-up's repeat does, once the page is at `url` and
 * loaded. Each value goes in through the document's own editing, as
 * `fillSignIn` puts one. Nothing is sent. Answers whether it was filled, or
 * why not.
 */
export const fillNewPassword = (
  url: string,
  password: string,
): "filled" | "field" | "navigated" | "loading" => {
  if (location.href !== url) return "navigated";
  if (document.readyState !== "complete") return "loading";
  const asksNew = (input: PageInputElement) =>
    input.type === "password" &&
    !input.disabled &&
    !input.readOnly &&
    input.autocomplete.toLowerCase().split(/\s+/).includes("new-password");
  const focused = document.activeElement;
  if (!(focused instanceof HTMLInputElement) || !asksNew(focused)) return "field";
  const shown = (input: PageInputElement) => {
    const box = input.getBoundingClientRect();
    return box.width >= 1 && box.height >= 1 && getComputedStyle(input).visibility === "visible";
  };
  const scope = Array.from((focused.form ?? document).querySelectorAll("input"));
  const fields = scope.filter(
    (input): input is PageInputElement =>
      input instanceof HTMLInputElement && input !== focused && asksNew(input) && shown(input),
  );
  const put = (field: PageInputElement) => {
    field.focus();
    field.select();
    if (!document.execCommand("insertText", false, password) || field.value !== password) {
      field.value = password;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    field.dispatchEvent(new Event("change", { bubbles: true }));
    return field.value === password;
  };
  const others = fields.map(put);
  // The person's own field last, so the keys stay where they were.
  const own = put(focused);
  return own && others.every(Boolean) ? "filled" : "field";
};

/**
 * Puts a login the person picked into the page's sign-in fields, in one call
 * with the checks that it may: the page is at `url` and loaded. The first
 * password field shown takes `password`, and the user name field shown
 * before it `username`; with no password field, a page's only user name
 * field takes `username`. Each value replaces what the field held, through
 * the document's own editing as a browser's autofill does, so the page hears
 * it as typed. Nothing is sent. Answers the fields filled, or why none was.
 */
export const fillSignIn = (
  url: string,
  username: string | null,
  password: string,
): "username" | "password" | "both" | "field" | "navigated" | "loading" => {
  if (location.href !== url) return "navigated";
  if (document.readyState !== "complete") return "loading";
  const shown = Array.from(document.querySelectorAll("input")).filter(
    (input): input is PageInputElement => {
      if (!(input instanceof HTMLInputElement) || input.disabled || input.readOnly) return false;
      const box = input.getBoundingClientRect();
      return box.width >= 1 && box.height >= 1 && getComputedStyle(input).visibility === "visible";
    },
  );
  const isName = (input: PageInputElement) =>
    ["text", "email", "tel"].includes(input.type) ||
    ["username", "email"].includes(input.autocomplete);
  const passwordField = shown.find((input) => input.type === "password");
  const names = shown.filter(isName);
  const nameField =
    passwordField === undefined
      ? names.length === 1
        ? names[0]
        : undefined
      : shown.slice(0, shown.indexOf(passwordField)).filter(isName).at(-1);
  if (passwordField === undefined && nameField === undefined) return "field";
  const put = (field: PageInputElement, value: string) => {
    field.focus();
    field.select();
    if (!document.execCommand("insertText", false, value) || field.value !== value) {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    field.dispatchEvent(new Event("change", { bubbles: true }));
    return field.value === value;
  };
  const named = username !== null && nameField !== undefined && put(nameField, username);
  const passworded = passwordField !== undefined && put(passwordField, password);
  if (named && passworded) return "both";
  if (passworded) return "password";
  return named ? "username" : "field";
};
