// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserWindowId,
  MAX_TAB_GROUP_TITLE,
  type TabGroupColor,
  type TabGroupId,
} from "@j3-bots/desktop-bridge";
import * as Schema from "effect/Schema";
import type { ExtensionHost, HostGroup, HostTab } from "./loaded.ts";
import { globMatches as titleMatches } from "@j3-bots/browser/extensions";
import { type Caller, refuse, type Router } from "./router.ts";
import type { TabsApi } from "./tabs.ts";

// `chrome.tabGroups`, and `tabs.group` and `tabs.ungroup`, over the strip's
// own groups (decision 0178): a group's id is the number the extensions know
// it by (`TabsApi.groupNumber`), its window the strip's, its title the
// strip's name for it. A group's color is one of the bots' colors, which the
// extensions see as the nearest of Chrome's nine, and which each of Chrome's
// sets as one of its own. Checks and messages are Chromium's (**Read** in
// Chromium 87d3d72, `tab_groups_api.cc` and `tabs_api.cc`).

const WINDOW_ID_CURRENT = -2;

/** Chrome's colors of a group (`tabGroups.Color`). */
const ChromeColor = Schema.Literals([
  "grey",
  "blue",
  "red",
  "yellow",
  "green",
  "pink",
  "purple",
  "cyan",
  "orange",
]);
type ChromeColor = typeof ChromeColor.Type;

/** The bots' color each of Chrome's is set as. */
const FROM_CHROME: Readonly<Record<ChromeColor, TabGroupColor>> = {
  grey: "slate",
  blue: "cobalt",
  red: "tomato",
  yellow: "honey",
  green: "mint",
  pink: "rose",
  purple: "iris",
  cyan: "teal",
  orange: "tangerine",
};
/** The nearest of Chrome's colors to each of the bots'. */
const TO_CHROME: Readonly<Record<TabGroupColor, ChromeColor>> = {
  tomato: "red",
  tangerine: "orange",
  honey: "yellow",
  lime: "green",
  mint: "green",
  teal: "cyan",
  sky: "blue",
  cobalt: "blue",
  iris: "purple",
  orchid: "purple",
  rose: "pink",
  slate: "grey",
};

const opt = Schema.optional;
const TabIds = Schema.Union([Schema.Int, Schema.NonEmptyArray(Schema.Int)]);

/** A group as the extensions are told it: `tabGroups.TabGroup`. */
interface GroupDetails {
  readonly id: number;
  readonly windowId: number;
  readonly title: string;
  readonly color: ChromeColor;
  readonly collapsed: boolean;
  readonly shared: boolean;
}

export interface TabGroupsApi {
  /** Tells the groups made, changed and moved since the extensions last heard, before the tabs'. */
  readonly before: () => void;
  /** Tells the groups gone since, after the tabs left them. */
  readonly after: () => void;
}

export const makeTabGroupsApi = (options: {
  readonly router: Router;
  readonly host: ExtensionHost;
  readonly tabs: TabsApi;
}): TabGroupsApi => {
  const { router, host, tabs } = options;

  const detailsOf = ({ group, window }: HostGroup): GroupDetails => ({
    id: tabs.groupNumber(group.id),
    windowId: window,
    title: group.title,
    color: TO_CHROME[group.color],
    collapsed: group.collapsed,
    shared: false,
  });
  const groupNamed = (id: number): HostGroup => {
    const group = tabs.groupOf(id);
    const found =
      group === undefined ? undefined : host.groups().find((each) => each.group.id === group);
    if (found === undefined) refuse(`No group with id: ${id}.`);
    return found;
  };
  const windowNamed = (caller: Caller, id: number): BrowserWindowId => {
    const window =
      id === WINDOW_ID_CURRENT
        ? tabs.windowOf(caller)
        : (host.windows().find((each) => each.id === id)?.id ?? null);
    if (window === null) refuse(`No window with id: ${id}.`);
    return window;
  };
  const tabNamed = (id: number): HostTab => {
    const tab = tabs.byId(id);
    if (tab === undefined) refuse(`No tab with id: ${id}.`);
    return tab;
  };
  /** The tabs of `window`, in its strip's order. */
  const orderOf = (window: BrowserWindowId) => host.tabs().filter((tab) => tab.window === window);

  router.handle("tabs.group", {
    args: Schema.Tuple([
      Schema.Struct({
        tabIds: TabIds,
        groupId: opt(Schema.Int),
        createProperties: opt(Schema.Struct({ windowId: opt(Schema.Int) })),
      }),
    ]),
    run: (caller, [asked]) => {
      if (asked.groupId !== undefined && asked.createProperties !== undefined)
        refuse("Cannot specify 'createProperties' along with a 'groupId'.");
      const into = asked.groupId === undefined ? null : groupNamed(asked.groupId);
      const window =
        into?.window ?? windowNamed(caller, asked.createProperties?.windowId ?? WINDOW_ID_CURRENT);
      const ids = typeof asked.tabIds === "number" ? [asked.tabIds] : asked.tabIds;
      const named = [...new Set(ids)].map(tabNamed);
      const grouped = host.groupTabs(
        named.map((tab) => tab.ref),
        into?.group.id ?? null,
        window,
      );
      if (grouped === null) refuse("Tabs cannot be edited right now (user may be dragging a tab).");
      tabs.changed();
      return tabs.groupNumber(grouped);
    },
  });
  router.handle("tabs.ungroup", {
    args: Schema.Tuple([TabIds]),
    run: (_caller, [ids]) => {
      for (const tab of (typeof ids === "number" ? [ids] : ids).map(tabNamed))
        if (tab.group !== null) host.command({ _tag: "ungroupTab", tab: tab.ref }, tab.window);
      tabs.changed();
    },
  });

  const permission = "tabGroups";
  router.handle("tabGroups.get", {
    permission,
    args: Schema.Tuple([Schema.Int]),
    run: (_caller, [id]) => detailsOf(groupNamed(id)),
  });
  router.handle("tabGroups.query", {
    permission,
    args: Schema.Tuple([
      opt(
        Schema.Struct({
          collapsed: opt(Schema.Boolean),
          color: opt(ChromeColor),
          shared: opt(Schema.Boolean),
          title: opt(Schema.String),
          windowId: opt(Schema.Int),
        }),
      ),
    ]),
    run: (caller, [info = {}]) => {
      const window = info.windowId === undefined ? null : windowNamed(caller, info.windowId);
      return host
        .groups()
        .map(detailsOf)
        .filter(
          (group) =>
            (info.collapsed === undefined || group.collapsed === info.collapsed) &&
            (info.color === undefined || group.color === info.color) &&
            (info.shared === undefined || group.shared === info.shared) &&
            (info.title === undefined || titleMatches(info.title, group.title)) &&
            (window === null || group.windowId === window),
        );
    },
  });
  router.handle("tabGroups.update", {
    permission,
    args: Schema.Tuple([
      Schema.Int,
      Schema.Struct({
        collapsed: opt(Schema.Boolean),
        color: opt(ChromeColor),
        title: opt(Schema.String),
      }),
    ]),
    run: (_caller, [id, asked]) => {
      const { group, window } = groupNamed(id);
      host.command(
        {
          _tag: "editGroup",
          group: group.id,
          ...(asked.title === undefined
            ? {}
            : { title: asked.title.slice(0, MAX_TAB_GROUP_TITLE) }),
          ...(asked.color === undefined ? {} : { color: FROM_CHROME[asked.color] }),
          ...(asked.collapsed === undefined ? {} : { collapsed: asked.collapsed }),
        },
        window,
      );
      tabs.changed();
      const now = host.groups().find((each) => each.group.id === group.id);
      return now === undefined ? undefined : detailsOf(now);
    },
  });
  router.handle("tabGroups.move", {
    permission,
    args: Schema.Tuple([
      Schema.Int,
      Schema.Struct({
        index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(-1)),
        windowId: opt(Schema.Int),
      }),
    ]),
    run: (caller, [id, asked]) => {
      const { group, window: from } = groupNamed(id);
      const to = asked.windowId === undefined ? from : windowNamed(caller, asked.windowId);
      const order = orderOf(to);
      const own = order.filter((tab) => tab.group === group.id).length;
      const start = order.findIndex((tab) => tab.group === group.id);
      // Where it lands, counted with its own tabs still where they are, as Chromium checks it.
      const target =
        to !== from
          ? asked.index === -1 || asked.index > order.length
            ? order.length
            : asked.index
          : asked.index > start
            ? asked.index + own
            : asked.index;
      if (target >= 0 && target < order.length) {
        const there = order[target];
        if (there?.pinned === true)
          refuse("Cannot move the group to an index that is in the middle of pinned tabs.");
        const before = target > 0 ? order[target - 1] : undefined;
        if (there?.group !== null && there?.group !== undefined && before?.group === there.group)
          refuse("Cannot move the group to an index that is in the middle of another group.");
      }
      const index =
        to === from
          ? asked.index < 0 || asked.index >= order.length - own
            ? order.length - own
            : asked.index
          : asked.index < 0 || asked.index > order.length
            ? order.length
            : asked.index;
      const moved = to !== from || index !== start;
      if (moved) host.moveGroup(group.id, to, index);
      tabs.changed();
      // Within its window it is told as moved; to another, as gone from one and made in the other.
      if (moved && to === from) {
        const now = host.groups().find((each) => each.group.id === group.id);
        if (now !== undefined) {
          const details = detailsOf(now);
          router.emit("tabGroups.onMoved", () => [details]);
        }
      }
      const now = host.groups().find((each) => each.group.id === group.id);
      return now === undefined ? undefined : detailsOf(now);
    },
  });

  /** The groups as the extensions last heard them. */
  let told = new Map<TabGroupId, GroupDetails>();
  const same = (a: GroupDetails, b: GroupDetails) =>
    a.title === b.title && a.color === b.color && a.collapsed === b.collapsed;
  const emit = (name: string, group: GroupDetails) => router.emit(name, () => [group]);

  return {
    before: () => {
      const now = new Map(host.groups().map((each) => [each.group.id, detailsOf(each)]));
      for (const [id, group] of now) {
        const before = told.get(id);
        if (before !== undefined && before.windowId !== group.windowId) {
          emit("tabGroups.onRemoved", before);
          emit("tabGroups.onCreated", group);
        } else if (before === undefined) emit("tabGroups.onCreated", group);
        else if (!same(before, group)) emit("tabGroups.onUpdated", group);
        told.set(id, group);
      }
    },
    after: () => {
      const now = new Set(host.groups().map((each) => each.group.id));
      for (const [id, group] of told) if (!now.has(id)) emit("tabGroups.onRemoved", group);
      told = new Map([...told].filter(([id]) => now.has(id)));
    },
  };
};
