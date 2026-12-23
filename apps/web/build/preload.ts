// SPDX-License-Identifier: AGPL-3.0-or-later
import { LANGUAGES } from "@j3-bots/contracts";
import { PAGES_LOOK_KEYS } from "@j3-bots/desktop-bridge";
import type { Plugin, Rolldown } from "vite-plus";
import { WINDOW_ROUTES, WINDOWS, type WebWindow } from "../src/app/windows.ts";

/** What a window loads before it shows anything, past the entry: scripts, and styles. */
interface FirstLoad {
  readonly scripts: ReadonlyArray<string>;
  readonly styles: ReadonlyArray<string>;
  /** Its sentences, by language. */
  readonly messages: Readonly<Record<string, string>>;
}

/** The chunk built from `moduleId`, if the bundle has one. */
const chunkOf = (bundle: Rolldown.OutputBundle, moduleId: string) =>
  Object.values(bundle).find(
    (output): output is Rolldown.OutputChunk =>
      output.type === "chunk" && output.facadeModuleId === moduleId,
  );

/** `chunk` and every chunk it imports statically, with their styles. */
const closure = (bundle: Rolldown.OutputBundle, chunk: Rolldown.OutputChunk) => {
  const scripts = new Set<string>();
  const styles = new Set<string>();
  const visit = (fileName: string) => {
    if (scripts.has(fileName)) return;
    const output = bundle[fileName];
    if (output?.type !== "chunk") return;
    scripts.add(fileName);
    for (const style of output.viteMetadata?.importedCss ?? []) styles.add(style);
    for (const imported of output.imports) visit(imported);
  };
  visit(chunk.fileName);
  return { scripts, styles };
};

/**
 * Starts loading each window's own code and its sentences with the page,
 * instead of after the entry has run.
 *
 * The router loads a window's route when it first draws it, and that
 * route's code names the chunks it imports only once it arrives: on a cold
 * start the app's route alone is some fifty chunks, fetched one wave after
 * another, and its sentences after them (docs/operations/performance.md).
 * The page knows its window from its path and its language from the
 * operator's choice or the browser's, as `windowOf` and `resolveLocale`
 * decide them, so a script in `index.html` asks for all of it at once, as
 * `modulepreload` and style preloads: the router then finds everything
 * loaded or on its way.
 */
export function preloadFirstLoad(): Plugin {
  let root = "";
  return {
    name: "j3-bots:preload-first-load",
    apply: "build",
    configResolved: (config) => {
      root = config.root;
    },
    transformIndexHtml: {
      order: "post",
      handler: (_, context) => {
        const { bundle, chunk: entry } = context;
        if (bundle === undefined || entry === undefined) return;
        const loadedWithEntry = closure(bundle, entry);
        const firstLoads: Record<string, FirstLoad> = {};
        for (const webWindow of WINDOWS) {
          const route = chunkOf(
            bundle,
            `${root}/src/routes/${ROUTE_FILES[webWindow]}?tsr-split=component`,
          );
          if (route === undefined)
            throw new Error(`The build has no chunk for the ${webWindow} window's route.`);
          const { scripts, styles } = closure(bundle, route);
          const messages: Record<string, string> = {};
          for (const language of LANGUAGES) {
            const chunk = chunkOf(bundle, `\0virtual:j3-bots/messages/${webWindow}/${language}`);
            if (chunk === undefined)
              throw new Error(
                `The build has no ${language} sentences for the ${webWindow} window.`,
              );
            messages[language] = `/${chunk.fileName}`;
          }
          firstLoads[webWindow] = {
            scripts: [...scripts]
              .filter((file) => !loadedWithEntry.scripts.has(file))
              .map((file) => `/${file}`),
            styles: [...styles]
              .filter((file) => !loadedWithEntry.styles.has(file))
              .map((file) => `/${file}`),
            messages,
          };
        }
        return [{ tag: "script", children: script(firstLoads), injectTo: "head" }];
      },
    },
  };
}

/** Each window's route file under `src/routes`: for the app, its layout. */
const ROUTE_FILES: Readonly<Record<WebWindow, string>> = {
  app: "_app.tsx",
  quick: "quick.tsx",
  record: "record.tsx",
  "screen-bar": "screen-bar.tsx",
  "screen-marks": "screen-marks.tsx",
  browser: "browser.tsx",
  "app-window": "app-window.$appId.tsx",
  "mini-app": "telegram.mini-app.tsx",
  setup: "setup.android.tsx",
};

/**
 * The script, which picks the page's window as `windowOf` does
 * (src/app/windows.ts) and its language as `resolveLocale` does
 * (packages/i18n) from what src/preferences/preferences.ts stores.
 */
const script = (firstLoads: Readonly<Record<string, FirstLoad>>) => {
  const prefixes = WINDOWS.filter((each) => each !== "app").map((each) => [
    each,
    `/${WINDOW_ROUTES[each]}`,
  ]);
  return `(() => {
  const loads = ${JSON.stringify(firstLoads)};
  const languages = ${JSON.stringify(LANGUAGES)};
  const path = location.pathname;
  const named = ${JSON.stringify(prefixes)}.find(([, prefix]) => path === prefix || path.startsWith(prefix + "/"));
  const load = loads[named ? named[0] : "app"];
  let chosen = null;
  try {
    chosen = localStorage.getItem(${JSON.stringify(PAGES_LOOK_KEYS.language)});
  } catch {}
  const preferred = languages.includes(chosen) ? [chosen] : navigator.languages;
  const resolve = () => {
    for (const tag of preferred) {
      const exact = languages.find((each) => each.toLowerCase() === tag.toLowerCase());
      if (exact) return exact;
      const base = tag.split("-")[0].toLowerCase();
      const same = languages.find((each) => each.split("-")[0].toLowerCase() === base);
      if (same) return same;
    }
    return "en";
  };
  const add = (href, style) => {
    const link = document.createElement("link");
    if (style) {
      link.rel = "preload";
      link.as = "style";
    } else link.rel = "modulepreload";
    link.crossOrigin = "";
    link.href = href;
    document.head.append(link);
  };
  for (const href of load.styles) add(href, true);
  add(load.messages[resolve()], false);
  for (const href of load.scripts) add(href, false);
})();`;
};
