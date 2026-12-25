// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, BrowserTabRef } from "@j3-bots/contracts";
import {
  type BrowserAddressBar,
  type BrowserContextMenu,
  type BrowserFound,
  type BrowserVisit,
  type BrowserVisitor,
  type BrowserStill,
  type BrowserSuggestion,
  type BrowserTask,
  type BrowserTasks,
  BrowserWindowId,
  type BrowserWindowKind,
  type DesktopBrowserCommand,
  type DesktopBrowserState,
  type DesktopBrowserTab,
  SearchEngineId,
  searchUrl,
} from "@j3-bots/desktop-bridge";
import type { DesktopBrowserBridge } from "../live/desktop";
import type { DesktopExtensionsBridge } from "../live/desktopExtensions";
import type { DesktopExtensions } from "@j3-bots/desktop-bridge/extensions";

// The desktop app's own browser, played in memory for the gallery: tabs,
// downloads and finding answer as the app would, and the page in front is a
// drawing of an invented site, since a page itself is the app's view and
// never part of the window's page.

export const sampleTabRef = (name: string) => BrowserTabRef.make(`tab_desktop_${name}`);

/** The gallery's search engines: two that come with a browser, and one the person added. */
const SAMPLE_ADDRESS_BAR: BrowserAddressBar = {
  engines: [
    {
      id: SearchEngineId.make("google"),
      name: "Google",
      keyword: "google.com",
      url: "https://www.google.com/search?q=%s",
      custom: false,
    },
    {
      id: SearchEngineId.make("bing"),
      name: "Bing",
      keyword: "bing.com",
      url: "https://www.bing.com/search?q=%s",
      custom: false,
    },
    {
      id: SearchEngineId.make("custom-1"),
      name: "Receitas da Vó",
      keyword: "vo",
      url: "https://receitas.example/busca?q=%s",
      custom: true,
    },
  ],
  engine: SearchEngineId.make("google"),
  suggest: true,
  fullUrls: false,
};

/** The gallery's browser has one window, whose page the gallery draws. */
const SAMPLE_WINDOW = BrowserWindowId.make(1);

/**
 * The gallery's browser with `tabs`, in order, in its one window, of `kind`,
 * and `front` in front of it; `rest` sets the rest of the state.
 */
export const sampleBrowserState = (
  tabs: ReadonlyArray<DesktopBrowserTab>,
  front: BrowserTabRef | null,
  rest: Partial<Omit<DesktopBrowserState, "tabs" | "windows" | "here">> = {},
  kind: BrowserWindowKind = "shared",
): DesktopBrowserState => ({
  tabs,
  windows: [
    {
      id: SAMPLE_WINDOW,
      kind,
      name: "",
      tabs: tabs.map((tab) => tab.ref),
      groups: [],
      front,
      selected: front === null ? [] : [front],
      open: true,
      focused: false,
      fills: false,
      fullScreen: "no",
      app: null,
      popup: false,
      sidePanel: null,
      panels: [],
    },
  ],
  here: SAMPLE_WINDOW,
  closed: [],
  homeButton: false,
  caret: { on: false, ask: true },
  downloads: [],
  downloadsUnseen: false,
  downloadList: 0,
  downloadSettings: { folder: "/home/you/Downloads", ask: false },
  history: 0,
  sites: [],
  addressBar: SAMPLE_ADDRESS_BAR,
  devTools: { width: 480, height: 320 },
  apps: [],
  ...rest,
});

/** The tab in front of the gallery's one window. */
const frontIn = (state: DesktopBrowserState) => state.windows[0]?.front ?? null;

/** `state` with `tabs` in its window, `front` in front: the window's own tabs follow. */
const withTabs = (
  state: DesktopBrowserState,
  tabs: ReadonlyArray<DesktopBrowserTab>,
  front: BrowserTabRef | null = frontIn(state),
): DesktopBrowserState => ({
  ...state,
  tabs,
  windows: state.windows.map((window) => ({
    ...window,
    tabs: tabs.map((tab) => tab.ref),
    front,
  })),
});

/** The invented bakery's icon, as the browser draws a site's: 32 pixels a side. */
const BAKERY_ICON =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAiUlEQVR42u2XSw3AMAxDS2RIxqwIB2IsBmBjkMVNLbtSI+VYvXdI82lttejn8UYpgVJlRuFliSq4JDIbDkmw4GkJqQAbHkpkHz/3FeawRBWMikACKDwjQYdDEiz4n8QW8BeQFyHzG0ICjEYE9QKLVkwfSHIB+TjeG5HNUmqxllscJjanmcVxyowPbsZFQ7M8nacAAAAASUVORK5CYII=";

export const sampleDesktopTab = (
  name: string,
  change: Partial<DesktopBrowserTab> = {},
): DesktopBrowserTab => ({
  ref: sampleTabRef(name),
  url: "https://bakery.example/orders",
  title: "Orders · Corner Bakery",
  loading: false,
  waiting: false,
  canGoBack: true,
  canGoForward: false,
  zoom: 100,
  private: false,
  held: false,
  pending: null,
  failed: null,
  unsafe: false,
  crashed: false,
  asleep: false,
  internal: null,
  pinned: false,
  group: null,
  audible: false,
  muted: false,
  media: null,
  reader: "unavailable",
  devTools: null,
  // Only the bakery has an icon: every other site shows its letter.
  icon: (change.url ?? "https://bakery.example/").startsWith("https://bakery.example/")
    ? BAKERY_ICON
    : null,
  asking: null,
  using: [],
  site: null,
  botOn: false,
  loginOffer: null,
  signIn: null,
  dialog: null,
  formOffer: null,
  cardOffer: null,
  passkey: null,
  extensionTab: null,
  webApp: null,
  otherBrowser: null,
  blockedPopups: [],
  ...change,
});

/** An invented site, drawn: what the page in front shows in the gallery. */
const PAGE_DRAWING = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="640" viewBox="0 0 960 640">
  <rect width="960" height="640" fill="#fbf7f1"/>
  <rect width="960" height="64" fill="#7a3b1d"/>
  <text x="32" y="40" font-family="Georgia, serif" font-size="22" fill="#fff">Corner Bakery</text>
  <text x="620" y="40" font-family="sans-serif" font-size="14" fill="#f3dcc8">Menu   Orders   Contact</text>
  <text x="32" y="124" font-family="Georgia, serif" font-size="30" fill="#3b2314">Orders for Saturday</text>
  <text x="32" y="154" font-family="sans-serif" font-size="15" fill="#6d5443">Pick up from 7 am</text>
  ${[0, 1, 2]
    .map(
      (
        i,
      ) => `<rect x="${32 + i * 300}" y="190" width="276" height="220" rx="12" fill="#fff" stroke="#ead9c8"/>
  <rect x="${48 + i * 300}" y="206" width="244" height="120" rx="8" fill="#f1e2d0"/>
  <text x="${48 + i * 300}" y="356" font-family="sans-serif" font-size="16" fill="#3b2314">${["Cheese bread", "Cream doughnut", "Corn cake"][i]}</text>
  <text x="${48 + i * 300}" y="382" font-family="sans-serif" font-size="14" fill="#6d5443">${["$2.50", "$6.00", "$28.00"][i]}</text>`,
    )
    .join("")}
  <rect x="32" y="440" width="896" height="72" rx="12" fill="#fff" stroke="#ead9c8"/>
  <text x="56" y="482" font-family="sans-serif" font-size="16" fill="#3b2314">Cheese bread</text>
  <rect x="300" y="458" width="80" height="36" rx="6" fill="#fbf7f1" stroke="#d8c3ae"/>
  <text x="326" y="482" font-family="sans-serif" font-size="16" fill="#3b2314">40</text>
  <rect x="720" y="456" width="184" height="40" rx="20" fill="#7a3b1d"/>
  <text x="752" y="482" font-family="sans-serif" font-size="15" fill="#fff">Add to order</text>
</svg>`,
)}`;

const PERSON: BrowserVisitor = { _tag: "person" };
/** A bot of the gallery's, as a visit names it. */
const A_BOT: BrowserVisitor = { _tag: "bot", bot: { id: BotId.make("bot-sample"), name: "Rosa" } };

const SITES: ReadonlyArray<BrowserSuggestion> = [
  {
    _tag: "visited",
    url: "https://bakery.example/",
    title: "Corner Bakery",
    icon: BAKERY_ICON,
    by: PERSON,
    at: 0,
  },
  {
    _tag: "visited",
    url: "https://news.example/",
    title: "Neighborhood News",
    icon: null,
    by: PERSON,
    at: 0,
  },
  { _tag: "visited", url: "https://mail.example/", title: "Mail", icon: null, by: PERSON, at: 0 },
  {
    _tag: "visited",
    url: "https://tickets.example/",
    title: "City Tickets",
    icon: null,
    by: A_BOT,
    at: 0,
  },
];

/** The history the gallery's browser lists: a few visits over the last days. */
const VISITS = (now: number): ReadonlyArray<BrowserVisit> => [
  {
    url: "https://bakery.example/orders",
    title: "Orders · Corner Bakery",
    at: now - 4 * 60_000,
    by: PERSON,
  },
  { url: "https://tickets.example/", title: "City Tickets", at: now - 50 * 60_000, by: A_BOT },
  {
    url: "https://news.example/today",
    title: "Neighborhood News",
    at: now - 3 * 3_600_000,
    by: PERSON,
  },
  { url: "https://mail.example/", title: "Mail", at: now - 26 * 3_600_000, by: PERSON },
  {
    url: "https://library.example/renew",
    title: "City Library · Renewals",
    at: now - 50 * 3_600_000,
    by: PERSON,
  },
];

/**
 * The browser `first` is, answering what the page asks of it. `menu`: a
 * menu the app has open over a tab as the page starts.
 */
export function sampleDesktopBrowser(
  first: DesktopBrowserState,
  menu?: BrowserContextMenu,
): DesktopBrowserBridge {
  let state = first;
  let visits = VISITS(Date.now());
  const forget = (gone: (visit: BrowserVisit) => boolean) => {
    visits = visits.filter((visit) => !gone(visit));
    set({ ...state, history: state.history + 1 });
  };
  const siteOfUrl = (url: string) => URL.parse(url)?.host ?? url;
  const changed = new Set<(state: DesktopBrowserState) => void>();
  const found = new Set<(found: BrowserFound) => void>();
  const stills = new Set<(still: BrowserStill) => void>();
  // The page in front, drawn.
  const draw = (listener: (still: BrowserStill) => void) => {
    const front = frontIn(state);
    if (front !== null) listener({ tab: front, image: PAGE_DRAWING });
  };
  const set = (next: DesktopBrowserState) => {
    state = next;
    for (const listener of changed) listener(state);
    for (const listener of stills) draw(listener);
  };
  const onTab = (ref: BrowserTabRef, change: (tab: DesktopBrowserTab) => DesktopBrowserTab) =>
    set({ ...state, tabs: state.tabs.map((tab) => (tab.ref === ref ? change(tab) : tab)) });
  let opened = 0;
  const command = (asked: DesktopBrowserCommand) => {
    switch (asked._tag) {
      case "open": {
        opened += 1;
        const tab = sampleDesktopTab(`opened_${opened}`, {
          ...(asked.tab === undefined ? {} : { ref: asked.tab }),
          url: "",
          title: "",
          canGoBack: false,
          private: state.windows[0]?.kind === "private",
        });
        set(withTabs(state, [...state.tabs, tab], tab.ref));
        return;
      }
      case "close": {
        const tabs = state.tabs.filter((tab) => tab.ref !== asked.tab);
        const gone = state.tabs.find((tab) => tab.ref === asked.tab);
        const front = frontIn(state) === asked.tab ? (tabs.at(-1)?.ref ?? null) : frontIn(state);
        set({
          ...withTabs(state, tabs, front),
          closed:
            gone === undefined || gone.private
              ? state.closed
              : [
                  {
                    _tag: "tab",
                    id: `closed_${gone.ref}`,
                    tab: {
                      url: gone.url,
                      title: gone.title,
                      icon: gone.icon,
                      internal: gone.internal,
                    },
                  },
                  ...state.closed,
                ],
        });
        return;
      }
      case "show":
        set(withTabs(state, state.tabs, asked.tab));
        return;
      case "zoom":
        onTab(asked.tab, (tab) => ({
          ...tab,
          zoom:
            asked.to === "reset"
              ? 100
              : Math.min(500, Math.max(25, tab.zoom + (asked.to === "in" ? 10 : -10))),
        }));
        return;
      case "find":
        for (const listener of found) listener({ tab: asked.tab, active: 1, matches: 3 });
        return;
      case "pin":
        onTab(asked.tab, (tab) => ({ ...tab, pinned: asked.pinned }));
        return;
      case "mute":
        onTab(asked.tab, (tab) => ({ ...tab, muted: asked.muted }));
        return;
      case "move": {
        const moved = state.tabs.find((tab) => tab.ref === asked.tab);
        if (moved === undefined) return;
        const others = state.tabs.filter((tab) => tab.ref !== asked.tab);
        others.splice(Math.min(asked.index, others.length), 0, moved);
        set(withTabs(state, others));
        return;
      }
      case "go":
        onTab(asked.tab, (tab) => ({
          ...tab,
          url: "https://bakery.example/",
          title: "Corner Bakery",
          internal: null,
        }));
        return;
      case "openPage": {
        const front = frontIn(state);
        if (front !== null) {
          onTab(front, (tab) => ({ ...tab, url: "", title: "", internal: asked.page }));
        }
        return;
      }
      case "forgetVisit":
        return forget((visit) => visit.url === asked.url);
      case "forgetSite":
        return forget((visit) => siteOfUrl(visit.url) === siteOfUrl(asked.url));
      case "clearData":
        if (asked.history) forget((visit) => asked.since === null || visit.at >= asked.since);
        return;
      case "clearDownloads":
        set({
          ...state,
          downloads: state.downloads.filter(
            (download) => download.state === "progressing" || download.state === "paused",
          ),
          downloadList: state.downloadList + 1,
        });
        return;
      case "removeDownload":
        set({
          ...state,
          downloads: state.downloads.filter((download) => download.id !== asked.id),
          downloadList: state.downloadList + 1,
        });
        return;
      case "askWhereToSave":
        set({ ...state, downloadSettings: { ...state.downloadSettings, ask: asked.ask } });
        return;
      default:
        return;
    }
  };
  return {
    link: () => {},
    state: () => Promise.resolve(state),
    onChange: (listener) => {
      changed.add(listener);
      listener(state);
      return () => changed.delete(listener);
    },
    command,
    place: () => {},
    // The gallery is a page of its own: its bubbles are drawn in it.
    bubbleViews: false,
    placeBubble: () => {},
    selection: () => Promise.resolve(""),
    onStill: (listener) => {
      stills.add(listener);
      draw(listener);
      return () => stills.delete(listener);
    },
    // The gallery's browser has one window: no tab is dragged over it from another.
    onTabDragOver: () => () => {},
    onScreenshot: () => () => {},
    onFound: (listener) => {
      found.add(listener);
      return () => found.delete(listener);
    },
    onContextMenu: (listener) => {
      if (menu !== undefined) listener(menu);
      return () => {};
    },
    onAutofill: () => () => {},
    onShortcut: () => () => {},
    onEditGroup: () => () => {},
    suggest: ({ text }) =>
      Promise.resolve(
        text === ""
          ? SITES
          : [
              {
                _tag: "search",
                text,
                engine: SAMPLE_ADDRESS_BAR.engine,
                url: searchUrl("https://www.google.com/search?q=%s", text),
              },
              ...SITES.filter(
                (site) => site._tag === "visited" && site.url.includes(text.toLowerCase()),
              ),
            ],
      ),
    history: ({ text, before }) => {
      const words = text
        .toLowerCase()
        .split(/\s+/)
        .filter((word) => word !== "");
      return Promise.resolve({
        visits: visits.filter(
          (visit) =>
            (before === undefined || visit.at < before) &&
            words.every((word) => `${visit.title} ${visit.url}`.toLowerCase().includes(word)),
        ),
        more: false,
      });
    },
    // The gallery keeps no more downloads than the bubble lists.
    downloads: ({ text }) => {
      const words = text
        .toLowerCase()
        .split(/\s+/)
        .filter((word) => word !== "");
      return Promise.resolve({
        downloads: state.downloads.filter((download) =>
          words.every((word) => `${download.name} ${download.url}`.toLowerCase().includes(word)),
        ),
      });
    },
    certificate: (tab) =>
      Promise.resolve({
        tab,
        name: "example.com",
        issuer: "Sample Trust",
        from: Date.UTC(2026, 9, 12),
        to: Date.UTC(2027, 0, 10),
      }),
    // A tab that can go back came from a new tab's blank page.
    tabHistory: (ref) => {
      const tab = state.tabs.find((each) => each.ref === ref);
      if (tab === undefined) return Promise.resolve(null);
      const here = { url: tab.url, title: tab.title, icon: tab.icon };
      const entries = tab.canGoBack ? [{ url: "", title: "", icon: null }, here] : [here];
      return Promise.resolve({ tab: ref, entries, active: entries.length - 1 });
    },
    // The gallery draws no page: who is on a tab shows only around it.
    presence: () => {},
    preview: () => Promise.resolve(PAGE_DRAWING),
    // Nor a page's menu, from which a bot is asked.
    lastBot: () => {},
    onAsk: () => () => {},
    onAsked: () => () => {},
    clipboard: () => Promise.resolve("address"),
    spelling: () => Promise.resolve({ chosen: null }),
    setSpelling: (spelling) => Promise.resolve(spelling),
    connections: () => Promise.resolve({ secureDns: { _tag: "automatic" } }),
    setConnections: (connections) => Promise.resolve(connections),
    // The gallery's processes, as the task manager would list them: the browser's own and its tabs'.
    tasks: () =>
      Promise.resolve<BrowserTasks>([
        { pid: 4100, kind: "browser", names: [], memory: 182_400, cpu: 1.2, endable: false },
        { pid: 4123, kind: "gpu", names: [], memory: 96_300, cpu: 0.4, endable: false },
        { pid: 4188, kind: "app", names: [], memory: 140_900, cpu: 0.8, endable: false },
        ...state.tabs.map((tab, index): BrowserTask => ({
          pid: 4200 + index,
          kind: "tab",
          names: [tab.title || tab.url],
          memory: 64_000 + index * 9_000,
          cpu: 0.1,
          endable: true,
        })),
      ]),
    home: () => Promise.resolve({ button: false, page: null }),
    setHome: (home) => Promise.resolve(home),
    startup: () => Promise.resolve({ _tag: "continue" }),
    setStartup: (startup) => Promise.resolve(startup),
  };
}

/** The browser's extensions in the gallery: none runs, so its buttons draw nothing of their own. */
export const sampleDesktopExtensions = (
  extensions: DesktopExtensions = {
    unavailable: null,
    extensions: [],
    blockedSites: [],
    review: null,
    adding: null,
  },
): DesktopExtensionsBridge => ({
  state: () => Promise.resolve(extensions),
  onChange: () => () => {},
  errors: () => Promise.resolve([]),
  buttons: () => Promise.resolve([]),
  sites: () => Promise.resolve(null),
  onButtons: () => () => {},
  press: () => {},
  onPressAsked: () => () => {},
  placePanel: () => {},
  onPanelStill: () => () => {},
});
