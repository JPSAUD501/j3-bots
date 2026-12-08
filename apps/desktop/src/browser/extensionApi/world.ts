// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalConsole:off cryptoRandomUUID:off -- runs in the extension's own world, outside any Effect program: its console is where Chrome reports a listener's error, and a port's id is the page's own.

// The `chrome.*` APIs Electron leaves out, as an extension's own pages and
// its service worker find them (decision 0178). The preload runs this in the
// page's main world, where the extension's scripts are, with the bridge to
// the main process as its one argument: nothing else of the preload's is
// there, and no global is added for it.
//
// Electron serializes the function to run it there, so it is whole in
// itself: it names nothing outside its own body but the platform's globals.
// The shapes of its `chrome.*` follow Chrome's documentation; what each call
// does is the main process's (`router.ts` and the API modules beside it),
// which decodes every argument again.

/** What the preload gives the main world: calls, events and native ports, all as plain values. */
export interface WorldBridge {
  /** A call to the main process, answered with an `Answer` (`wire.ts`); `gesture`: made in a user gesture. */
  readonly call: (name: string, args: ReadonlyArray<unknown>, gesture: boolean) => Promise<unknown>;
  /** The first listener of the event `name` here, or the last one gone. */
  readonly listen: (name: string, listening: boolean) => void;
  /** Hands each event for this context to `deliver`; `gesture`: the person's act raised it. */
  readonly onEvent: (
    deliver: (name: string, args: ReadonlyArray<unknown>, gesture: boolean) => void,
  ) => void;
  /** Sends a message, as JSON text, through a native port, or disconnects it (`null`). */
  readonly nativePost: (port: string, message: string | null) => void;
  /** Hands each message from a native host to `deliver`, and `null` once the host is gone, with why. */
  readonly onNative: (
    deliver: (port: string, message: string | null, error: string | null) => void,
  ) => void;
}

export function installExtensionApis(bridge: WorldBridge): void {
  type Callable = (...args: Array<unknown>) => unknown;
  type Api = Record<string, unknown>;

  const isCallable = (value: unknown): value is Callable => typeof value === "function";
  const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;
  const field = (value: unknown, key: string): unknown =>
    isObject(value) ? Reflect.get(value, key) : undefined;

  const chrome: unknown = Reflect.get(globalThis, "chrome");
  if (!isObject(chrome)) return;
  const runtime = field(chrome, "runtime");
  const extensionId = field(runtime, "id");
  // A site's page or worker: none of this is its.
  if (typeof extensionId !== "string" || globalThis.location.protocol !== "chrome-extension:")
    return;
  const getManifest = field(runtime, "getManifest");
  // An offscreen document has no `getManifest`.
  const manifest: unknown = isCallable(getManifest) ? Reflect.apply(getManifest, runtime, []) : {};
  const strings = (value: unknown): ReadonlyArray<string> =>
    Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : [];
  const manifestVersion = field(manifest, "manifest_version");
  /** What it may ask for now or later: the main process says whether each call may run. */
  const asked = new Set([
    ...strings(field(manifest, "permissions")),
    ...strings(field(manifest, "optional_permissions")),
  ]);
  const may = (permission: string) => asked.has(permission);

  // ---------------------------------------------------------------------------
  // User gestures

  /**
   * Whether a call is made in a user gesture, as Chrome asks of some
   * (`sidePanel.open`): as a listener of an event the person's act raised
   * runs, or on a page the person just used. The page's own reading is taken
   * now, before any script of the extension's could change it.
   *
   * A page the person just used has Chromium's activation and had a press
   * or a key of theirs in the five seconds it lasts (**Read** in Chromium
   * d56fffe30446, `user_activation_state.h`). Chromium's activation alone
   * is not the person's here: Electron notifies a tab's frame of one each
   * time the app loads a page in it (**Read** in Electron 44.10.1,
   * `WebContents::LoadURLWithParams`), where Chrome notifies none. A press
   * or a key is an input event the browser made, of those that activate a
   * page (**Read**, the HTML standard's "activation triggering input
   * event"), heard before any listener of the page's own.
   */
  const activation: unknown = Reflect.get(globalThis.navigator, "userActivation");
  const activeGetter = isObject(activation)
    ? Reflect.getOwnPropertyDescriptor(Object.getPrototypeOf(activation), "isActive")?.get
    : undefined;
  const apply = Reflect.apply;
  const clock = globalThis.performance;
  const now = clock.now.bind(clock);
  const ACTIVATION_MS = 5_000;
  let pressedAt = Number.NEGATIVE_INFINITY;
  const activating: ReadonlyArray<readonly [string, (event: Event) => boolean]> = [
    ["keydown", (event) => Reflect.get(event, "key") !== "Escape"],
    ["mousedown", () => true],
    ["pointerdown", (event) => Reflect.get(event, "pointerType") === "mouse"],
    ["pointerup", (event) => Reflect.get(event, "pointerType") !== "mouse"],
    ["touchend", () => true],
  ];
  for (const [type, activates] of activating)
    globalThis.addEventListener(
      type,
      (event) => {
        if (event.isTrusted && activates(event)) pressedAt = now();
      },
      { capture: true, passive: true },
    );
  const pageActive = () =>
    now() - pressedAt <= ACTIVATION_MS &&
    activeGetter !== undefined &&
    apply(activeGetter, activation, []) === true;
  let inGesture = false;
  const gestured = () => inGesture || pageActive();

  // ---------------------------------------------------------------------------
  // Calls

  const errorOf = (cause: unknown) =>
    cause instanceof Error ? cause.message : typeof cause === "string" ? cause : String(cause);

  /**
   * Has `run` see `message` as `chrome.runtime.lastError`, as a callback of a
   * failed call does. One it never reads is logged, as Chrome logs it.
   */
  const withLastError = (message: string, run: () => void) => {
    let read = false;
    const error = { message };
    const set =
      isObject(runtime) &&
      Reflect.defineProperty(runtime, "lastError", {
        get: () => {
          read = true;
          return error;
        },
        configurable: true,
        enumerable: true,
      });
    try {
      run();
    } finally {
      if (set && isObject(runtime)) Reflect.deleteProperty(runtime, "lastError");
      if (!read) console.error(`Unchecked runtime.lastError: ${message}`);
    }
  };

  /** What an `Answer` holds: the call's value, or its error thrown. */
  const valueOf = (answer: unknown): unknown => {
    if (field(answer, "ok") === true) return field(answer, "value");
    const error = field(answer, "error");
    throw new Error(typeof error === "string" ? error : "The call failed.");
  };

  /**
   * A value as Chrome's bindings take it: a plain object's property set to
   * `undefined` is one left out.
   */
  const leftOut = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(leftOut);
    if (!isObject(value)) return value;
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return value;
    const out: Record<string, unknown> = {};
    for (const [key, each] of Object.entries(value))
      if (each !== undefined) out[key] = leftOut(each);
    return out;
  };

  /**
   * One of the API's functions, as Chrome's are: it answers a promise, or,
   * given a callback last, calls it with the value, `chrome.runtime.lastError`
   * set on a failure. `prepare` turns the arguments into what the main
   * process is sent, and may take its time.
   */
  const method =
    (name: string, prepare?: (args: Array<unknown>) => Promise<Array<unknown>> | Array<unknown>) =>
    (...given: Array<unknown>): unknown => {
      const last = given.at(-1);
      const callback = isCallable(last) ? last : undefined;
      const args = callback === undefined ? [...given] : given.slice(0, -1);
      // A trailing `undefined` is an optional argument left out.
      while (args.length > 0 && args.at(-1) === undefined) args.pop();
      // Read as the call is made: a gesture ends with the listener that runs in it.
      const gesture = gestured();
      const promise = Promise.resolve()
        .then(() => (prepare === undefined ? args : prepare(args)))
        .then((sent) => bridge.call(name, sent.map(leftOut), gesture))
        .then(valueOf);
      if (callback === undefined) return promise;
      promise.then(
        (value) => {
          callback(value);
        },
        (cause: unknown) => withLastError(errorOf(cause), () => callback()),
      );
      return undefined;
    };

  /** A function as `method` makes one, answered here: what the browser keeps, not the main process. */
  const local =
    (answer: (args: Array<unknown>) => unknown) =>
    (...given: Array<unknown>): unknown => {
      const last = given.at(-1);
      const callback = isCallable(last) ? last : undefined;
      const value = answer(callback === undefined ? given : given.slice(0, -1));
      if (callback === undefined) return Promise.resolve(value);
      queueMicrotask(() => callback(value));
      return undefined;
    };

  // ---------------------------------------------------------------------------
  // Events

  type Filter = (args: ReadonlyArray<unknown>) => boolean;
  interface Listener {
    readonly run: Callable;
    readonly filter: Filter | null;
  }

  /** An event's listeners here, by its name. */
  const listeners = new Map<string, Array<Listener>>();

  const dispatch = (list: ReadonlyArray<Listener>, args: ReadonlyArray<unknown>) => {
    // A listener may add or remove others as it runs: those there as the event came hear it.
    for (const listener of list.slice()) {
      if (listener.filter !== null && !listener.filter(args)) continue;
      try {
        listener.run(...args);
      } catch (cause) {
        console.error("Error in event handler:", cause);
      }
    }
  };
  bridge.onEvent((name, args, gesture) => {
    // Its listeners' calls as they run are made in the person's gesture, as Chrome has them.
    inGesture = gesture;
    try {
      dispatch(listeners.get(name) ?? [], args);
    } finally {
      inGesture = false;
    }
  });

  /**
   * An event as Chrome's `chrome.events.Event`. One of the main process's
   * (`name`), which it is told the first listener of and the last one gone;
   * or one of this context's own (`null`), such as a native port's.
   */
  const makeEvent = (name: string | null, filterOf?: (filter: unknown) => Filter | null) => {
    const own: Array<Listener> = [];
    const list = name === null ? own : (listeners.get(name) ?? own);
    if (name !== null) listeners.set(name, list);
    const event = {
      addListener(run: unknown, filter?: unknown) {
        if (!isCallable(run) || list.some((each) => each.run === run)) return;
        list.push({
          run,
          filter: filterOf === undefined || filter === undefined ? null : filterOf(filter),
        });
        if (name !== null && list.length === 1) bridge.listen(name, true);
      },
      removeListener(run: unknown) {
        const at = list.findIndex((each) => each.run === run);
        if (at < 0) return;
        list.splice(at, 1);
        if (name !== null && list.length === 0) bridge.listen(name, false);
      },
      hasListener: (run: unknown) => list.some((each) => each.run === run),
      hasListeners: () => list.length > 0,
      /** For an event of this context's own: tells its listeners. */
      emit: (...args: Array<unknown>) => dispatch(list, args),
    };
    return event;
  };
  type ChromeEvent = ReturnType<typeof makeEvent>;
  /** An event the extension sees, without the context's own `emit`. */
  const shown = (event: ChromeEvent) => ({
    addListener: event.addListener,
    removeListener: event.removeListener,
    hasListener: event.hasListener,
    hasListeners: event.hasListeners,
  });
  const routed = (name: string, filterOf?: (filter: unknown) => Filter | null) =>
    shown(makeEvent(name, filterOf));

  // ---------------------------------------------------------------------------
  // URL filters of `webNavigation`'s events (`events.UrlFilter`)

  const urlFilterOf = (filter: unknown): Filter | null => {
    const url = field(filter, "url");
    if (!Array.isArray(url)) return null;
    const conditions: ReadonlyArray<unknown> = url;
    const matches = (address: URL, condition: unknown) => {
      const text = (key: string) => {
        const value = field(condition, key);
        return typeof value === "string" ? value : undefined;
      };
      const host = address.hostname;
      const whole = address.href;
      const checks: Array<boolean> = [];
      const hostContains = text("hostContains");
      if (hostContains !== undefined) checks.push(`.${host}`.includes(hostContains));
      const hostEquals = text("hostEquals");
      if (hostEquals !== undefined) checks.push(host === hostEquals);
      const hostPrefix = text("hostPrefix");
      if (hostPrefix !== undefined) checks.push(host.startsWith(hostPrefix));
      const hostSuffix = text("hostSuffix");
      if (hostSuffix !== undefined) checks.push(host.endsWith(hostSuffix));
      const pathContains = text("pathContains");
      if (pathContains !== undefined) checks.push(address.pathname.includes(pathContains));
      const pathEquals = text("pathEquals");
      if (pathEquals !== undefined) checks.push(address.pathname === pathEquals);
      const pathPrefix = text("pathPrefix");
      if (pathPrefix !== undefined) checks.push(address.pathname.startsWith(pathPrefix));
      const pathSuffix = text("pathSuffix");
      if (pathSuffix !== undefined) checks.push(address.pathname.endsWith(pathSuffix));
      const queryContains = text("queryContains");
      if (queryContains !== undefined) checks.push(address.search.slice(1).includes(queryContains));
      const queryEquals = text("queryEquals");
      if (queryEquals !== undefined) checks.push(address.search.slice(1) === queryEquals);
      const urlContains = text("urlContains");
      if (urlContains !== undefined) checks.push(whole.includes(urlContains));
      const urlEquals = text("urlEquals");
      if (urlEquals !== undefined) checks.push(whole === urlEquals);
      const urlPrefix = text("urlPrefix");
      if (urlPrefix !== undefined) checks.push(whole.startsWith(urlPrefix));
      const urlSuffix = text("urlSuffix");
      if (urlSuffix !== undefined) checks.push(whole.endsWith(urlSuffix));
      const urlMatches = text("urlMatches");
      if (urlMatches !== undefined) {
        try {
          checks.push(new RegExp(urlMatches).test(whole));
        } catch {
          checks.push(false);
        }
      }
      const schemes = strings(field(condition, "schemes"));
      if (schemes.length > 0) checks.push(schemes.includes(address.protocol.slice(0, -1)));
      const ports = field(condition, "ports");
      if (Array.isArray(ports)) {
        const port = Number(address.port || (address.protocol === "https:" ? 443 : 80));
        checks.push(
          ports.some((each: unknown) =>
            typeof each === "number"
              ? each === port
              : Array.isArray(each) &&
                typeof each[0] === "number" &&
                typeof each[1] === "number" &&
                port >= each[0] &&
                port <= each[1],
          ),
        );
      }
      return checks.every(Boolean);
    };
    return (args) => {
      const address = URL.parse(String(field(args[0], "url") ?? ""));
      return address !== null && conditions.some((condition) => matches(address, condition));
    };
  };

  // ---------------------------------------------------------------------------
  // Pictures, as `action.setIcon` takes them

  const base64 = (bytes: Uint8Array) => {
    let text = "";
    for (let at = 0; at < bytes.length; at += 0x8000)
      text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return btoa(text);
  };
  /** An `ImageData` as a PNG's data URL, drawn on a canvas of its own size. */
  const pngOf = async (image: unknown): Promise<string | null> => {
    const width = field(image, "width");
    const height = field(image, "height");
    const data = field(image, "data");
    if (
      typeof width !== "number" ||
      typeof height !== "number" ||
      !(data instanceof Uint8ClampedArray) ||
      width < 1 ||
      height < 1 ||
      width > 512 ||
      height > 512 ||
      data.length !== width * height * 4
    )
      return null;
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (context === null) return null;
    context.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return `data:image/png;base64,${base64(new Uint8Array(await blob.arrayBuffer()))}`;
  };
  /** A path the extension names, as its folder's own: relative to this page, as Chrome resolves one. */
  const ownPath = (path: unknown) =>
    typeof path === "string" ? (URL.parse(path, globalThis.location.href)?.pathname ?? null) : null;
  /** `setIcon`'s details as the main process takes them: paths from the extension's root, pictures as PNGs. */
  const iconDetails = async (args: Array<unknown>) => {
    const details = args[0];
    if (!isObject(details)) return args;
    const sized = async (
      value: unknown,
      each: (one: unknown) => Promise<string | null> | string | null,
    ) => {
      if (!isObject(value) || value instanceof ImageData || typeof value === "string")
        return await each(value);
      const out: Record<string, string> = {};
      for (const [size, one] of Object.entries(value)) {
        const made = await each(one);
        if (made !== null) out[size] = made;
      }
      return out;
    };
    const path = field(details, "path");
    const imageData = field(details, "imageData");
    return [
      {
        tabId: field(details, "tabId"),
        ...(path === undefined ? {} : { path: await sized(path, ownPath) }),
        ...(imageData === undefined ? {} : { imageData: await sized(imageData, pngOf) }),
      },
    ];
  };

  // ---------------------------------------------------------------------------
  // The APIs

  const apis: Record<string, Api> = {};
  const base = (name: string): Api => {
    const value = field(chrome, name);
    const copy: Api = {};
    if (isObject(value)) for (const key of Object.keys(value)) copy[key] = Reflect.get(value, key);
    return copy;
  };

  const actionApi = (): Api => ({
    setTitle: method("action.setTitle"),
    getTitle: method("action.getTitle"),
    setIcon: method("action.setIcon", iconDetails),
    setPopup: method("action.setPopup"),
    getPopup: method("action.getPopup"),
    setBadgeText: method("action.setBadgeText"),
    getBadgeText: method("action.getBadgeText"),
    setBadgeBackgroundColor: method("action.setBadgeBackgroundColor"),
    getBadgeBackgroundColor: method("action.getBadgeBackgroundColor"),
    setBadgeTextColor: method("action.setBadgeTextColor"),
    getBadgeTextColor: method("action.getBadgeTextColor"),
    enable: method("action.enable"),
    disable: method("action.disable"),
    isEnabled: method("action.isEnabled"),
    getUserSettings: method("action.getUserSettings"),
    openPopup: method("action.openPopup"),
    onClicked: routed("action.onClicked"),
  });
  if (manifestVersion === 3 && isObject(field(manifest, "action"))) apis.action = actionApi();
  if (manifestVersion === 2 && isObject(field(manifest, "browser_action")))
    apis.browserAction = actionApi();

  apis.commands = {
    getAll: method("commands.getAll"),
    onCommand: routed("commands.onCommand"),
  };

  if (may("contextMenus")) {
    /** The callbacks given as `onclick`, which stay here: the main process hears only the menu's ids. */
    const clicks = new Map<string, Callable>();
    let made = 0;
    const onClicked = makeEvent("contextMenus.onClicked");
    const keepClick = (id: string, properties: unknown) => {
      const onclick = field(properties, "onclick");
      if (!isCallable(onclick)) return;
      clicks.set(id, onclick);
      if (!onClicked.hasListener(runClick)) onClicked.addListener(runClick);
    };
    const runClick = (info: unknown, tab: unknown) => {
      const id = field(info, "menuItemId");
      const onclick = clicks.get(String(id));
      if (onclick !== undefined) onclick(info, tab);
    };
    const withoutClick = (properties: unknown): Api => {
      const copy: Api = {};
      if (isObject(properties))
        for (const key of Object.keys(properties))
          if (key !== "onclick") copy[key] = Reflect.get(properties, key);
      return copy;
    };
    const create = method("contextMenus.create");
    const update = method("contextMenus.update");
    const remove = method("contextMenus.remove");
    const removeAll = method("contextMenus.removeAll");
    apis.contextMenus = {
      ACTION_MENU_TOP_LEVEL_LIMIT: 6,
      create(properties: unknown, callback?: unknown) {
        // An item with no id of its own is numbered here, so its id is known as it is made.
        const given = field(properties, "id");
        const id = typeof given === "string" || typeof given === "number" ? given : (made += 1);
        keepClick(String(id), properties);
        const sent = { ...withoutClick(properties), id };
        if (isCallable(callback)) create(sent, callback);
        else void Promise.resolve(create(sent)).catch((cause: unknown) => console.error(cause));
        return id;
      },
      update(id: unknown, properties: unknown, callback?: unknown) {
        keepClick(String(id), properties);
        return update(id, withoutClick(properties), callback);
      },
      remove(id: unknown, callback?: unknown) {
        clicks.delete(String(id));
        return remove(id, callback);
      },
      removeAll(callback?: unknown) {
        clicks.clear();
        return removeAll(callback);
      },
      onClicked: shown(onClicked),
    };
  }

  // The person's bookmarks, which the server keeps (`bookmarks.ts`). Nothing imports them here and
  // a folder's children are reordered only by moving one, so three events never fire.
  if (may("bookmarks"))
    apis.bookmarks = {
      FolderType: {
        BOOKMARKS_BAR: "bookmarks-bar",
        OTHER: "other",
        MOBILE: "mobile",
        MANAGED: "managed",
      },
      BookmarkTreeNodeUnmodifiable: { MANAGED: "managed" },
      get: method("bookmarks.get"),
      getChildren: method("bookmarks.getChildren"),
      getRecent: method("bookmarks.getRecent"),
      getTree: method("bookmarks.getTree"),
      getSubTree: method("bookmarks.getSubTree"),
      search: method("bookmarks.search"),
      create: method("bookmarks.create"),
      move: method("bookmarks.move"),
      update: method("bookmarks.update"),
      remove: method("bookmarks.remove"),
      removeTree: method("bookmarks.removeTree"),
      onCreated: routed("bookmarks.onCreated"),
      onRemoved: routed("bookmarks.onRemoved"),
      onChanged: routed("bookmarks.onChanged"),
      onMoved: routed("bookmarks.onMoved"),
      onChildrenReordered: shown(makeEvent(null)),
      onImportBegan: shown(makeEvent(null)),
      onImportEnded: shown(makeEvent(null)),
    };

  // The person's history, the browser's own (`history.ts`).
  if (may("history"))
    apis.history = {
      TransitionType: {
        LINK: "link",
        TYPED: "typed",
        AUTO_BOOKMARK: "auto_bookmark",
        AUTO_SUBFRAME: "auto_subframe",
        MANUAL_SUBFRAME: "manual_subframe",
        GENERATED: "generated",
        AUTO_TOPLEVEL: "auto_toplevel",
        FORM_SUBMIT: "form_submit",
        RELOAD: "reload",
        KEYWORD: "keyword",
        KEYWORD_GENERATED: "keyword_generated",
      },
      search: method("history.search"),
      getVisits: method("history.getVisits"),
      addUrl: method("history.addUrl"),
      deleteUrl: method("history.deleteUrl"),
      deleteRange: method("history.deleteRange"),
      deleteAll: method("history.deleteAll"),
      onVisited: routed("history.onVisited"),
      onVisitRemoved: routed("history.onVisitRemoved"),
    };

  // The person's downloads, the browser's own (`downloads.ts`).
  if (may("downloads"))
    apis.downloads = {
      FilenameConflictAction: { UNIQUIFY: "uniquify", OVERWRITE: "overwrite", PROMPT: "prompt" },
      HttpMethod: { GET: "GET", POST: "POST" },
      State: { IN_PROGRESS: "in_progress", INTERRUPTED: "interrupted", COMPLETE: "complete" },
      download: method("downloads.download"),
      search: method("downloads.search"),
      pause: method("downloads.pause"),
      resume: method("downloads.resume"),
      cancel: method("downloads.cancel"),
      erase: method("downloads.erase"),
      removeFile: method("downloads.removeFile"),
      open: method("downloads.open"),
      show: method("downloads.show"),
      showDefaultFolder: method("downloads.showDefaultFolder"),
      acceptDanger: method("downloads.acceptDanger"),
      getFileIcon: method("downloads.getFileIcon"),
      onCreated: routed("downloads.onCreated"),
      onChanged: routed("downloads.onChanged"),
      onErased: routed("downloads.onErased"),
    };

  // What Clear browsing data clears (`browsingData.ts`).
  if (may("browsingData")) {
    const types = [
      "Appcache",
      "Cache",
      "CacheStorage",
      "Cookies",
      "Downloads",
      "FileSystems",
      "FormData",
      "History",
      "IndexedDB",
      "LocalStorage",
      "Passwords",
      "PluginData",
      "ServiceWorkers",
      "WebSQL",
    ];
    apis.browsingData = {
      settings: method("browsingData.settings"),
      remove: method("browsingData.remove"),
      ...Object.fromEntries(
        types.map((type) => [`remove${type}`, method(`browsingData.remove${type}`)]),
      ),
    };
  }

  if (may("cookies"))
    apis.cookies = {
      get: method("cookies.get"),
      getAll: method("cookies.getAll"),
      set: method("cookies.set"),
      remove: method("cookies.remove"),
      getAllCookieStores: method("cookies.getAllCookieStores"),
      onChanged: routed("cookies.onChanged"),
    };

  apis.extension = {
    ...base("extension"),
    // It reaches no file, and runs in no private tab.
    isAllowedFileSchemeAccess: local(() => false),
    isAllowedIncognitoAccess: local(() => false),
    getViews: () => [],
  };

  const i18n = base("i18n");
  // Electron gives the API to an extension's pages; where it does not, its words are the keys.
  if (manifestVersion === 3 && !isCallable(i18n.getMessage))
    apis.i18n = {
      ...i18n,
      getUILanguage: () => globalThis.navigator.language,
      getAcceptLanguages: local(() => [...globalThis.navigator.languages]),
      getMessage: (key: unknown) => (typeof key === "string" ? key : ""),
    };

  if (may("notifications"))
    apis.notifications = {
      create: method("notifications.create"),
      update: method("notifications.update"),
      clear: method("notifications.clear"),
      getAll: method("notifications.getAll"),
      getPermissionLevel: method("notifications.getPermissionLevel"),
      onClicked: routed("notifications.onClicked"),
      onButtonClicked: routed("notifications.onButtonClicked"),
      onClosed: routed("notifications.onClosed"),
      onPermissionLevelChanged: routed("notifications.onPermissionLevelChanged"),
    };

  apis.permissions = {
    contains: method("permissions.contains"),
    getAll: method("permissions.getAll"),
    request: method("permissions.request"),
    remove: method("permissions.remove"),
    addHostAccessRequest: method("permissions.addHostAccessRequest"),
    removeHostAccessRequest: method("permissions.removeHostAccessRequest"),
    onAdded: routed("permissions.onAdded"),
    onRemoved: routed("permissions.onRemoved"),
  };

  if (may("privacy")) {
    // Settings the browser keeps itself: an extension reads each as one it cannot change.
    const setting = (value: unknown) => ({
      get: local(() => ({ value, levelOfControl: "not_controllable" })),
      set: local(() => undefined),
      clear: local(() => undefined),
      onChange: shown(makeEvent(null)),
    });
    apis.privacy = {
      network: {
        networkPredictionEnabled: setting(true),
        webRTCIPHandlingPolicy: setting("default"),
      },
      services: {
        autofillAddressEnabled: setting(true),
        autofillCreditCardEnabled: setting(true),
        passwordSavingEnabled: setting(true),
      },
      websites: { hyperlinkAuditingEnabled: setting(true) },
    };
  }

  // A native port: messages go to its host as JSON text, as Chrome sends them.
  const ports = new Map<string, (message: string | null, error: string | null) => void>();
  bridge.onNative((port, message, error) => ports.get(port)?.(message, error));
  const connectNative = (application: unknown) => {
    const id = globalThis.crypto.randomUUID();
    const onMessage = makeEvent(null);
    const onDisconnect = makeEvent(null);
    let open = true;
    const port = {
      name: "",
      postMessage(message: unknown) {
        if (!open) throw new Error("Attempting to use a disconnected port object");
        const text = JSON.stringify(message);
        if (text === undefined) throw new Error("Could not serialize message.");
        bridge.nativePost(id, text);
      },
      disconnect() {
        if (!open) return;
        open = false;
        ports.delete(id);
        bridge.nativePost(id, null);
      },
      onMessage: shown(onMessage),
      onDisconnect: shown(onDisconnect),
    };
    ports.set(id, (message, error) => {
      if (message !== null) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(message);
        } catch {
          return;
        }
        onMessage.emit(parsed, port);
        return;
      }
      if (!open) return;
      open = false;
      ports.delete(id);
      if (error === null) onDisconnect.emit(port);
      else withLastError(error, () => onDisconnect.emit(port));
    });
    void bridge.call("runtime.connectNative", [application, id], false).then((answer) => {
      if (field(answer, "ok") === true) return;
      const error = field(answer, "error");
      ports.get(id)?.(null, typeof error === "string" ? error : "Native host has exited.");
    });
    return port;
  };
  const sendNative = method("runtime.sendNativeMessage", (args) => {
    const text = JSON.stringify(args[1]);
    if (text === undefined) throw new Error("Could not serialize message.");
    return [args[0], text];
  });
  apis.runtime = {
    ...base("runtime"),
    openOptionsPage: method("runtime.openOptionsPage"),
    ...(may("nativeMessaging")
      ? {
          connectNative,
          sendNativeMessage: (...args: Array<unknown>) => {
            const last = args.at(-1);
            if (!isCallable(last))
              return Promise.resolve(sendNative(...args)).then((text) =>
                typeof text === "string" ? JSON.parse(text) : undefined,
              );
            sendNative(...args.slice(0, -1), (text: unknown) =>
              last(typeof text === "string" ? JSON.parse(text) : undefined),
            );
            return undefined;
          },
        }
      : {}),
  };

  if (manifestVersion === 3 && may("sidePanel"))
    apis.sidePanel = {
      Side: { LEFT: "left", RIGHT: "right" },
      setOptions: method("sidePanel.setOptions"),
      getOptions: method("sidePanel.getOptions"),
      setPanelBehavior: method("sidePanel.setPanelBehavior"),
      getPanelBehavior: method("sidePanel.getPanelBehavior"),
      getLayout: method("sidePanel.getLayout"),
      open: method("sidePanel.open"),
      close: method("sidePanel.close"),
      onOpened: routed("sidePanel.onOpened"),
      onClosed: routed("sidePanel.onClosed"),
    };

  const storage = base("storage");
  // Electron keeps `local` and `session` only: `sync`, as Chrome's with no one signed in, keeps here.
  if (isObject(storage.local))
    apis.storage = {
      ...storage,
      sync: storage.sync ?? storage.local,
      managed: storage.managed ?? storage.local,
    };

  const tabs = base("tabs");
  const query = method("tabs.query");
  const nativeExecute = tabs.executeScript;
  apis.tabs = {
    ...tabs,
    TAB_ID_NONE: -1,
    TAB_INDEX_NONE: -1,
    MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND: 2,
    get: method("tabs.get"),
    getCurrent: method("tabs.getCurrent"),
    query,
    create: method("tabs.create"),
    duplicate: method("tabs.duplicate"),
    update: method("tabs.update"),
    move: method("tabs.move"),
    reload: method("tabs.reload"),
    remove: method("tabs.remove"),
    goBack: method("tabs.goBack"),
    goForward: method("tabs.goForward"),
    highlight: method("tabs.highlight"),
    group: method("tabs.group"),
    ungroup: method("tabs.ungroup"),
    getZoom: tabs.getZoom ?? method("tabs.getZoom"),
    setZoom: tabs.setZoom ?? method("tabs.setZoom"),
    ...(manifestVersion === 2
      ? {
          getAllInWindow: method("tabs.getAllInWindow"),
          getSelected: method("tabs.getSelected"),
          insertCSS: tabs.insertCSS ?? method("tabs.insertCSS"),
          // Electron's own runs only in the tab it is given: none given is the active one's.
          ...(isCallable(nativeExecute)
            ? {
                executeScript: async (...args: Array<unknown>) => {
                  if (typeof args[0] === "number") return nativeExecute(...args);
                  const found = await query({ active: true, lastFocusedWindow: true });
                  const tab = Array.isArray(found) ? found[0] : undefined;
                  return nativeExecute(field(tab, "id"), ...args);
                },
              }
            : {}),
        }
      : {}),
    onCreated: routed("tabs.onCreated"),
    onUpdated: routed("tabs.onUpdated"),
    onMoved: routed("tabs.onMoved"),
    onActivated: routed("tabs.onActivated"),
    onHighlighted: routed("tabs.onHighlighted"),
    onDetached: routed("tabs.onDetached"),
    onAttached: routed("tabs.onAttached"),
    onRemoved: routed("tabs.onRemoved"),
    onReplaced: routed("tabs.onReplaced"),
    onZoomChange: tabs.onZoomChange ?? routed("tabs.onZoomChange"),
  };

  if (may("tabGroups"))
    apis.tabGroups = {
      TAB_GROUP_ID_NONE: -1,
      Color: {
        GREY: "grey",
        BLUE: "blue",
        RED: "red",
        YELLOW: "yellow",
        GREEN: "green",
        PINK: "pink",
        PURPLE: "purple",
        CYAN: "cyan",
        ORANGE: "orange",
      },
      get: method("tabGroups.get"),
      query: method("tabGroups.query"),
      update: method("tabGroups.update"),
      move: method("tabGroups.move"),
      onCreated: routed("tabGroups.onCreated"),
      onUpdated: routed("tabGroups.onUpdated"),
      onMoved: routed("tabGroups.onMoved"),
      onRemoved: routed("tabGroups.onRemoved"),
    };

  // The browser keeps no list of most visited sites.
  if (may("topSites")) apis.topSites = { get: local(() => []) };

  if (may("webNavigation"))
    apis.webNavigation = {
      getFrame: method("webNavigation.getFrame"),
      getAllFrames: method("webNavigation.getAllFrames"),
      onBeforeNavigate: routed("webNavigation.onBeforeNavigate", urlFilterOf),
      onCommitted: routed("webNavigation.onCommitted", urlFilterOf),
      onDOMContentLoaded: routed("webNavigation.onDOMContentLoaded", urlFilterOf),
      onCompleted: routed("webNavigation.onCompleted", urlFilterOf),
      onErrorOccurred: routed("webNavigation.onErrorOccurred", urlFilterOf),
      onCreatedNavigationTarget: routed("webNavigation.onCreatedNavigationTarget", urlFilterOf),
      onReferenceFragmentUpdated: routed("webNavigation.onReferenceFragmentUpdated", urlFilterOf),
      onHistoryStateUpdated: routed("webNavigation.onHistoryStateUpdated", urlFilterOf),
      onTabReplaced: routed("webNavigation.onTabReplaced"),
    };

  apis.windows = {
    WINDOW_ID_NONE: -1,
    WINDOW_ID_CURRENT: -2,
    get: method("windows.get"),
    getCurrent: method("windows.getCurrent"),
    getLastFocused: method("windows.getLastFocused"),
    getAll: method("windows.getAll"),
    create: method("windows.create"),
    update: method("windows.update"),
    remove: method("windows.remove"),
    onCreated: routed("windows.onCreated"),
    onRemoved: routed("windows.onRemoved"),
    onFocusChanged: routed("windows.onFocusChanged"),
    onBoundsChanged: routed("windows.onBoundsChanged"),
  };

  for (const [name, api] of Object.entries(apis))
    Object.defineProperty(chrome, name, { value: api, enumerable: true, configurable: true });
  Object.freeze(chrome);
  // Chromium names the API `browser` too, without what is added here: an extension that calls
  // `browser.*`, as uBlock Origin Lite does, finds the same one as `chrome.*`.
  if ("browser" in globalThis)
    Object.defineProperty(globalThis, "browser", {
      value: chrome,
      enumerable: true,
      configurable: true,
      writable: true,
    });
}
