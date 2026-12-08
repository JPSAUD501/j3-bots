// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- an icon the extension names by path is read from its folder, in Electron's own call.
import * as NodePath from "node:path";
import type { BrowserExtensionId } from "@j3-bots/contracts";
import type { ExtensionButton } from "@j3-bots/desktop-bridge/extensions";
import * as Schema from "effect/Schema";
import { type NativeImage, nativeImage } from "electron";
import type { Loaded } from "./loaded.ts";
import { refuse, type Router } from "./router.ts";
import type { TabsApi } from "./tabs.ts";

// `chrome.action` (and MV2's `chrome.browserAction`), the extensions'
// buttons in the toolbar (decision 0178): what each shows, for every tab and
// for one, as the extension sets it over its manifest's defaults, which the
// browser's window asks for already drawn for its tab in front. A press with
// no popup is the extension's `onClicked`; one with a popup opens it, which
// the window draws under the button.

/** The size a button's icon is drawn at: Chrome's 16 pixels, twice over for sharp screens. */
const ICON_SIZE = 32;
/** The most characters of a badge Chrome shows; the rest it cuts. */
const MAX_BADGE = 4;
/** Chrome's badge color until an extension sets one. */
const DEFAULT_BADGE = "rgb(95 99 104)";

const TabId = Schema.optional(Schema.Int);
const Color = Schema.Union([
  Schema.String,
  Schema.Array(Schema.Int).check(Schema.isBetweenLength(3, 4)),
]);
const Pictures = Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]);

/** What an extension set of its button, for every tab or one; what it left alone is the defaults'. */
interface Settings {
  title?: string;
  badge?: string;
  badgeColor?: string;
  badgeTextColor?: string;
  icon?: string | null;
  popup?: string;
  enabled?: boolean;
}

/** A color as Chrome takes it, as CSS: its text, or red, green, blue and alpha from 0 to 255. */
const cssOf = (color: typeof Color.Type): string => {
  if (typeof color === "string") return color;
  const [red = 0, green = 0, blue = 0, alpha = 255] = color;
  return `rgb(${red} ${green} ${blue} / ${(alpha / 255).toFixed(3)})`;
};
/** A CSS color as Chrome answers `getBadgeBackgroundColor`: red, green, blue and alpha. */
const rgbaOf = (css: string): ReadonlyArray<number> => {
  const parts = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(css);
  if (parts === null) return [0, 0, 0, 0];
  const [, red = "0", green = "0", blue = "0", alpha = "1"] = parts;
  return [Number(red), Number(green), Number(blue), Math.round(Number(alpha) * 255)];
};

/** An image as the button draws it: a PNG's data URL at its size, or none when it is not a picture. */
const drawn = (image: NativeImage): string | null => {
  if (image.isEmpty()) return null;
  const url = image.resize({ width: ICON_SIZE, height: ICON_SIZE, quality: "best" }).toDataURL();
  return url.startsWith("data:image/png;base64,") ? url : null;
};

/** Of pictures by their sizes, the one nearest the button's from above, else the largest. */
const bestOf = (pictures: string | Readonly<Record<string, string>>): string | undefined => {
  if (typeof pictures === "string") return pictures;
  const sized = Object.entries(pictures)
    .map(([size, picture]) => ({ size: Number.parseInt(size, 10), picture }))
    .filter((each) => Number.isFinite(each.size))
    .toSorted((a, b) => a.size - b.size);
  return (sized.find((each) => each.size >= ICON_SIZE) ?? sized.at(-1))?.picture;
};

/** The picture at `file`, a path within `extension`'s folder; none for one outside it. */
const fileIcon = (extension: Loaded, file: string): string | null => {
  const folder = NodePath.resolve(extension.folder);
  const path = NodePath.resolve(folder, file.replace(/^\/+/, ""));
  if (!path.startsWith(`${folder}${NodePath.sep}`)) return null;
  return drawn(nativeImage.createFromPath(path));
};

export interface ActionApi {
  /** Every running extension's button, as it shows on the tab `tab`. */
  readonly buttons: (tab: number | null) => ReadonlyArray<ExtensionButton>;
  /** The person pressed `extension`'s button, which shows no popup, on the tab `tab`. */
  readonly pressed: (extension: Loaded, tab: number) => void;
  /** `extension`'s popup on the tab `tab`: `""` for none. */
  readonly popupOf: (extension: Loaded, tab: number | null) => string;
  /**
   * The tab `tab` went to another page, or closed: what each extension set
   * of its button there is gone, as Chrome clears it.
   */
  readonly tabLeft: (tab: number) => void;
  readonly forget: (extension: BrowserExtensionId) => void;
}

export const makeActionApi = (options: {
  readonly router: Router;
  readonly tabs: TabsApi;
  /** The extensions that run. */
  readonly loaded: () => ReadonlyArray<Loaded>;
  /** An extension asked to open its popup (`openPopup`): answers whether it opened. */
  readonly popupAsked: (extension: Loaded) => boolean;
  /** An extension's button changed: the browser's windows draw it again. */
  readonly changed: () => void;
}): ActionApi => {
  const { router, tabs } = options;
  const everyTab = new Map<BrowserExtensionId, Settings>();
  const byTab = new Map<BrowserExtensionId, Map<number, Settings>>();
  /** Each extension's default icon from its manifest, drawn once. */
  const defaultIcons = new Map<BrowserExtensionId, string | null>();

  const manifestAction = (extension: Loaded) =>
    extension.manifest.manifest_version === 2
      ? extension.manifest.browser_action
      : extension.manifest.action;
  const defaultIcon = (extension: Loaded) => {
    const known = defaultIcons.get(extension.id);
    if (known !== undefined) return known;
    const fromAction = manifestAction(extension)?.default_icon;
    const file = bestOf(fromAction ?? extension.manifest.icons ?? {});
    const icon = file === undefined ? null : fileIcon(extension, file);
    defaultIcons.set(extension.id, icon);
    return icon;
  };
  const popupPage = (extension: Loaded, page: string) =>
    page === "" ? "" : (URL.parse(page.replace(/^\/+/, ""), extension.url)?.href ?? "");

  /** What `extension`'s button shows on `tab`: what it set there, over what it set for every tab, over its manifest's. */
  const shown = (extension: Loaded, tab: number | null) => {
    const set = {
      ...everyTab.get(extension.id),
      ...(tab === null ? {} : byTab.get(extension.id)?.get(tab)),
    };
    const defaults = manifestAction(extension);
    return {
      title: set.title ?? defaults?.default_title ?? extension.name,
      badge: set.badge ?? "",
      badgeColor: set.badgeColor ?? DEFAULT_BADGE,
      badgeTextColor: set.badgeTextColor ?? null,
      icon: set.icon === undefined ? defaultIcon(extension) : set.icon,
      popup: set.popup ?? popupPage(extension, defaults?.default_popup ?? ""),
      enabled: set.enabled ?? true,
    };
  };

  /** Sets `change` for `tab`, or every tab, and has the windows draw the button again. */
  const set = (extension: Loaded, tab: number | undefined, change: Settings) => {
    if (tab === undefined) everyTab.set(extension.id, { ...everyTab.get(extension.id), ...change });
    else {
      if (tabs.byId(tab) === undefined) refuse(`No tab with id: ${tab}.`);
      const of = byTab.get(extension.id) ?? new Map<number, Settings>();
      of.set(tab, { ...of.get(tab), ...change });
      byTab.set(extension.id, of);
    }
    options.changed();
  };
  const tabOf = (tab: number | undefined) => {
    if (tab !== undefined && tabs.byId(tab) === undefined) refuse(`No tab with id: ${tab}.`);
    return tab ?? null;
  };

  for (const prefix of ["action", "browserAction"]) {
    const handle = <A extends ReadonlyArray<unknown>>(
      name: string,
      args: Schema.Codec<A, unknown>,
      run: (extension: Loaded, args: A) => unknown,
    ) =>
      router.handle(`${prefix}.${name}`, {
        args,
        run: (caller, decoded) => run(caller.extension, decoded),
      });
    const Details = <F extends Schema.Struct.Fields>(fields: F) =>
      Schema.Tuple([Schema.Struct({ tabId: TabId, ...fields })]);
    const Of = Schema.Tuple([Schema.optional(Schema.Struct({ tabId: TabId }))]);

    handle("setTitle", Details({ title: Schema.String }), (extension, [{ tabId, title }]) =>
      set(extension, tabId, { title }),
    );
    handle("getTitle", Of, (extension, [details]) => shown(extension, tabOf(details?.tabId)).title);
    handle(
      "setBadgeText",
      Details({ text: Schema.optional(Schema.NullOr(Schema.String)) }),
      (extension, [{ tabId, text }]) =>
        set(extension, tabId, { badge: (text ?? "").slice(0, MAX_BADGE) }),
    );
    handle(
      "getBadgeText",
      Of,
      (extension, [details]) => shown(extension, tabOf(details?.tabId)).badge,
    );
    handle("setBadgeBackgroundColor", Details({ color: Color }), (extension, [{ tabId, color }]) =>
      set(extension, tabId, { badgeColor: cssOf(color) }),
    );
    handle("getBadgeBackgroundColor", Of, (extension, [details]) =>
      rgbaOf(shown(extension, tabOf(details?.tabId)).badgeColor),
    );
    handle("setBadgeTextColor", Details({ color: Color }), (extension, [{ tabId, color }]) =>
      set(extension, tabId, { badgeTextColor: cssOf(color) }),
    );
    handle("getBadgeTextColor", Of, (extension, [details]) => {
      const color = shown(extension, tabOf(details?.tabId)).badgeTextColor;
      return color === null ? [255, 255, 255, 255] : rgbaOf(color);
    });
    handle(
      "setIcon",
      Details({ path: Schema.optional(Pictures), imageData: Schema.optional(Pictures) }),
      (extension, [{ tabId, path, imageData }]) => {
        const picture = imageData === undefined ? undefined : bestOf(imageData);
        const file = path === undefined ? undefined : bestOf(path);
        const icon =
          picture !== undefined
            ? drawn(nativeImage.createFromDataURL(picture))
            : file !== undefined
              ? fileIcon(extension, file)
              : undefined;
        if (icon === undefined || icon === null)
          refuse("Either path or imageData property must be specified.");
        set(extension, tabId, { icon });
      },
    );
    handle("setPopup", Details({ popup: Schema.String }), (extension, [{ tabId, popup }]) => {
      const page = popupPage(extension, popup);
      if (popup !== "" && !page.startsWith(extension.url))
        refuse("The popup must be one of the extension's own pages.");
      set(extension, tabId, { popup: page });
    });
    handle("getPopup", Of, (extension, [details]) => shown(extension, tabOf(details?.tabId)).popup);
    handle("enable", Schema.Tuple([Schema.optional(Schema.Int)]), (extension, [tabId]) =>
      set(extension, tabId, { enabled: true }),
    );
    handle("disable", Schema.Tuple([Schema.optional(Schema.Int)]), (extension, [tabId]) =>
      set(extension, tabId, { enabled: false }),
    );
    handle(
      "isEnabled",
      Schema.Tuple([Schema.optional(Schema.Int)]),
      (extension, [tabId]) => shown(extension, tabOf(tabId)).enabled,
    );
    // Whether the person pinned it is theirs to know: Chrome tells it, and so does this.
    handle("getUserSettings", Schema.Tuple([]), () => ({ isOnToolbar: true }));
    handle(
      "openPopup",
      Schema.Tuple([Schema.optional(Schema.Struct({ windowId: Schema.optional(Schema.Int) }))]),
      (extension) => {
        const tab = tabs.activeTab();
        if (shown(extension, tab?.contents.id ?? null).popup === "")
          refuse("Extension does not have a popup on the active tab.");
        if (!options.popupAsked(extension)) refuse("Could not find an active browser window.");
      },
    );
  }

  return {
    buttons: (tab) =>
      options
        .loaded()
        .filter((extension) => manifestAction(extension) !== undefined)
        .map((extension) => ({ extension: extension.id, ...shown(extension, tab) })),
    pressed: (extension, tab) => {
      if (!shown(extension, tab).enabled) return;
      const found = tabs.byId(tab);
      const details = found === undefined ? null : tabs.details(found.contents, extension);
      if (details === null) return;
      const name =
        extension.manifest.manifest_version === 2 ? "browserAction.onClicked" : "action.onClicked";
      router.emit(name, () => [details], extension.id, true);
    },
    popupOf: (extension, tab) => shown(extension, tab).popup,
    tabLeft: (tab) => {
      let any = false;
      for (const of of byTab.values()) any = of.delete(tab) || any;
      if (any) options.changed();
    },
    forget: (extension) => {
      everyTab.delete(extension);
      byTab.delete(extension);
      defaultIcons.delete(extension);
    },
  };
};
