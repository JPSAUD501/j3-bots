// SPDX-License-Identifier: AGPL-3.0-or-later
import { LANGUAGES, type Language } from "@j3-bots/contracts";
import { CATALOGS } from "@j3-bots/i18n/catalogs";
import type { Plugin } from "vite-plus";
import { WINDOW_ROUTES, WINDOWS, type WebWindow } from "../src/app/windows.ts";

/**
 * Each window's sentences, apart: `virtual:j3-bots/messages/<window>/<language>`
 * (src/app/messages.tsx) is the part of that language's catalog the window's
 * code can show, so a window's first load carries no other window's text and
 * no other language's. Those that only code behind `deferred` names
 * (src/lib/deferred.tsx) are a chunk of their own, `…/later`, which that code
 * waits for. Code behind any other `import()` waits for nothing, so its
 * sentences come first.
 *
 * A window's code is every module the page reaches from its entry, through
 * static and dynamic imports alike (so a dialog loaded later finds its
 * sentences there), without the other windows' routes. A sentence is in it
 * when that code names its key: as a string, as a template whose words
 * before the first value begin it (`avatar.shape.${shape}`), as a string
 * ending in a dot that begins it, or, for a plural pair, by the name the two
 * share. A key built from a value at its start (`${group}.title`, or
 * `group + ".title"`) fails the build: it cannot be found. The development
 * server serves every sentence, so it never waits on this.
 */
export function windowMessages(): Plugin {
  const keys = Object.keys(CATALOGS.en);
  let routes = "";
  let building = false;
  /** The module that holds every catalog whole, for the apps: no window's code. */
  let whole: string | null = null;
  const named = new Map<string, Named>();
  const shown = new Map<WebWindow, ReadonlySet<string>>();
  const first = new Map<WebWindow, Promise<ReadonlySet<string>>>();

  return {
    name: "j3-bots:window-messages",
    configResolved: (config) => {
      routes = `${config.root}/src/routes/`;
      building = config.command === "build";
    },
    async buildStart() {
      whole = (await this.resolve("@j3-bots/i18n/catalogs"))?.id ?? null;
      if (whole === null) throw new Error("@j3-bots/i18n/catalogs does not resolve.");
      named.clear();
      shown.clear();
      first.clear();
    },
    resolveId: (id) => (parse(id) === null ? null : `\0${id}`),
    load: (id) => {
      if (!id.startsWith("\0")) return null;
      const part = parse(id.slice(1));
      if (part === null) return null;
      // Built, the chunk is written once every window's code is known (renderChunk).
      if (building)
        return (
          `export default JSON.parse(${JSON.stringify(placeholder(part))});` +
          (part.later
            ? ""
            : `\nexport const later = () => import(${JSON.stringify(idOf({ ...part, later: true }))});`)
        );
      return (
        `import { CATALOGS } from "@j3-bots/i18n/catalogs";\nexport default CATALOGS[${JSON.stringify(part.locale)}];` +
        `\nexport const later = () => Promise.resolve({ default: {} });`
      );
    },
    async renderChunk(code, _chunk, _options, { chunks }) {
      if (!code.includes(PLACEHOLDER)) return null;
      const namedIn = (moduleId: string): Named => {
        const known = named.get(moduleId);
        if (known !== undefined) return known;
        const source = this.getModuleInfo(moduleId)?.code ?? null;
        if (source === null) {
          // A helper the bundler adds has no source and no sentences; any other module has both.
          if (moduleId.startsWith("\0")) return { keys: new Set(), hidden: [], bareImports: [] };
          this.error(`The build kept no code of ${moduleId}, so its sentences cannot be found.`);
        }
        const found = keysNamed(this.parse(source), keys);
        const [hidden] = found.hidden;
        if (hidden !== undefined)
          this.error(
            `${moduleId} builds a key from a value at its start (\`${hidden}\`), so no window ` +
              "would have its sentence. Name the key from its start, as `avatar.shape.${shape}` does.",
          );
        named.set(moduleId, found);
        return found;
      };
      /** Whether a module's sentences are no business of `webWindow`: a library's, another window's route, or sentences themselves. */
      const outside = (moduleId: string, webWindow: WebWindow): boolean => {
        if (moduleId === whole || moduleId.includes("/node_modules/")) return true;
        if (moduleId.startsWith("\0") && parse(moduleId.slice(1)) !== null) return true;
        const route = routeOf(moduleId, routes);
        return route !== null && route !== "__root" && windowOfRoute(route) !== webWindow;
      };
      const shownIn = (webWindow: WebWindow): ReadonlySet<string> => {
        const known = shown.get(webWindow);
        if (known !== undefined) return known;
        const found = new Set<string>();
        const seen = new Set<string>();
        const visit = (moduleId: string) => {
          if (seen.has(moduleId)) return;
          seen.add(moduleId);
          if (outside(moduleId, webWindow)) return;
          for (const key of namedIn(moduleId).keys) found.add(key);
          const info = this.getModuleInfo(moduleId);
          for (const next of [
            ...(info?.importedIds ?? []),
            ...(info?.dynamicallyImportedIds ?? []),
          ])
            visit(next);
        };
        for (const moduleId of this.getModuleIds())
          if (this.getModuleInfo(moduleId)?.isEntry === true) visit(moduleId);
        shown.set(webWindow, found);
        return found;
      };

      const chunkOf = new Map(
        Object.values(chunks).flatMap((chunk) => chunk.moduleIds.map((id) => [id, chunk] as const)),
      );
      /**
       * What the code of `webWindow` names that may run before its later
       * sentences are here: the chunks the entry loads, and those an
       * `import()` outside `deferred` does.
       */
      const readFirst = async (webWindow: WebWindow): Promise<ReadonlySet<string>> => {
        const found = new Set<string>();
        const seen = new Set<string>();
        const pending = Object.values(chunks).filter((chunk) => chunk.isEntry);
        for (let chunk = pending.pop(); chunk !== undefined; chunk = pending.pop()) {
          if (seen.has(chunk.fileName)) continue;
          seen.add(chunk.fileName);
          for (const imported of chunk.imports) {
            const next = chunks[imported];
            if (next !== undefined) pending.push(next);
          }
          for (const moduleId of chunk.moduleIds) {
            if (outside(moduleId, webWindow)) continue;
            const { keys: here, bareImports } = namedIn(moduleId);
            for (const key of here) found.add(key);
            for (const specifier of bareImports) {
              const target = (await this.resolve(specifier, moduleId))?.id;
              // A route of another window, or code the build left out, is not loaded here.
              if (target === undefined || outside(target, webWindow)) continue;
              const next = chunkOf.get(target);
              if (next !== undefined) pending.push(next);
            }
          }
        }
        return found;
      };
      const firstIn = (webWindow: WebWindow): Promise<ReadonlySet<string>> => {
        const reading = first.get(webWindow) ?? readFirst(webWindow);
        first.set(webWindow, reading);
        return reading;
      };

      const messagesOf = async (part: Part) => {
        const catalog = CATALOGS[part.locale];
        const shownKeys = shownIn(part.window);
        const firstKeys = await firstIn(part.window);
        return Object.fromEntries(
          keys.flatMap((key) =>
            shownKeys.has(key) && firstKeys.has(key) !== part.later && isKeyOf(catalog, key)
              ? [[key, catalog[key]]]
              : [],
          ),
        );
      };
      let rendered = code;
      for (const part of PARTS) {
        const marker = JSON.stringify(placeholder(part));
        if (rendered.includes(marker))
          rendered = rendered.replace(
            marker,
            JSON.stringify(JSON.stringify(await messagesOf(part))),
          );
      }
      // Each placeholder becomes its sentences in place, on its line: no mapping worth keeping moves.
      return { code: rendered, map: null };
    },
    generateBundle(_, bundle) {
      for (const output of Object.values(bundle))
        if (output.type === "chunk" && output.code.includes(PLACEHOLDER))
          this.error(`${output.fileName} still reads a window's sentences as a placeholder.`);
    },
  };
}

interface Part {
  readonly window: WebWindow;
  readonly locale: Language;
  /** The sentences only the code the window loads later can show. */
  readonly later: boolean;
}

const PREFIX = "virtual:j3-bots/messages/";

const LATER = "later";
const idOf = (part: Part) =>
  `${PREFIX}${part.window}/${part.locale}${part.later ? `/${LATER}` : ""}`;

/** The part a `virtual:j3-bots/messages/…` id names, or null for any other id. */
const parse = (id: string): Part | null => {
  if (!id.startsWith(PREFIX)) return null;
  const [named, locale, after, ...rest] = id.slice(PREFIX.length).split("/");
  const knownWindow = WINDOWS.find((each) => each === named);
  const knownLocale = LANGUAGES.find((each) => each === locale);
  if (knownWindow === undefined || knownLocale === undefined || rest.length > 0) return null;
  if (after !== undefined && after !== LATER) return null;
  return { window: knownWindow, locale: knownLocale, later: after === LATER };
};

const PARTS: ReadonlyArray<Part> = WINDOWS.flatMap((each) =>
  LANGUAGES.flatMap((locale) => [false, true].map((later) => ({ window: each, locale, later }))),
);

/** What a window's sentences are, built, until the build knows its code. */
const PLACEHOLDER = "j3-bots:messages:";
const placeholder = (part: Part) => `${PLACEHOLDER}${idOf(part)}`;

const isKeyOf = <C extends object>(catalog: C, key: string): key is Extract<keyof C, string> =>
  key in catalog;

/** The route a module belongs to (`quick`, `_app`, `__root`), or null for a module outside src/routes. */
const routeOf = (moduleId: string, routes: string): string | null => {
  if (!moduleId.startsWith(routes)) return null;
  return moduleId.slice(routes.length).split(/[/.?]/)[0] ?? null;
};

/** The window a route's pages are part of: the app has every route no other window has. */
const windowOfRoute = (route: string): WebWindow =>
  WINDOWS.find((each) => each !== "app" && WINDOW_ROUTES[each] === route) ?? "app";

type Node = { readonly type: string } & Readonly<Record<string, unknown>>;

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

/** The text of a template's quasi, as the code reads it. */
const quasiText = (value: unknown): string | null =>
  isNode(value) &&
  typeof value.value === "object" &&
  value.value !== null &&
  "cooked" in value.value &&
  typeof value.value.cooked === "string"
    ? value.value.cooked
    : null;

/** What a module's syntax tree names of `keys` (see `windowMessages`). */
export interface Named {
  readonly keys: ReadonlySet<string>;
  /** Its templates that start with a value and end as keys do, as the code writes them. */
  readonly hidden: ReadonlyArray<string>;
  /** What it imports with an `import()` that `deferred` does not hold, by the specifier. */
  readonly bareImports: ReadonlyArray<string>;
}

/**
 * The words the plural layer adds to a pair's name (packages/i18n): the name
 * is named on its own wherever the pair is read.
 */
const PLURAL_ENDINGS = [".one", ".other"];

export function keysNamed(program: unknown, keys: ReadonlyArray<string>): Named {
  const all = new Set(keys);
  const found = new Set<string>();
  const hidden: Array<string> = [];
  const bareImports: Array<string> = [];
  const beginning = (prefix: string) => {
    for (const key of keys) if (key.startsWith(prefix)) found.add(key);
  };
  const text = (value: string) => {
    if (all.has(value)) found.add(value);
    if (all.has(`${value}.other`)) {
      found.add(`${value}.other`);
      if (all.has(`${value}.one`)) found.add(`${value}.one`);
    }
    if (value.endsWith(".")) beginning(value);
  };
  /** Whether `value`, added after a value, would end some key: `.title`, not `.one`. */
  const ending = (value: string) =>
    /^[\w.-]*\.[\w-]+$/.test(value) &&
    !PLURAL_ENDINGS.includes(value) &&
    keys.some((key) => key.endsWith(value));
  const pending: Array<{ readonly value: unknown; readonly deferred: boolean }> = [
    { value: program, deferred: false },
  ];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    const { value: next } = each;
    if (Array.isArray(next)) {
      for (const value of next) pending.push({ value, deferred: each.deferred });
      continue;
    }
    if (!isNode(next)) continue;
    const deferred =
      each.deferred ||
      (next.type === "CallExpression" &&
        isNode(next.callee) &&
        next.callee.type === "Identifier" &&
        next.callee.name === "deferred");
    if (
      next.type === "ImportExpression" &&
      !deferred &&
      isNode(next.source) &&
      typeof next.source.value === "string"
    )
      bareImports.push(next.source.value);
    if (next.type === "Literal" && typeof next.value === "string") text(next.value);
    if (next.type === "TemplateLiteral" && Array.isArray(next.quasis)) {
      const parts = next.quasis.map(quasiText);
      const [first] = parts;
      const last = parts.at(-1);
      if (parts.length === 1 && first !== null && first !== undefined) text(first);
      else if (first !== null && first !== undefined && first !== "") beginning(first);
      else if (last !== null && last !== undefined && ending(last))
        hidden.push(parts.map((part) => part ?? "").join("${…}"));
    }
    if (
      next.type === "BinaryExpression" &&
      next.operator === "+" &&
      isNode(next.right) &&
      next.right.type === "Literal" &&
      typeof next.right.value === "string" &&
      ending(next.right.value) &&
      !(isNode(next.left) && next.left.type === "Literal")
    )
      hidden.push(`… + ${JSON.stringify(next.right.value)}`);
    for (const value of Object.values(next))
      if (typeof value === "object") pending.push({ value, deferred });
  }
  return { keys: found, hidden, bareImports };
}
