// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserExtensionId } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import type { ContextMenuParams, WebContents } from "electron";
import type { DrawnMenuEntry, DrawnMenuLeaf } from "../drawnMenu.ts";
import type { Loaded } from "./loaded.ts";
import { anyMatches } from "@j3-bots/browser/extensions";
import { refuse, type Router } from "./router.ts";
import type { TabsApi } from "./tabs.ts";

// `chrome.contextMenus`, the rows extensions add to a page's menu (decision
// 0178), as Chrome documents them
// (https://developer.chrome.com/docs/extensions/reference/api/contextMenus):
// shown where their contexts and address patterns say, an extension's
// several in a submenu of its name, an item's children in a submenu of it,
// a checkbox's and a radio group's checked state kept here, and the
// extension told of the person's pick.

const Context = Schema.Literals([
  "all",
  "page",
  "frame",
  "selection",
  "link",
  "editable",
  "image",
  "video",
  "audio",
  "launcher",
  "browser_action",
  "page_action",
  "action",
]);
type Context = typeof Context.Type;
const ItemType = Schema.Literals(["normal", "checkbox", "radio", "separator"]);
const MenuId = Schema.Union([Schema.String, Schema.Int]);
type MenuId = typeof MenuId.Type;

const Properties = {
  type: Schema.optional(ItemType),
  title: Schema.optional(Schema.String),
  checked: Schema.optional(Schema.Boolean),
  contexts: Schema.optional(Schema.Union([Context, Schema.Array(Context)])),
  visible: Schema.optional(Schema.Boolean),
  enabled: Schema.optional(Schema.Boolean),
  parentId: Schema.optional(MenuId),
  documentUrlPatterns: Schema.optional(Schema.Array(Schema.String)),
  targetUrlPatterns: Schema.optional(Schema.Array(Schema.String)),
  /** The page's own `onclick`, which it keeps: here only whether it has one. */
  onclick: Schema.optional(Schema.Unknown),
};
const CreateProperties = Schema.Struct({ id: Schema.optional(MenuId), ...Properties });
const UpdateProperties = Schema.Struct(Properties);

/** An item as the extension made it, with its checked state as it is now. */
interface Item {
  readonly id: MenuId;
  type: "normal" | "checkbox" | "radio" | "separator";
  title: string;
  checked: boolean;
  contexts: ReadonlyArray<Context>;
  visible: boolean;
  enabled: boolean;
  parentId: MenuId | undefined;
  documentUrlPatterns: ReadonlyArray<string> | undefined;
  targetUrlPatterns: ReadonlyArray<string> | undefined;
}

/**
 * Whether the menu was opened in a frame within the page. (Electron gives the
 * page's own address as `frameURL` too.)
 */
const inSubframe = (params: ContextMenuParams) =>
  params.frame !== null && params.frame.parent !== null;

/** The contexts a page's menu is opened in, as its parameters say. */
const contextsOf = (params: ContextMenuParams): ReadonlySet<Context> => {
  const contexts = new Set<Context>(["all"]);
  if (params.mediaType === "image" || params.mediaType === "video" || params.mediaType === "audio")
    contexts.add(params.mediaType);
  if (params.linkURL !== "") contexts.add("link");
  if (params.selectionText !== "") contexts.add("selection");
  if (params.isEditable) contexts.add("editable");
  if (inSubframe(params)) contexts.add("frame");
  // Chrome's `page` is what none of the others is.
  if (contexts.size === 1) contexts.add("page");
  return contexts;
};

/** Chrome's longest selection put in a title for `%s`, cut with an ellipsis. */
const MAX_SELECTION = 32;
/** The most rows the window draws in a submenu. */
const MAX_SUBMENU_ROWS = 32;

export interface ContextMenusApi {
  /** What the extensions add to the menu of `contents`'s page, for `params`. */
  readonly rows: (
    contents: WebContents,
    params: ContextMenuParams,
  ) => ReadonlyArray<DrawnMenuEntry>;
  readonly forget: (extension: BrowserExtensionId) => void;
}

export const makeContextMenusApi = (options: {
  readonly router: Router;
  readonly tabs: TabsApi;
  readonly loaded: () => ReadonlyArray<Loaded>;
  /** The person picked one of `extension`'s rows on the tab `tab`: its `activeTab` grant. */
  readonly invoked: (extension: Loaded, tab: number) => void;
}): ContextMenusApi => {
  const { router, tabs } = options;
  /** Each extension's items, in the order made. */
  const menus = new Map<BrowserExtensionId, Map<MenuId, Item>>();

  const itemsOf = (extension: BrowserExtensionId) => {
    const items = menus.get(extension) ?? new Map<MenuId, Item>();
    menus.set(extension, items);
    return items;
  };
  /** The items under `id`, theirs too. */
  const under = (items: ReadonlyMap<MenuId, Item>, id: MenuId): ReadonlyArray<MenuId> => {
    const children = [...items.values()]
      .filter((each) => each.parentId === id)
      .map((each) => each.id);
    return [...children, ...children.flatMap((child) => under(items, child))];
  };
  /** The radio items in `item`'s group: those around it, of its parent, with no other kind between. */
  const radioGroup = (items: ReadonlyMap<MenuId, Item>, item: Item) => {
    const siblings = [...items.values()].filter((each) => each.parentId === item.parentId);
    const at = siblings.indexOf(item);
    let start = at;
    while (start > 0 && siblings[start - 1]?.type === "radio") start -= 1;
    let end = at;
    while (end < siblings.length - 1 && siblings[end + 1]?.type === "radio") end += 1;
    return siblings.slice(start, end + 1);
  };
  const apply = (items: Map<MenuId, Item>, item: Item, asked: typeof UpdateProperties.Type) => {
    if (asked.parentId !== undefined) {
      if (!items.has(asked.parentId)) refuse(`Cannot find menu item with id ${asked.parentId}`);
      if (asked.parentId === item.id || under(items, item.id).includes(asked.parentId))
        refuse("Cannot set a menu item's parent to itself or one of its children.");
      item.parentId = asked.parentId;
    }
    if (asked.type !== undefined) item.type = asked.type;
    if (asked.title !== undefined) item.title = asked.title;
    if (asked.contexts !== undefined)
      item.contexts = typeof asked.contexts === "string" ? [asked.contexts] : asked.contexts;
    if (asked.visible !== undefined) item.visible = asked.visible;
    if (asked.enabled !== undefined) item.enabled = asked.enabled;
    if (asked.documentUrlPatterns !== undefined)
      item.documentUrlPatterns = asked.documentUrlPatterns;
    if (asked.targetUrlPatterns !== undefined) item.targetUrlPatterns = asked.targetUrlPatterns;
    if (item.type !== "separator" && item.title === "")
      refuse("Title is required for menu items that are not separators.");
    if (asked.checked !== undefined) {
      if (item.type === "radio" && asked.checked)
        for (const each of radioGroup(items, item)) each.checked = false;
      item.checked = asked.checked && (item.type === "checkbox" || item.type === "radio");
    }
  };

  router.handle("contextMenus.create", {
    args: Schema.Tuple([CreateProperties]),
    permission: "contextMenus",
    run: (caller, [asked]) => {
      const items = itemsOf(caller.extension.id);
      // The extension's world numbers an item made with no id, as it makes it.
      const id = asked.id;
      if (id === undefined)
        refuse(
          "Extensions using event pages or service workers must pass an id parameter to chrome.contextMenus.create",
        );
      if (items.has(id)) refuse(`Cannot create item with duplicate id ${id}`);
      const item: Item = {
        id,
        type: "normal",
        title: "",
        checked: false,
        contexts: ["page"],
        visible: true,
        enabled: true,
        parentId: undefined,
        documentUrlPatterns: undefined,
        targetUrlPatterns: undefined,
      };
      apply(items, item, asked);
      items.set(id, item);
      // A radio item made alone in its group is checked, as Chrome has the first.
      if (item.type === "radio" && radioGroup(items, item).every((each) => !each.checked))
        item.checked = true;
      return id;
    },
  });
  router.handle("contextMenus.update", {
    args: Schema.Tuple([MenuId, UpdateProperties]),
    permission: "contextMenus",
    run: (caller, [id, asked]) => {
      const items = itemsOf(caller.extension.id);
      const item = items.get(id);
      if (item === undefined) refuse(`Cannot find menu item with id ${id}`);
      apply(items, item, asked);
    },
  });
  router.handle("contextMenus.remove", {
    args: Schema.Tuple([MenuId]),
    permission: "contextMenus",
    run: (caller, [id]) => {
      const items = itemsOf(caller.extension.id);
      if (!items.has(id)) refuse(`Cannot find menu item with id ${id}`);
      for (const each of [id, ...under(items, id)]) items.delete(each);
    },
  });
  router.handle("contextMenus.removeAll", {
    args: Schema.Tuple([]),
    permission: "contextMenus",
    run: (caller) => {
      menus.delete(caller.extension.id);
    },
  });

  /** Tells `extension` the person picked `item` in the menu of `contents`'s page. */
  const clicked = (
    extension: Loaded,
    items: ReadonlyMap<MenuId, Item>,
    item: Item,
    contents: WebContents,
    params: ContextMenuParams,
  ) => {
    const wasChecked = item.checked;
    if (item.type === "checkbox") item.checked = !item.checked;
    if (item.type === "radio") {
      for (const each of radioGroup(items, item)) each.checked = false;
      item.checked = true;
    }
    const found = tabs.byId(contents.id);
    if (found !== undefined) options.invoked(extension, contents.id);
    const tab = found === undefined ? null : tabs.details(found.contents, extension);
    const info = {
      menuItemId: item.id,
      ...(item.parentId === undefined ? {} : { parentMenuItemId: item.parentId }),
      editable: params.isEditable,
      pageUrl: params.pageURL,
      // As `webNavigation` numbers frames: the page's own is 0.
      frameId:
        params.frame === null || params.frame.parent === null ? 0 : params.frame.frameTreeNodeId,
      ...(inSubframe(params) ? { frameUrl: params.frameURL } : {}),
      ...(params.linkURL === "" ? {} : { linkUrl: params.linkURL }),
      ...(params.srcURL === "" ? {} : { srcUrl: params.srcURL }),
      ...(params.selectionText === "" ? {} : { selectionText: params.selectionText }),
      ...(params.mediaType === "image" ||
      params.mediaType === "video" ||
      params.mediaType === "audio"
        ? { mediaType: params.mediaType }
        : {}),
      ...(item.type === "checkbox" || item.type === "radio"
        ? { checked: item.checked, wasChecked }
        : {}),
    };
    router.emit(
      "contextMenus.onClicked",
      () => (tab === null ? [info] : [info, tab]),
      extension.id,
      true,
    );
  };

  const titleOf = (item: Item, params: ContextMenuParams) => {
    const selection =
      params.selectionText.length > MAX_SELECTION
        ? `${params.selectionText.slice(0, MAX_SELECTION)}…`
        : params.selectionText;
    return item.title.replaceAll("%s", selection);
  };

  return {
    rows: (contents, params) => {
      if (tabs.byId(contents.id) === undefined) return [];
      const contexts = contextsOf(params);
      const target = params.srcURL !== "" ? params.srcURL : params.linkURL;
      const document = inSubframe(params) ? params.frameURL : params.pageURL;
      const shows = (item: Item) =>
        item.visible &&
        item.contexts.some((context) => contexts.has(context)) &&
        (item.documentUrlPatterns === undefined ||
          anyMatches(item.documentUrlPatterns, document)) &&
        (target === "" ||
          item.targetUrlPatterns === undefined ||
          anyMatches(item.targetUrlPatterns, target));
      const rows: Array<DrawnMenuEntry> = [];
      for (const extension of options.loaded()) {
        const items = menus.get(extension.id);
        if (items === undefined) continue;
        const shownUnder = (parent: MenuId | undefined) =>
          [...items.values()].filter((item) => item.parentId === parent && shows(item));
        const leaf = (item: Item): DrawnMenuLeaf =>
          item.type === "separator"
            ? { _tag: "separator" }
            : {
                _tag: "item",
                label: titleOf(item, params),
                enabled: item.enabled,
                ...(item.type === "checkbox" || item.type === "radio"
                  ? { checked: item.checked }
                  : {}),
                run: () => clicked(extension, items, item, contents, params),
              };
        // A submenu within a submenu, which the drawn menu has no room beside for: its title over its rows.
        const leavesOf = (item: Item): ReadonlyArray<DrawnMenuLeaf> => {
          const children = shownUnder(item.id);
          return children.length === 0
            ? [leaf(item)]
            : [{ _tag: "note", label: titleOf(item, params) }, ...children.flatMap(leavesOf)];
        };
        const submenu = (label: string, of: ReadonlyArray<Item>): ReadonlyArray<DrawnMenuEntry> => {
          const inside = of.flatMap(leavesOf).slice(0, MAX_SUBMENU_ROWS);
          return inside.length === 0 ? [] : [{ _tag: "submenu", label, rows: inside }];
        };
        const top = shownUnder(undefined);
        // An extension's several items go in a submenu of its name, as Chrome puts them.
        if (top.filter((item) => item.type !== "separator").length > 1)
          rows.push(...submenu(extension.name, top));
        else
          for (const item of top) {
            const children = shownUnder(item.id);
            if (children.length === 0) rows.push(leaf(item));
            else rows.push(...submenu(titleOf(item, params), children));
          }
      }
      return rows.length === 0 ? [] : [{ _tag: "separator" }, ...rows];
    },
    forget: (extension) => menus.delete(extension),
  };
};
