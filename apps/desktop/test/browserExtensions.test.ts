// SPDX-License-Identifier: AGPL-3.0-or-later
import { BOOKMARKS_BAR, CommandId, OTHER_BOOKMARKS, ServerOrigin } from "@j3-bots/contracts";
import {
  ExtensionManifestJson,
  SwitchableSite,
  UBLOCK_ORIGIN_LITE,
  unpackedExtensionIdOf,
} from "@j3-bots/browser/extensions";
import * as Server from "@j3-bots/server/testing";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ElectronApplication, Page } from "playwright-core";
import {
  fakeSite,
  launch,
  linkTo,
  mainWindow,
  openBrowser,
  pairFromLink,
  STEP,
} from "./electron.ts";

// The extensions of the desktop app's browser (decision 0129), as the person
// meets them. uBlock Origin Lite comes on, with its button in the toolbar. A
// page that asks an ad server and a plain host, both on the loopback by the
// browser's host rules, gets only the plain one; the button opens uBO Lite's
// popup under it, which names the page's site, and focus leaving it closes
// it. Turned off on the extensions page, it blocks nothing. An extension
// loaded unpacked, through the folder picker, cannot take a tab where the
// browser's pages may not go, and is told so; the popup it asks to open
// shows as the app's own, in no window of its own; the same folder picked
// again is refused. "Add a translator…", in the page's menu while no translator is
// added, opens the store's page of one. An extension of the test's, through
// J3's own runtime (decision 0178), sees the tabs and windows and hears what
// happens to a tab it opens, has its badge on its button and a press of it,
// has its row in the page's menu, and is answered by a native host of the
// test's, registered as Chrome finds one on Linux and on Windows. Another
// groups the site's tabs, names, moves and ungroups the group, is refused a
// side panel it asks for with no press, has its panel open beside the tab
// from a press of its button and close from the panel's header, and opens it
// itself after a press on its own page. A third reads and changes the
// person's bookmarks, kept on the test's server, and hears one added there;
// hears the person's visit and finds it; downloads a file into a folder of
// the downloads, hearing it through to its end; and clears the history as
// Clear browsing data does. A fourth, with a key of its own, runs its script
// on two sites, then on the one the person names in its details (decision
// 0180), and not on a site blocked for every extension, its id and storage
// kept through each change; its sync storage is an area apart from its local
// one, whose changes its page's script and its worker hear as sync's
// (decision 0181). Runs sandboxed where CI installs Chromium's
// sandbox helper: without the sandbox the browser runs no extension. Needs
// the web client built and a display (`xvfb-run`), as the smoke does. No real
// site is touched.

const ADDRESS = "Search or type an address";
const UBOL = "uBlock Origin Lite";

/**
 * The page's two requests, asked anew each time, each answered `loaded` or
 * `blocked`, the ad server's first: one that uBO Lite's default lists block
 * outright (Peter Lowe's). Not doubleclick's: a page's fetch there is
 * answered by uBO Lite's own empty stand-in, by design, and loads.
 */
const askingPage = (port: number) => `<!doctype html><html><head><title>Harbor News</title></head>
<body><h1>Harbor News</h1><script>
  const ask = (url) => fetch(url, { mode: "no-cors", cache: "no-store" }).then(() => "loaded", () => "blocked");
  window.asked = () => Promise.all([
    ask("http://a-ads.com:${port}/banner.js"),
    ask("http://harbor.example:${port}/story.js"),
  ]).then((answers) => answers.join(" "));
</script></body></html>`;

/** Runs `code` in the main world of the page whose address starts with `page`, and answers what it gives. */
const inPage = (app: ElectronApplication, page: string, code: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { page, code }) => {
        const contents = webContents
          .getAllWebContents()
          .find((each) => each.getURL().startsWith(page));
        if (contents === undefined) return Promise.resolve("");
        const answer: Promise<unknown> = contents.executeJavaScript(code);
        // A page between two documents answers nothing.
        return answer.then(
          (value) => (typeof value === "string" ? value : JSON.stringify(value)),
          () => "",
        );
      },
      { page, code },
    ),
  );

/**
 * The text of `popup`, an extension's page the app shows over its window (its
 * popup, its side panel), or "" while it shows none.
 */
const popupText = (app: ElectronApplication, popup: string) =>
  Effect.promise(() =>
    app.evaluate(({ BaseWindow, WebContentsView }, popup) => {
      for (const window of BaseWindow.getAllWindows())
        for (const view of window.contentView.children)
          if (
            view instanceof WebContentsView &&
            view.getVisible() &&
            view.webContents.getURL().startsWith(popup)
          )
            return view.webContents.executeJavaScript("document.body.innerText").then(
              (text: unknown) => (typeof text === "string" ? text : ""),
              () => "",
            );
      return Promise.resolve("");
    }, popup),
  );

/** Gives the person's focus to the browser window's page, as a click on it would. */
const focusBrowser = (app: ElectronApplication) =>
  Effect.promise(() =>
    app.evaluate(({ BrowserWindow }) => {
      for (const each of BrowserWindow.getAllWindows()) {
        if (URL.parse(each.webContents.getURL())?.pathname !== "/browser") continue;
        each.focus();
        each.webContents.focus();
      }
    }),
  );

/** The folder picker answers `folder` from here on; what the app tells the person, it keeps as `j3Said`. */
const pickingFolder = (app: ElectronApplication, folder: string) =>
  Effect.promise(() =>
    app.evaluate(({ dialog }, folder) => {
      const said: Array<string> = [];
      Reflect.set(globalThis, "j3Said", said);
      Object.assign(dialog, {
        showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [folder] }),
        showMessageBox: (...args: ReadonlyArray<unknown>) => {
          for (const each of args) {
            const message: unknown =
              typeof each === "object" && each !== null ? Reflect.get(each, "message") : undefined;
            if (typeof message === "string") said.push(message);
          }
          return Promise.resolve({ response: 0, checkboxChecked: false });
        },
      });
    }, folder),
  );

/** Writes `files`, by name, into a new folder of the test's, and answers its path. */
const folderOf = (prefix: string, files: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix });
    for (const [name, text] of Object.entries(files))
      yield* fs.writeFileString(path.join(folder, name), text);
    return folder;
  });

/** The desktop app, paired with the test's server, its browser open on a bot of it. */
const openedBrowser = (command: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const bot = yield* (yield* Server.Bots).create({
      commandId: CommandId.make(command),
      draft: { name: "Harbor Bot", job: "" },
    });
    const origin = yield* Server.origin;
    const server = yield* Schema.decodeEffect(ServerOrigin)(origin.origin);
    const { code } = yield* (yield* Server.Devices).startPairing;
    const fs = yield* FileSystem.FileSystem;
    const profile = yield* fs.makeTempDirectoryScoped({ prefix: "j3-desktop-extensions-" });
    const app = yield* launch(profile, [linkTo({ _tag: "pair", server, code }), ...args]);
    const main = yield* mainWindow(app);
    yield* pairFromLink(main);
    yield* Effect.promise(() => main.getByText(bot.profile.name).first().click({ timeout: STEP }));
    const window = yield* openBrowser(app, main);
    const screenshot = () =>
      Effect.promise(() =>
        window
          .screenshot({ path: `${import.meta.dirname}/../smoke-failure.png` })
          .catch(() => undefined),
      );
    const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) => {
      let last: A | undefined;
      return read.pipe(
        Effect.tap((value) => Effect.sync(() => (last = value))),
        Effect.repeat({ until: done, schedule: Schedule.spaced("200 millis") }),
        Effect.timeout(STEP),
        Effect.tapError(screenshot),
        // What it last read, for the run's log.
        Effect.catch(() => Effect.die(`still ${JSON.stringify(last)}`)),
      );
    };
    const step = <A>(run: (window: Page) => Promise<A>) =>
      Effect.promise(() => run(window)).pipe(Effect.tapDefect(screenshot));
    const visit = (address: string, title: string) =>
      step(async (window) => {
        await window.getByRole("combobox", { name: ADDRESS }).first().click({ timeout: STEP });
        await window.keyboard.insertText(address);
        await window.keyboard.press("Enter");
        await window.getByRole("tab", { name: title }).waitFor({ timeout: STEP });
      });
    const manageExtensions = step(async (window) => {
      await window.getByRole("button", { name: "Extensions" }).click({ timeout: STEP });
      await window.getByRole("menuitem", { name: "Manage extensions" }).click({ timeout: STEP });
    });
    // The app's own first page. (Its scheme's: `URL` gives such an address no origin.)
    const { protocol, host } = new URL(main.url());
    const appPage = `${protocol}//${host}/`;
    return { app, appPage, profile, bot: bot.id, until, step, visit, manageExtensions };
  });

/** What the test's extension answers of a call it made on the site's tab. */
const Asked = Schema.fromJsonString(Schema.Struct({ tabs: Schema.Int, error: Schema.String }));

/** A small extension of the test's own, as a person would load it unpacked. */
const TEST_TOOLS = {
  "manifest.json": JSON.stringify({
    manifest_version: 3,
    name: "Test Tools",
    version: "1",
    permissions: ["tabs"],
    action: { default_popup: "popup.html" },
    options_page: "page.html",
  }),
  "popup.html": "<!doctype html><title>Test popup</title><p>Test popup here</p>",
  "page.html": "<!doctype html><title>Test Tools page</title><p>Test Tools page</p>",
};

/**
 * An extension whose service worker throws as it starts, and logs an error
 * each time its own page asks it something.
 */
const ERROR_TOOLS = {
  "manifest.json": JSON.stringify({
    manifest_version: 3,
    name: "Error Tools",
    version: "1",
    background: { service_worker: "worker.js" },
    options_page: "page.html",
  }),
  "worker.js": `setTimeout(() => { throw new Error("Error Tools could not start"); }, 0);
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  console.error("Error Tools was asked " + message);
  reply("logged");
});`,
  "page.html": "<!doctype html><title>Error Tools page</title><p>Error Tools page</p>",
};

/** Writes `files` into a folder of the test's own and answers it, with the extension's id there. */
const extensionFolder = (
  prefix: string,
  files: Readonly<Record<string, string>> & { readonly "manifest.json": string },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fs.makeTempDirectoryScoped({ prefix });
    for (const [name, text] of Object.entries(files))
      yield* fs.writeFileString(path.join(folder, name), text);
    const manifest = yield* Schema.decodeEffect(ExtensionManifestJson)(files["manifest.json"]);
    return { folder, id: unpackedExtensionIdOf(folder, manifest, process.platform === "win32") };
  });

/** Has the app's folder picker answer `folder`, as the person picking it would. */
const pickFolder = (app: ElectronApplication, folder: string) =>
  Effect.promise(() =>
    app.evaluate(({ dialog }, folder) => {
      Object.assign(dialog, {
        showOpenDialog: () => Promise.resolve({ canceled: false, filePaths: [folder] }),
      });
    }, folder),
  );

/** The native host the probe talks to, as Chrome names one. */
const ECHO_HOST = "dev.j3bots.test_echo";

/**
 * An extension of the test's that keeps, in its storage, each thing it heard
 * by `chrome.*`: what, on which tab, at which address.
 */
const PROBE = {
  "manifest.json": JSON.stringify({
    manifest_version: 3,
    name: "Probe",
    version: "1",
    permissions: ["tabs", "contextMenus", "storage", "nativeMessaging", "webNavigation"],
    background: { service_worker: "worker.js" },
    action: { default_title: "Probe" },
    options_page: "page.html",
  }),
  "page.html": "<!doctype html><title>Probe page</title><p>Probe page</p>",
  "worker.js": `
    let kept = Promise.resolve();
    const heard = (what, tab, url) => {
      kept = kept.then(async () => {
        const { seen = [] } = await chrome.storage.local.get("seen");
        await chrome.storage.local.set({ seen: [...seen, { what, tab, url }] });
      });
    };
    chrome.contextMenus.removeAll(() =>
      chrome.contextMenus.create({ id: "probe-page", title: "Probe this page", contexts: ["page"] }),
    );
    chrome.contextMenus.onClicked.addListener((info, tab) =>
      heard("menu " + info.menuItemId, tab?.id ?? null, info.pageUrl ?? null),
    );
    chrome.action.onClicked.addListener((tab) => heard("action", tab.id, tab.url ?? null));
    chrome.tabs.onCreated.addListener((tab) => heard("created", tab.id, null));
    chrome.tabs.onUpdated.addListener((id, change, tab) => {
      if (change.status === "complete") heard("complete", id, tab.url ?? null);
      if (change.autoDiscardable === false) heard("kept awake", id, null);
    });
    chrome.tabs.onRemoved.addListener((id) => heard("removed", id, null));
    chrome.webNavigation.onCommitted.addListener((details) => {
      if (details.frameId === 0) heard("committed", details.tabId, details.url);
    });
  `,
};

/**
 * An extension of the test's with a side panel, which a press of its button
 * or its shortcut opens, and the tab groups' permission: it keeps what it
 * heard of its groups, its panel and its command, as the probe does.
 */
const PANEL = {
  "manifest.json": JSON.stringify({
    manifest_version: 3,
    name: "Harbor Panel",
    version: "1",
    permissions: ["tabs", "tabGroups", "sidePanel", "storage"],
    background: { service_worker: "worker.js" },
    action: { default_title: "Harbor Panel" },
    side_panel: { default_path: "panel.html" },
    options_page: "page.html",
    commands: {
      "open-panel": { suggested_key: { default: "Alt+Shift+P" }, description: "Open the panel" },
    },
  }),
  "page.html": "<!doctype html><title>Panel page</title><p>Panel page</p>",
  "panel.html": "<!doctype html><title>Harbor panel</title><p>Harbor panel here</p>",
  "worker.js": `
    let kept = Promise.resolve();
    const heard = (what, tab, url) => {
      kept = kept.then(async () => {
        const { seen = [] } = await chrome.storage.local.get("seen");
        await chrome.storage.local.set({ seen: [...seen, { what, tab, url }] });
      });
    };
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).then(() => heard("ready", null, null));
    chrome.tabGroups.onCreated.addListener((group) => heard("group created", group.id, null));
    chrome.tabGroups.onUpdated.addListener((group) => heard("group " + group.color + " " + group.title, group.id, null));
    chrome.tabGroups.onMoved.addListener((group) => heard("group moved", group.id, null));
    chrome.tabGroups.onRemoved.addListener((group) => heard("group removed", group.id, null));
    chrome.sidePanel.onOpened.addListener((info) => heard("panel opened", null, info.path));
    chrome.sidePanel.onClosed.addListener((info) => heard("panel closed", null, info.path));
    chrome.commands.onCommand.addListener((command, tab) => {
      heard("command " + command, tab?.id ?? null, tab?.url ?? null);
      // Chrome has no _execute_side_panel: an extension opens its panel from its own command.
      chrome.sidePanel.open({ windowId: tab.windowId });
    });
  `,
};

/**
 * An extension of the test's that reads and changes the person's bookmarks,
 * history and downloads, and keeps what it heard of them, as the probe does.
 */
const LIBRARY = {
  "manifest.json": JSON.stringify({
    manifest_version: 3,
    name: "Harbor Library",
    version: "1",
    permissions: ["bookmarks", "history", "downloads", "browsingData", "storage"],
    background: { service_worker: "worker.js" },
    options_page: "page.html",
  }),
  "page.html": "<!doctype html><title>Library page</title><p>Library page</p>",
  "worker.js": `
    let kept = Promise.resolve();
    const heard = (what, tab, url) => {
      kept = kept.then(async () => {
        const { seen = [] } = await chrome.storage.local.get("seen");
        await chrome.storage.local.set({ seen: [...seen, { what, tab, url }] });
      });
    };
    chrome.bookmarks.onCreated.addListener((id, node) => heard("bookmark created " + node.title, null, node.url ?? null));
    chrome.bookmarks.onChanged.addListener((id, info) => heard("bookmark changed " + info.title, null, info.url ?? null));
    chrome.bookmarks.onMoved.addListener((id, info) => heard("bookmark moved " + info.oldParentId + " " + info.parentId + " " + info.index, null, null));
    chrome.bookmarks.onRemoved.addListener((id, info) => heard("bookmark removed " + info.node.title, null, info.node.url ?? null));
    chrome.history.onVisited.addListener((item) => heard("visited", null, item.url));
    chrome.history.onVisitRemoved.addListener((removed) => heard("visits removed " + removed.allHistory, null, null));
    chrome.downloads.onCreated.addListener((item) => heard("download created", null, item.url));
    chrome.downloads.onChanged.addListener((delta) => {
      if (delta.state !== undefined) heard("download " + delta.state.current, null, null);
    });
    chrome.downloads.onErased.addListener(() => heard("download erased", null, null));
    heard("ready", null, null);
  `,
};

/**
 * An extension whose script marks each page it runs in, on every site by
 * its ask, with a key of its own, as a person's extension in development
 * has, so its id is the key's wherever the browser loads it from. Its page
 * reads and writes its own storage. Its script marks the page with the
 * `shade` it finds in `chrome.storage.sync` and each change of it it hears,
 * with the area's name; its worker keeps the areas it hears change, in
 * `chrome.storage.session`.
 */
const SITE_TOOLS = {
  "manifest.json": JSON.stringify({
    manifest_version: 3,
    name: "Site Tools",
    version: "1",
    // A public key made for this test alone; no one holds its private half.
    key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAxfsnMJyqodCk9MNijPD1MkdTQU4eberWZAHOmhbwTatCf2hn84JjjNfVcqt3WrNQfmnwwuHGu8w1BBtbHfgl97BcsFAcorBpbhSWrDweje/xDG4Ke7v7TmkgVbwY22Z3xXcJGzKGma2Br57+R0l6T6KhVoqTawKiuY7yaJTwUK8LT9bGfWvqOTeyJCIZ4uceZIIAHTtMqhNruWA/ZKNnSD1q6oAZA1LY7kq0azzchSisbJ/Ag7JVJBlsHYLlr749ct9KAeoVxtiSr9jz5sM10lIhW0MWCP0k64i/6PMzOSFBkiXE6z7Ly8NrNZ9H5JYOOTs9YKEl2dxRkBX4TPLzQwIDAQAB",
    permissions: ["storage"],
    background: { service_worker: "worker.js" },
    options_page: "page.html",
    content_scripts: [{ matches: ["http://*/*"], js: ["mark.js"], run_at: "document_end" }],
  }),
  "mark.js": `const root = document.documentElement;
root.dataset.siteTools = "ran";
root.dataset.heard = "";
chrome.storage.onChanged.addListener((changes, area) => {
  if ("shade" in changes) root.dataset.heard += area + " " + changes.shade.newValue + ";";
});
chrome.storage.sync.get({ shade: "none" }, ({ shade }) => (root.dataset.shade = shade));`,
  "worker.js": `let kept = Promise.resolve();
chrome.storage.onChanged.addListener((changes, area) => {
  if (!("shade" in changes)) return;
  kept = kept.then(async () => {
    const { heard = [] } = await chrome.storage.session.get("heard");
    await chrome.storage.session.set({ heard: [...heard, area] });
  });
});`,
  "page.html": "<!doctype html><title>Site Tools page</title><p>Site Tools page</p>",
};

/**
 * Runs `code` in the newest page whose address starts with `page`, as
 * `inPage` does: an extension loaded again may leave its older page open.
 */
const inNewest = (app: ElectronApplication, page: string, code: string) =>
  Effect.promise(() =>
    app.evaluate(
      ({ webContents }, { page, code }) => {
        const contents = webContents
          .getAllWebContents()
          .filter((each) => !each.isDestroyed() && each.getURL().startsWith(page))
          .reduce<Electron.WebContents | undefined>(
            (newest, each) => (newest === undefined || each.id > newest.id ? each : newest),
            undefined,
          );
        if (contents === undefined) return Promise.resolve("");
        const answer: Promise<unknown> = contents.executeJavaScript(code);
        return answer.then(
          (value) => (typeof value === "string" ? value : JSON.stringify(value)),
          () => "",
        );
      },
      { page, code },
    ),
  );

/** Whether the extension's script ran in the page at `page`, once the page has loaded. */
const marked = (app: ElectronApplication, page: string) =>
  inPage(
    app,
    page,
    `new Promise((loaded) => document.readyState === "complete" ? loaded() : addEventListener("load", () => loaded()))
      .then(() => document.documentElement.dataset.siteTools ?? "none")`,
  );

/** What the probe heard, oldest first. */
const Seen = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      what: Schema.String,
      tab: Schema.NullOr(Schema.Int),
      url: Schema.NullOr(Schema.String),
    }),
  ),
);

/**
 * What an extension of the test's kept of what it heard, read from its page
 * `page`: nothing yet while that page is between two documents and answers
 * nothing, so a step that waits on it asks again.
 */
const seenIn = (app: ElectronApplication, page: string) =>
  inPage(
    app,
    page,
    `chrome.storage.local.get("seen").then(({ seen }) => JSON.stringify(seen ?? []))`,
  ).pipe(
    Effect.flatMap((answer) => Schema.decodeEffect(Seen)(answer === "" ? "[]" : answer)),
    Effect.orDie,
  );

/**
 * A native host that answers each message with it and the origin it was
 * started for, by Chrome's framing: a 32-bit length in the machine's order,
 * then that much JSON. Node runs it, as an interpreter runs a real one.
 */
const ECHO_SCRIPT = `
let buffer = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32LE(0)) {
    const length = buffer.readUInt32LE(0);
    const message = JSON.parse(buffer.subarray(4, 4 + length).toString());
    buffer = buffer.subarray(4 + length);
    const reply = Buffer.from(JSON.stringify({ echo: message, origin: process.argv[2] }));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(reply.length);
    process.stdout.write(Buffer.concat([head, reply]));
  }
});
`;

/**
 * Registers the echo host for the extension `id` where Chrome looks for the
 * person's hosts: on Linux its manifest in Chrome's folder under `profile`,
 * the app's `XDG_CONFIG_HOME`; on Windows a key under `HKCU` naming its
 * manifest, with a batch file that starts it, taken away as the test ends.
 * (Not macOS, where Chrome's folder is the person's own.)
 */
const registeredEchoHost = (profile: string, id: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const windows = process.platform === "win32";
    const folder = yield* folderOf(
      "j3-echo-host-",
      windows
        ? {
            "echo.mjs": ECHO_SCRIPT,
            "echo.cmd": `@echo off\r\n"${process.execPath}" "%~dp0echo.mjs" %*\r\n`,
          }
        : { "echo.mjs": `#!${process.execPath}${ECHO_SCRIPT}` },
    );
    const program = path.join(folder, windows ? "echo.cmd" : "echo.mjs");
    const manifest = JSON.stringify({
      name: ECHO_HOST,
      description: "The test's echo",
      path: program,
      type: "stdio",
      allowed_origins: [`chrome-extension://${id}/`],
    });
    if (!windows) {
      yield* fs.chmod(program, 0o755);
      const hosts = path.join(profile, "google-chrome", "NativeMessagingHosts");
      yield* fs.makeDirectory(hosts, { recursive: true });
      yield* fs.writeFileString(path.join(hosts, `${ECHO_HOST}.json`), manifest);
      return;
    }
    const file = path.join(folder, `${ECHO_HOST}.json`);
    yield* fs.writeFileString(file, manifest);
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const key = `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${ECHO_HOST}`;
    const reg = (...args: ReadonlyArray<string>) =>
      spawner.exitCode(ChildProcess.make("reg.exe", args, { stdin: "ignore" }));
    yield* Effect.acquireRelease(
      reg("add", key, "/ve", "/t", "REG_SZ", "/d", file, "/f").pipe(Effect.orDie),
      () => reg("delete", key, "/f").pipe(Effect.ignore),
    );
  });

it.layer(Layer.mergeAll(Server.layer(Layer.empty), NodeServices.layer), {
  excludeTestServices: true,
})("desktop app's browser extensions", (it) => {
  it.effect(
    "comes with uBO Lite on, which blocks an ad server, opens its popup from its button, is turned off for a site by a bot, and blocks nothing once turned off",
    () =>
      Effect.gen(function* () {
        let port = 0;
        const site = yield* fakeSite(() => askingPage(port));
        port = Number(new URL(site).port);
        const { app, bot, until, step, visit, manageExtensions } = yield* openedBrowser(
          "extensions-bot",
          [
            // Both hosts the page asks, on the fake site; the browser's DNS never leaves the machine.
            "--host-resolver-rules=MAP a-ads.com 127.0.0.1, MAP harbor.example 127.0.0.1",
          ],
        );
        yield* visit(`${site}/`, "Harbor News");

        // On by default: the ad server's request is blocked, the plain host's loads.
        yield* until(inPage(app, site, "asked()"), (answer) => answer === "blocked loaded");

        // Its button, pinned by default, opens its popup, which names the tab's site. Its
        // text, not its size: under Playwright, Electron sends no `preferred-size-changed`,
        // which sizes a popup, so here it stays as small as it opens.
        yield* step((window) =>
          window.getByRole("button", { name: UBOL }).click({ timeout: STEP }),
        );
        const popupPage = `chrome-extension://${UBLOCK_ORIGIN_LITE.id}/popup.html`;
        const popup = popupText(app, popupPage);
        yield* until(popup, (text) => text.includes("127.0.0.1"));
        // The person sets the site's mode to complete (3) there, as its slider does.
        const COMPLETE = "3";
        const mode = inPage(
          app,
          popupPage,
          `chrome.runtime.sendMessage({ what: "getFilteringMode", hostname: "127.0.0.1" })`,
        );
        const setComplete = inPage(
          app,
          popupPage,
          `chrome.runtime.sendMessage({ what: "setFilteringMode", hostname: "127.0.0.1", level: ${COMPLETE} })`,
        );
        assert.strictEqual(yield* setComplete, COMPLETE);
        // Focus leaving it for the window's page closes it, as a menu closes. (A click by
        // Playwright reaches the page alone and moves no focus between views; a person's does.)
        yield* focusBrowser(app);
        yield* until(popup, (text) => text === "");

        // A bot turns it off for its tab's site, by uBO Lite's own switch, which the app
        // drives from uBO Lite's own page: its tab loads again and gets both, and the bot
        // sees it off there. On again, the ad server is blocked again.
        const { tools } = yield* Server.Browser;
        const desk = `${site}/desk`;
        const { tab } = yield* tools.open(Server.by(bot), { url: desk }).pipe(Effect.orDie);
        yield* until(inPage(app, desk, "asked()"), (answer) => answer === "blocked loaded");
        const onForSite = tools.extensions(Server.by(bot), tab).pipe(
          Effect.map(
            ({ extensions }) => extensions.find(({ id }) => id === UBLOCK_ORIGIN_LITE.id)?.site,
          ),
          Effect.orDie,
        );
        assert.strictEqual(yield* onForSite, true);
        const turn = (on: boolean) =>
          tools
            .extensionSite(Server.by(bot), { tab, extension: UBLOCK_ORIGIN_LITE.id, on })
            .pipe(Effect.orDie);
        assert.deepStrictEqual(yield* turn(false), {
          name: UBOL,
          site: yield* Schema.decodeEffect(SwitchableSite)("127.0.0.1"),
        });
        yield* until(inPage(app, desk, "asked()"), (answer) => answer === "loaded loaded");
        assert.strictEqual(yield* onForSite, false);
        yield* turn(true);
        yield* until(inPage(app, desk, "asked()"), (answer) => answer === "blocked loaded");
        // Back on, the site has the mode the person gave it, not the default.
        yield* step((window) =>
          window.getByRole("button", { name: UBOL }).click({ timeout: STEP }),
        );
        yield* until(popup, (text) => text.includes("127.0.0.1"));
        assert.strictEqual(yield* mode, COMPLETE);
        yield* focusBrowser(app);
        yield* until(popup, (text) => text === "");
        // Closed, its tab leaves the strip, which then has the person's alone.
        yield* tools.close(Server.by(bot), { tab }).pipe(Effect.orDie);
        yield* until(
          step((window) => window.getByRole("tab", { name: "Harbor News" }).count()),
          (tabs) => tabs === 1,
        );

        // Turned off on the extensions page, it blocks nothing.
        yield* manageExtensions;
        yield* step(async (window) => {
          await window.getByRole("switch", { name: new RegExp(`^${UBOL}`) }).click({
            timeout: STEP,
          });
          await window.getByRole("button", { name: UBOL }).waitFor({
            state: "detached",
            timeout: STEP,
          });
          await window.getByRole("tab", { name: "Harbor News" }).click({ timeout: STEP });
          await window.getByRole("button", { name: "Reload" }).first().click({ timeout: STEP });
        });
        yield* until(inPage(app, site, "asked()"), (answer) => answer === "loaded loaded");
      }),
    240_000,
  );

  it.effect(
    "offers to add a translator from a web page's menu while none is added, by its store page",
    () =>
      Effect.gen(function* () {
        const site = yield* fakeSite(
          "<!doctype html><title>Quiet Story</title><h1>Quiet Story</h1>",
        );
        const { app, until, step, visit } = yield* openedBrowser("translate-bot", [
          // The store's page opens, but nothing reaches the store.
          "--host-resolver-rules=MAP chromewebstore.google.com ~NOTFOUND",
        ]);
        yield* visit(`${site}/`, "Quiet Story");
        // The person's right-click on the page, where nothing is under the pointer.
        yield* Effect.promise(() =>
          app.evaluate(({ webContents }, site) => {
            const contents = webContents
              .getAllWebContents()
              .find((each) => each.getURL().startsWith(site));
            for (const type of ["mouseDown", "mouseUp"] as const)
              contents?.sendInputEvent({ type, x: 320, y: 320, button: "right", clickCount: 1 });
          }, site),
        );
        yield* step((window) =>
          window
            .getByRole("menuitem", { name: "Add a translator…", exact: true })
            .click({ timeout: STEP }),
        );
        const store = "https://chromewebstore.google.com/detail/cofdbpoegempjloogbagkncekinflcnj";
        yield* until(
          Effect.promise(() =>
            app.evaluate(
              ({ webContents }, store) =>
                webContents.getAllWebContents().some((each) => each.getURL() === store),
              store,
            ),
          ),
          (opened) => opened,
        );
      }),
    240_000,
  );

  it.effect(
    "holds an extension loaded unpacked to where pages may go, shows the popup it asks for as its own, and refuses its folder twice",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* folderOf("j3-test-tools-", TEST_TOOLS);
        const manifest = yield* Schema.decodeEffect(ExtensionManifestJson)(
          TEST_TOOLS["manifest.json"],
        );
        const id = unpackedExtensionIdOf(folder, manifest, process.platform === "win32");
        const own = `chrome-extension://${id}/page.html`;
        const site = yield* fakeSite("<!doctype html><title>Calm Page</title><h1>Calm Page</h1>");
        const { app, appPage, until, step, visit, manageExtensions } = yield* openedBrowser(
          "unpacked-bot",
          [],
        );
        yield* visit(`${site}/`, "Calm Page");

        yield* pickingFolder(app, folder);
        const said = Effect.promise(() =>
          app.evaluate(() => {
            const said: unknown = Reflect.get(globalThis, "j3Said");
            return Array.isArray(said) ? said.join("\n") : "";
          }),
        );
        const loadUnpacked = Effect.andThen(
          manageExtensions,
          step((window) =>
            window.getByRole("button", { name: "Load unpacked" }).click({ timeout: STEP }),
          ),
        );

        yield* loadUnpacked;
        yield* step(async (window) => {
          const tools = window.getByRole("listitem").filter({ hasText: "Test Tools" });
          await tools.getByRole("button", { name: "Options" }).click({ timeout: STEP });
          await window.getByRole("tab", { name: "Test Tools page" }).waitFor({ timeout: STEP });
        });

        // A file of the test's own, which no page may ever read.
        const secret = path.join(folder, "secret.txt");
        const MARKER = "j3-file-never-read";
        yield* fs.writeFileString(secret, MARKER);
        // From here on: every navigation any page starts to a file, each page now and each
        // one made later, and every page the site's tab commits.
        yield* Effect.promise(() =>
          app.evaluate(({ app: electronApp, webContents }, site) => {
            const started: Array<string> = [];
            const committed: Array<string> = [];
            Reflect.set(globalThis, "j3Started", started);
            Reflect.set(globalThis, "j3Committed", committed);
            const watch = (contents: Electron.WebContents) =>
              contents.on("did-start-navigation", (details) => {
                if (details.url.startsWith("file:")) started.push(details.url);
              });
            for (const each of webContents.getAllWebContents()) watch(each);
            electronApp.on("web-contents-created", (_event, contents) => watch(contents));
            webContents
              .getAllWebContents()
              .find((each) => each.getURL().startsWith(site))
              ?.on("did-navigate", (_event, url) => committed.push(url));
          }, site),
        );
        /**
         * Has the extension's own page ask `call` of the site's tab, as `call(id, url)`, and
         * answers how many tabs there are after, and the error the call failed with, if it did.
         */
        const askOfSite = (call: string, to: string) =>
          until(
            inPage(
              app,
              own,
              `chrome.tabs.query({}).then(async (tabs) => {
                const tab = tabs.find((each) => each.url?.startsWith(${JSON.stringify(site)}));
                if (tab === undefined) return "";
                const error = await (${call})(tab.id, ${JSON.stringify(to)}).then(
                  () => "",
                  (cause) => cause.message,
                );
                return JSON.stringify({ tabs: (await chrome.tabs.query({})).length, error });
              })`,
            ),
            (answer) => answer !== "",
          ).pipe(Effect.flatMap(Schema.decodeEffect(Asked)));
        const { tabs: tabsNow } = yield* askOfSite("async () => undefined", "");

        // From its own page, it asks the site's tab to the file, to the file's source and to
        // the app's own page, and asks for new tabs on the file and its source: each is
        // refused before anything loads, and the extension is told so, as Chrome tells it.
        // The tab stays on its page and no tab opens.
        const refused = (asked: typeof Asked.Type, to: string) =>
          asked.tabs === tabsNow && asked.error === `Cannot navigate to ${to}.`
            ? Effect.void
            : Effect.die(`asked ${to}: ${JSON.stringify(asked)}`);
        for (const to of [`file://${secret}`, `view-source:file://${secret}`, appPage]) {
          yield* refused(yield* askOfSite("(id, url) => chrome.tabs.update(id, { url })", to), to);
          yield* until(inPage(app, site, "location.href"), (href) => href === `${site}/`);
        }
        for (const to of [`file://${secret}`, `view-source:file://${secret}`])
          yield* refused(yield* askOfSite("(_id, url) => chrome.tabs.create({ url })", to), to);
        // No navigation to the file ever started, so no request for it was made; the tab
        // committed no page on the way; and no page holds a byte of the file.
        const reached = yield* Effect.promise(() =>
          app.evaluate(({ webContents }, marker) => {
            const listed = (key: string) => {
              const list: unknown = Reflect.get(globalThis, key);
              return Array.isArray(list) ? list.map(String) : [];
            };
            return Promise.all(
              webContents.getAllWebContents().map((each) =>
                each.executeJavaScript("document.documentElement.outerHTML").then(
                  (html: unknown) => typeof html === "string" && html.includes(marker),
                  () => false,
                ),
              ),
            ).then((holding) => ({
              started: listed("j3Started"),
              committed: listed("j3Committed"),
              holding: holding.filter(Boolean).length,
            }));
          }, MARKER),
        );
        if (reached.started.length > 0 || reached.committed.length > 0 || reached.holding > 0)
          return yield* Effect.die(`the file was asked for: ${JSON.stringify(reached)}`);

        // The popup it asks for shows as the app's own view, in no window of its own.
        yield* focusBrowser(app);
        yield* inPage(app, own, "chrome.action.openPopup().then(() => 'asked', String)");
        const popup = popupText(app, `chrome-extension://${id}/popup.html`);
        yield* until(popup, (text) => text.includes("Test popup here"));
        const windows = yield* Effect.promise(() =>
          app.evaluate(
            ({ BrowserWindow }) =>
              BrowserWindow.getAllWindows().filter((each) =>
                each.webContents.getURL().startsWith("chrome-extension://"),
              ).length,
          ),
        );
        if (windows !== 0) return yield* Effect.die(`${windows} windows of the extension's`);
        yield* focusBrowser(app);
        yield* until(popup, (text) => text === "");

        // The same folder picked again is refused, plainly.
        yield* loadUnpacked;
        yield* until(said, (text) => text.includes("Test Tools is already here"));
      }),
    240_000,
  );
  it.effect(
    "lists the errors an extension reports, counts one that comes again, and clears them",
    () =>
      Effect.gen(function* () {
        const { folder, id } = yield* extensionFolder("j3-error-tools-", ERROR_TOOLS);
        const site = yield* fakeSite("<!doctype html><title>Calm Page</title><h1>Calm Page</h1>");
        const { app, step, until, visit, manageExtensions } = yield* openedBrowser(
          "errors-bot",
          [],
        );
        yield* visit(`${site}/`, "Calm Page");
        yield* pickFolder(app, folder);
        yield* manageExtensions;
        yield* step((window) =>
          window.getByRole("button", { name: "Load unpacked" }).click({ timeout: STEP }),
        );

        // Its worker threw as it started: the card says so, with the count.
        const card = (window: Page) =>
          window.getByRole("listitem").filter({ hasText: "Error Tools" });
        yield* step((window) =>
          card(window).getByRole("button", { name: "1 error" }).waitFor({ timeout: STEP }),
        );

        // Its own page asks its worker twice: the error it logs is one, counted twice.
        yield* step((window) =>
          card(window).getByRole("button", { name: "Options" }).click({ timeout: STEP }),
        );
        const own = `chrome-extension://${id}/page.html`;
        const ask = until(
          inPage(app, own, "chrome.runtime.sendMessage('again')"),
          (answer) => answer === "logged",
        );
        yield* ask;
        yield* ask;
        yield* step(async (window) => {
          await window.getByRole("tab", { name: "Extensions" }).click({ timeout: STEP });
          await card(window).getByRole("button", { name: "2 errors" }).click({ timeout: STEP });
          await window
            .getByRole("heading", { name: "Errors in Error Tools" })
            .waitFor({ timeout: STEP });
        });
        const rows = (window: Page) => window.getByRole("listitem");
        yield* step(async (window) => {
          const asked = rows(window).filter({ hasText: "Error Tools was asked again" });
          await asked.getByText("2 times").waitFor({ timeout: STEP });
          await asked.getByText("In its service worker").waitFor({ timeout: STEP });
          await rows(window)
            .filter({ hasText: "Uncaught Error: Error Tools could not start" })
            .waitFor({ timeout: STEP });
          // The latest first.
          assert.include(await rows(window).first().innerText(), "Error Tools was asked again");
        });

        // One cleared, then the rest.
        yield* step(async (window) => {
          await rows(window)
            .first()
            .getByRole("button", { name: "Clear this error" })
            .click({ timeout: STEP });
          await rows(window)
            .filter({ hasText: "Error Tools was asked again" })
            .waitFor({ state: "detached", timeout: STEP });
          await window.getByRole("button", { name: "Clear all" }).click({ timeout: STEP });
          await window.getByText("No errors.").waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Back to extensions" }).click({ timeout: STEP });
          await card(window).getByRole("button", { name: "Options" }).waitFor({ timeout: STEP });
          assert.strictEqual(await card(window).getByRole("button", { name: /error/ }).count(), 0);
        });
      }),
    240_000,
  );

  it.effect(
    "gives an extension the browser's tabs and windows, its toolbar button and the page's menu, as Chrome does, and its native host",
    () =>
      Effect.gen(function* () {
        const folder = yield* folderOf("j3-probe-", PROBE);
        const manifest = yield* Schema.decodeEffect(ExtensionManifestJson)(PROBE["manifest.json"]);
        const id = unpackedExtensionIdOf(folder, manifest, process.platform === "win32");
        const own = `chrome-extension://${id}/page.html`;
        // The tab it opens has a title of its own: closed, it is drawn closing a while, by its name.
        const site = yield* fakeSite((path) =>
          path === "/second"
            ? "<!doctype html><title>Second Harbor</title><h1>Second Harbor</h1>"
            : "<!doctype html><title>Quiet Harbor</title><h1>Quiet Harbor</h1>",
        );
        const { app, profile, until, step, visit, manageExtensions } = yield* openedBrowser(
          "probe-bot",
          [],
        );
        yield* visit(`${site}/`, "Quiet Harbor");

        // The probe's host, where Chrome looks for the person's.
        yield* registeredEchoHost(profile, id);

        // Loaded unpacked, its button shown in the toolbar, its own page opened.
        yield* pickingFolder(app, folder);
        yield* manageExtensions;
        yield* step(async (window) => {
          await window.getByRole("button", { name: "Load unpacked" }).click({ timeout: STEP });
          const probe = window.getByRole("listitem").filter({ hasText: "Probe" });
          await probe.getByRole("switch", { name: "Show in the toolbar" }).click({ timeout: STEP });
          await probe.getByRole("button", { name: "Options" }).click({ timeout: STEP });
          await window.getByRole("tab", { name: "Probe page" }).waitFor({ timeout: STEP });
        });
        const ask = (code: string) => until(inPage(app, own, code), (answer) => answer !== "");
        const seen = seenIn(app, own);
        const heard = (what: string, tab: number | null, url: string | null) =>
          until(seen, (all) =>
            all.some((each) => each.what === what && each.tab === tab && each.url === url),
          );

        // Chrome's names: `browser` is `chrome`, and a tab's id and index have their "none".
        assert.strictEqual(
          yield* ask(
            "JSON.stringify([browser === chrome, chrome.tabs.TAB_ID_NONE, chrome.tabs.TAB_INDEX_NONE])",
          ),
          "[true,-1,-1]",
        );

        // Its own tab is the window's active one, in the window it is in; the site's tab is
        // there, with its title.
        const Tabs = Schema.fromJsonString(
          Schema.Struct({
            mine: Schema.Int,
            inWindow: Schema.Boolean,
            site: Schema.Int,
            title: Schema.String,
          }),
        );
        const tabs = yield* ask(`(async () => {
          const [mine] = await chrome.tabs.query({ active: true, currentWindow: true });
          const window = await chrome.windows.getCurrent({ populate: true });
          const site = (await chrome.tabs.query({})).find((tab) => tab.url?.startsWith(${JSON.stringify(site)}));
          return JSON.stringify({
            mine: mine.url === ${JSON.stringify(own)} ? mine.id : -1,
            inWindow: window.tabs.some((tab) => tab.id === mine.id) && mine.windowId === window.id,
            site: site?.id ?? -1,
            title: site?.title ?? "",
          });
        })()`).pipe(Effect.flatMap(Schema.decodeEffect(Tabs)));
        assert.deepStrictEqual(
          { ...tabs, mine: tabs.mine > 0, site: tabs.site > 0 },
          {
            mine: true,
            inWindow: true,
            site: true,
            title: "Quiet Harbor",
          },
        );

        // A tab it opens is told to it as made, committed and loaded, and closed, as removed.
        const second = `${site}/second`;
        const made = Number(
          yield* ask(
            `chrome.tabs.create({ url: ${JSON.stringify(second)}, active: false }).then((tab) => String(tab.id))`,
          ),
        );
        yield* heard("created", made, null);
        yield* heard("committed", made, second);
        yield* heard("complete", made, second);
        // One it asks to keep from sleeping is told so, until it says otherwise.
        const discardable = (may: boolean) =>
          ask(
            `chrome.tabs.update(${made}, { autoDiscardable: ${may} }).then((tab) => String(tab.autoDiscardable))`,
          );
        assert.strictEqual(yield* discardable(false), "false");
        yield* heard("kept awake", made, null);
        assert.strictEqual(yield* discardable(true), "true");
        yield* ask(`chrome.tabs.remove(${made}).then(() => "closed")`);
        yield* heard("removed", made, null);

        // Its badge shows on its button; its button, pressed from the extensions menu, tells it
        // the tab in front.
        yield* ask(`chrome.action.setBadgeText({ text: "7" }).then(() => "set")`);
        yield* until(
          step((window) =>
            window.getByRole("button", { name: "Probe", exact: true }).innerText({ timeout: STEP }),
          ),
          (text) => text.trim() === "7",
        );
        yield* step(async (window) => {
          await window.getByRole("button", { name: "Extensions" }).click({ timeout: STEP });
          await window.getByRole("menuitem", { name: "Probe" }).click({ timeout: STEP });
        });
        yield* heard("action", tabs.mine, own);

        // Its item in the site's menu, picked, tells it the page and the tab.
        yield* step((window) =>
          window.getByRole("tab", { name: "Quiet Harbor" }).click({ timeout: STEP }),
        );
        yield* Effect.promise(() =>
          app.evaluate(({ webContents }, site) => {
            const contents = webContents
              .getAllWebContents()
              .find((each) => each.getURL().startsWith(site));
            for (const type of ["mouseDown", "mouseUp"] as const)
              contents?.sendInputEvent({ type, x: 320, y: 320, button: "right", clickCount: 1 });
          }, site),
        );
        yield* step((window) =>
          window.getByRole("menuitem", { name: "Probe this page" }).click({ timeout: STEP }),
        );
        yield* heard("menu probe-page", tabs.site, `${site}/`);

        // Its native host answers, once and on a port, and knows which extension started it.
        const answer = JSON.stringify({
          echo: { hello: "harbor" },
          origin: `chrome-extension://${id}/`,
        });
        assert.strictEqual(
          yield* ask(
            `chrome.runtime.sendNativeMessage(${JSON.stringify(ECHO_HOST)}, { hello: "harbor" }).then(JSON.stringify, (cause) => "failed " + cause.message)`,
          ),
          answer,
        );
        assert.strictEqual(
          yield* ask(`new Promise((resolve) => {
            const port = chrome.runtime.connectNative(${JSON.stringify(ECHO_HOST)});
            port.onMessage.addListener((message) => {
              resolve(JSON.stringify(message));
              port.disconnect();
            });
            port.onDisconnect.addListener(() => resolve("disconnected " + chrome.runtime.lastError?.message));
            port.postMessage({ hello: "harbor" });
          })`),
          answer,
        );
      }),
    240_000,
  );

  it.effect(
    "gives an extension the browser's tab groups, a side panel beside the tab and its shortcut, as Chrome does",
    () =>
      Effect.gen(function* () {
        const folder = yield* folderOf("j3-panel-", PANEL);
        const manifest = yield* Schema.decodeEffect(ExtensionManifestJson)(PANEL["manifest.json"]);
        const id = unpackedExtensionIdOf(folder, manifest, process.platform === "win32");
        const own = `chrome-extension://${id}/page.html`;
        const panel = `chrome-extension://${id}/panel.html`;
        const site = yield* fakeSite(
          "<!doctype html><title>Quiet Harbor</title><h1>Quiet Harbor</h1>",
        );
        const { app, until, step, visit, manageExtensions } = yield* openedBrowser("panel-bot", []);
        yield* visit(`${site}/`, "Quiet Harbor");
        yield* pickingFolder(app, folder);
        yield* manageExtensions;
        yield* step(async (window) => {
          await window.getByRole("button", { name: "Load unpacked" }).click({ timeout: STEP });
          const item = window.getByRole("listitem").filter({ hasText: "Harbor Panel" });
          await item.getByRole("switch", { name: "Show in the toolbar" }).click({ timeout: STEP });
          await item.getByRole("button", { name: "Options" }).click({ timeout: STEP });
          await window.getByRole("tab", { name: "Panel page" }).waitFor({ timeout: STEP });
        });
        const ask = (code: string) => until(inPage(app, own, code), (answer) => answer !== "");
        const seen = seenIn(app, own);
        const heard = (what: string, tab: number | null, url: string | null) =>
          until(seen, (all) =>
            all.some((each) => each.what === what && each.tab === tab && each.url === url),
          );
        yield* heard("ready", null, null);

        // Two of the site's tabs, grouped and named: the strip shows the group, in Chrome's
        // blue, and the extension hears it made and changed.
        const made = (path: string) =>
          ask(
            `chrome.tabs.create({ url: ${JSON.stringify(`${site}/${path}`)}, active: false }).then((tab) => String(tab.id))`,
          ).pipe(Effect.map(Number));
        const first = yield* made("first");
        const second = yield* made("second");
        const group = Number(
          yield* ask(`chrome.tabs.group({ tabIds: [${first}, ${second}] }).then(String)`),
        );
        yield* heard("group created", group, null);
        yield* ask(
          `chrome.tabGroups.update(${group}, { title: "Harbor", color: "blue" }).then(() => "named")`,
        );
        yield* heard("group blue Harbor", group, null);
        yield* step((window) =>
          window.getByRole("button", { name: /^Harbor · / }).waitFor({ timeout: STEP }),
        );
        assert.strictEqual(
          yield* ask(`(async () => {
            const tabs = await Promise.all([chrome.tabs.get(${first}), chrome.tabs.get(${second})]);
            const found = await chrome.tabGroups.query({ title: "Harbor" });
            return JSON.stringify([tabs.map((tab) => tab.groupId === ${group}), found.map((each) => each.id === ${group})]);
          })()`),
          "[[true,true],[true]]",
        );

        // Moved first of its window, its tabs lead the strip; ungrouped, it is gone.
        yield* ask(`chrome.tabGroups.move(${group}, { index: 0 }).then(() => "moved")`);
        yield* heard("group moved", group, null);
        assert.strictEqual(
          yield* ask(`chrome.tabs.get(${first}).then((tab) => String(tab.index))`),
          "0",
        );
        yield* ask(`chrome.tabs.ungroup([${first}, ${second}]).then(() => "ungrouped")`);
        yield* heard("group removed", group, null);

        // Its panel opens only for the person: asked without a press, it is refused, as in Chrome.
        assert.strictEqual(
          yield* ask(
            `chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT }).then(() => "opened", (cause) => cause.message)`,
          ),
          "`sidePanel.open()` may only be called in response to a user gesture.",
        );

        // A press of its button opens its panel beside the tab, named in the panel's header, and
        // its page there finds its window's tab in front; the header's close button closes it.
        yield* step((window) =>
          window
            .getByRole("button", { name: "Harbor Panel", exact: true })
            .click({ timeout: STEP }),
        );
        yield* heard("panel opened", null, "panel.html");
        yield* until(popupText(app, panel), (text) => text.includes("Harbor panel here"));
        yield* step((window) =>
          window
            .getByRole("complementary", { name: "Side panel" })
            .getByRole("button", { name: "Choose a side panel" })
            .filter({ hasText: "Harbor Panel" })
            .waitFor({ timeout: STEP }),
        );
        assert.strictEqual(
          yield* until(
            inPage(
              app,
              panel,
              `chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => tab?.url ?? "")`,
            ),
            (answer) => answer !== "",
          ),
          own,
        );
        yield* step((window) =>
          window.getByRole("button", { name: "Close side panel" }).click({ timeout: STEP }),
        );
        yield* heard("panel closed", null, "panel.html");
        yield* until(popupText(app, panel), (text) => text === "");

        // A press on its own page is the person's: in the seconds after it, the page opens its
        // panel itself.
        yield* Effect.promise(() =>
          app.evaluate(({ webContents }, own) => {
            const contents = webContents.getAllWebContents().find((each) => each.getURL() === own);
            for (const type of ["mouseDown", "mouseUp"] as const)
              contents?.sendInputEvent({ type, x: 20, y: 20, button: "left", clickCount: 1 });
          }, own),
        );
        yield* until(
          inPage(
            app,
            own,
            `chrome.sidePanel.open({ windowId: chrome.windows.WINDOW_ID_CURRENT }).then(() => "opened", (cause) => cause.message)`,
          ),
          (answer) => answer === "opened",
        );
        yield* until(popupText(app, panel), (text) => text.includes("Harbor panel here"));
        yield* step((window) =>
          window.getByRole("button", { name: "Close side panel" }).click({ timeout: STEP }),
        );
        yield* until(popupText(app, panel), (text) => text === "");

        // Its command has the key it suggests, as the system writes it, after its button's, which
        // has none; the key pressed in the tab in front tells the extension, with that tab, which
        // opens its panel from there.
        assert.strictEqual(
          yield* ask(
            `chrome.commands.getAll().then((all) => JSON.stringify(all.map((each) => [each.name, each.shortcut])))`,
          ),
          JSON.stringify([
            ["_execute_action", ""],
            ["open-panel", process.platform === "darwin" ? "⌥⇧P" : "Alt+Shift+P"],
          ]),
        );
        const front = Number(
          yield* ask(
            `chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => String(tab.id))`,
          ),
        );
        yield* Effect.promise(() =>
          app.evaluate(({ webContents }, own) => {
            const contents = webContents.getAllWebContents().find((each) => each.getURL() === own);
            for (const type of ["keyDown", "keyUp"] as const)
              contents?.sendInputEvent({ type, keyCode: "P", modifiers: ["alt", "shift"] });
          }, own),
        );
        yield* heard("command open-panel", front, own);
        yield* until(popupText(app, panel), (text) => text.includes("Harbor panel here"));
      }),
    240_000,
  );

  it.effect(
    "gives an extension the person's bookmarks from the server, their history and downloads, and Clear browsing data's, as Chrome does",
    () =>
      Effect.gen(function* () {
        const folder = yield* folderOf("j3-library-", LIBRARY);
        const manifest = yield* Schema.decodeEffect(ExtensionManifestJson)(
          LIBRARY["manifest.json"],
        );
        const id = unpackedExtensionIdOf(folder, manifest, process.platform === "win32");
        const own = `chrome-extension://${id}/page.html`;
        const site = yield* fakeSite((path) =>
          path === "/tides.txt"
            ? { type: "text/plain", body: "High tide at noon." }
            : "<!doctype html><title>Quiet Harbor</title><h1>Quiet Harbor</h1>",
        );
        const { app, profile, until, step, visit, manageExtensions } = yield* openedBrowser(
          "library-bot",
          [],
        );
        const path = yield* Path.Path;
        const downloads = path.join(profile, "downloads");
        yield* Effect.promise(() =>
          app.evaluate(({ app }, folder) => {
            // The person's downloads stay in the check's own profile.
            app.setPath("downloads", folder);
          }, downloads),
        );
        yield* pickingFolder(app, folder);
        yield* manageExtensions;
        yield* step(async (window) => {
          await window.getByRole("button", { name: "Load unpacked" }).click({ timeout: STEP });
          const item = window.getByRole("listitem").filter({ hasText: "Harbor Library" });
          await item.getByRole("button", { name: "Options" }).click({ timeout: STEP });
          await window.getByRole("tab", { name: "Library page" }).waitFor({ timeout: STEP });
        });
        const ask = (code: string) => until(inPage(app, own, code), (answer) => answer !== "");
        const seen = seenIn(app, own);
        const heard = (what: string, url: string | null) =>
          until(seen, (all) => all.some((each) => each.what === what && each.url === url));
        yield* heard("ready", null);

        // The person's visit is heard, and found. It is made in a new tab: the extension's page
        // stays open, where what it heard is read.
        const page = `${site}/`;
        yield* step(async (window) => {
          await window
            .getByRole("button", { name: "New tab", exact: true })
            .first()
            .click({ timeout: STEP });
          await window
            .getByRole("tab", { name: "New tab", exact: true, selected: true })
            .waitFor({ timeout: STEP });
        });
        yield* visit(page, "Quiet Harbor");
        yield* heard("visited", page);
        assert.strictEqual(
          yield* ask(
            `chrome.history.search({ text: "Quiet Harbor" }).then((found) => found.map((item) => item.url).join(" ") || "none")`,
          ),
          page,
        );

        // The bookmarks are the server's: the bar and the other bookmarks as Chrome numbers them,
        // one the extension adds is kept there, and one added on the server is heard.
        assert.strictEqual(
          yield* ask(
            `chrome.bookmarks.getTree().then(([root]) => root.children.map((node) => node.id + " " + node.folderType).join(", "))`,
          ),
          "1 bookmarks-bar, 2 other",
        );
        const harbor = yield* ask(
          `chrome.bookmarks.create({ parentId: "1", title: "Quiet Harbor", url: ${JSON.stringify(page)} }).then((node) => node.id)`,
        );
        yield* heard("bookmark created Quiet Harbor", page);
        const bookmarks = yield* Server.Bookmarks;
        const saved = (yield* bookmarks.library).bookmarks.find((each) => each.id === harbor);
        assert.strictEqual(saved?.parent, BOOKMARKS_BAR);
        assert.strictEqual(saved?._tag === "link" ? saved.url : null, page);
        yield* bookmarks.add({
          commandId: CommandId.make("library-tides"),
          parent: OTHER_BOOKMARKS,
          bookmark: { _tag: "link", title: "Tide tables", url: `${site}/tides.txt` },
        });
        yield* heard("bookmark created Tide tables", `${site}/tides.txt`);
        yield* ask(
          `chrome.bookmarks.update(${JSON.stringify(harbor)}, { title: "Harbor" }).then((node) => node.title)`,
        );
        yield* heard("bookmark changed Harbor", page);
        yield* ask(
          `chrome.bookmarks.move(${JSON.stringify(harbor)}, { parentId: "2", index: 0 }).then((node) => node.parentId)`,
        );
        yield* heard("bookmark moved 1 2 0", null);
        assert.strictEqual(
          yield* ask(
            `chrome.bookmarks.remove("1").then(() => "removed", (cause) => cause.message)`,
          ),
          "Can't modify the root bookmark folders.",
        );
        yield* ask(`chrome.bookmarks.remove(${JSON.stringify(harbor)}).then(() => "removed")`);
        yield* heard("bookmark removed Harbor", page);
        assert.isFalse((yield* bookmarks.library).bookmarks.some((each) => each.id === harbor));

        // A download it begins goes where the person's go, in the folder it names, and is
        // heard through to its end; taken off the list, its file stays.
        const download = yield* ask(
          `chrome.downloads.download({ url: ${JSON.stringify(`${site}/tides.txt`)}, filename: "harbor/tides.txt" }).then(String)`,
        );
        yield* heard("download created", `${site}/tides.txt`);
        yield* heard("download complete", null);
        const found = yield* ask(
          `chrome.downloads.search({ id: ${download} }).then(([item]) => JSON.stringify([item.filename, item.state, item.exists, item.byExtensionName]))`,
        );
        const file = path.join(downloads, "harbor", "tides.txt");
        assert.strictEqual(found, JSON.stringify([file, "complete", true, "Harbor Library"]));
        const fs = yield* FileSystem.FileSystem;
        assert.strictEqual(yield* fs.readFileString(file), "High tide at noon.");
        yield* ask(`chrome.downloads.erase({ id: ${download} }).then(String)`);
        yield* heard("download erased", null);
        assert.isTrue(yield* fs.exists(file));

        // Clear browsing data's history, as the person's own: a filter by site is refused for it,
        // as Chrome refuses one, and the whole history goes; the cookies are not the extension's.
        assert.strictEqual(
          yield* ask(
            `chrome.browsingData.removeHistory({ origins: [${JSON.stringify(site)}] }).then(() => "removed", (cause) => cause.message)`,
          ),
          "At least one data type doesn't support filtering by origin.",
        );
        assert.strictEqual(
          yield* ask(
            `chrome.browsingData.settings().then((settings) => JSON.stringify([settings.dataRemovalPermitted.history, settings.dataRemovalPermitted.cookies]))`,
          ),
          "[true,false]",
        );
        yield* ask(`chrome.browsingData.removeHistory({}).then(() => "removed")`);
        yield* heard("visits removed true", null);
        assert.strictEqual(
          yield* ask(`chrome.history.search({ text: "" }).then((found) => String(found.length))`),
          "0",
        );
      }),
    240_000,
  );
  it.effect(
    "runs an extension on all sites, then on the sites the person names, and on none they block, keeping its id and storage",
    () =>
      Effect.gen(function* () {
        const { folder, id } = yield* extensionFolder("j3-site-tools-", SITE_TOOLS);
        const site = yield* fakeSite(
          (path) => `<!doctype html><title>${path.slice(1)}</title><h1>${path.slice(1)}</h1>`,
        );
        const port = new URL(site).port;
        const { app, until, step, visit, manageExtensions } = yield* openedBrowser("sites-bot", [
          // Two sites, both on the fake one; the browser's DNS never leaves the machine.
          "--host-resolver-rules=MAP harbor.example 127.0.0.1, MAP cove.example 127.0.0.1",
        ]);
        const harbor = (page: string) => `http://harbor.example:${port}/${page}`;
        const cove = (page: string) => `http://cove.example:${port}/${page}`;
        /** Visits `page` on both sites, in a new tab, and answers whether the script ran on each. */
        const onBoth = (page: string) =>
          Effect.gen(function* () {
            yield* step(async (window) => {
              await window
                .getByRole("button", { name: "New tab", exact: true })
                .first()
                .click({ timeout: STEP });
              await window
                .getByRole("tab", { name: "New tab", exact: true, selected: true })
                .waitFor({ timeout: STEP });
            });
            yield* visit(harbor(page), page);
            const onHarbor = yield* until(marked(app, harbor(page)), (answer) => answer !== "");
            yield* visit(cove(`${page}-cove`), `${page}-cove`);
            const onCove = yield* until(
              marked(app, cove(`${page}-cove`)),
              (answer) => answer !== "",
            );
            return `${onHarbor} ${onCove}`;
          });
        const toExtensions = step((window) =>
          window.getByRole("tab", { name: "Extensions" }).click({ timeout: STEP }),
        );
        const card = (window: Page) =>
          window.getByRole("listitem").filter({ hasText: "Site Tools" });
        const own = `chrome-extension://${id}/page.html`;
        const ownPage = step(async (window) => {
          await card(window).getByRole("button", { name: "Options" }).click({ timeout: STEP });
          await window
            .getByRole("tab", { name: "Site Tools page", selected: true })
            .waitFor({ timeout: STEP });
        });
        const ask = (code: string) => until(inNewest(app, own, code), (answer) => answer !== "");

        // Loaded, it runs on every site it asks for, and keeps something of its own.
        yield* pickFolder(app, folder);
        yield* manageExtensions;
        yield* step((window) =>
          window.getByRole("button", { name: "Load unpacked" }).click({ timeout: STEP }),
        );
        yield* ownPage;
        assert.strictEqual(
          yield* ask(`chrome.storage.local.set({ kept: "yes" }).then(() => "set")`),
          "set",
        );
        assert.strictEqual(yield* onBoth("all"), "ran ran");

        // Its sync storage is an area of its own, beside its local one, and each of its contexts
        // hears a change of either with the area's name: the script in the cove tab left open,
        // and its worker. A script that runs after finds what was kept in sync.
        const heardThere = inPage(app, cove("all-cove"), "document.documentElement.dataset.heard");
        yield* toExtensions;
        yield* ownPage;
        assert.strictEqual(
          yield* ask(
            `chrome.storage.local.set({ shade: "sand" }).then(() => chrome.storage.sync.set({ shade: "teal" })).then(() => "set")`,
          ),
          "set",
        );
        assert.strictEqual(
          yield* ask(
            `Promise.all([chrome.storage.local.get("shade"), chrome.storage.sync.get(null), chrome.storage.local.getKeys()]).then(([local, sync, keys]) => [local.shade, JSON.stringify(sync), keys.join()].join(" "))`,
          ),
          'sand {"shade":"teal"} kept,shade',
        );
        yield* until(heardThere, (heard) => heard === "local sand;sync teal;");
        yield* until(
          ask(`chrome.storage.session.get("heard").then(({ heard = [] }) => heard.join(" "))`),
          (heard) => heard === "local sync",
        );
        assert.strictEqual(
          yield* ask(
            `chrome.storage.local.clear().then(() => Promise.all([chrome.storage.local.getKeys(), chrome.storage.sync.get("shade")])).then(([keys, sync]) => keys.length + " " + sync.shade)`,
          ),
          "0 teal",
        );
        yield* ask(`chrome.storage.local.set({ kept: "yes" }).then(() => "set")`);
        assert.strictEqual(
          yield* ask(
            `chrome.storage.sync.set({ big: "x".repeat(chrome.storage.sync.QUOTA_BYTES_PER_ITEM) }).then(() => "set", (cause) => cause.message)`,
          ),
          "Resource::kQuotaBytesPerItem quota exceeded",
        );
        assert.strictEqual(
          yield* ask(
            `chrome.storage.managed.set({ shade: "red" }).then(() => "set", (cause) => cause.message)`,
          ),
          "This is a read-only store.",
        );
        assert.strictEqual(yield* onBoth("synced"), "ran ran");
        assert.strictEqual(
          yield* until(
            inPage(app, cove("synced-cove"), `document.documentElement.dataset.shade ?? ""`),
            (shade) => shade !== "",
          ),
          "teal",
        );

        // On specific sites, harbor alone: it runs there, not on cove, whose menu says so.
        yield* toExtensions;
        yield* step(async (window) => {
          await card(window).getByRole("button", { name: "Details" }).click({ timeout: STEP });
          await window.getByRole("radio", { name: "On click" }).waitFor({ timeout: STEP });
          assert.isTrue(await window.getByRole("radio", { name: "On click" }).isDisabled());
          await window.getByRole("radio", { name: "On specific sites" }).click({ timeout: STEP });
          await window.getByRole("textbox", { name: "Site" }).fill("harbor.example");
          await window.getByRole("button", { name: "Add", exact: true }).click({ timeout: STEP });
          await window.getByText("harbor.example", { exact: true }).waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Back to extensions" }).click({ timeout: STEP });
        });
        assert.strictEqual(yield* onBoth("specific"), "ran none");
        yield* step(async (window) => {
          await window.getByRole("button", { name: "Extensions" }).click({ timeout: STEP });
          await window
            .getByRole("menuitem", { name: /Site Tools.*Can’t read or change this site/ })
            .waitFor({ timeout: STEP });
          await window.keyboard.press("Escape");
        });

        // Its id and what it kept are the same: the person's choice changed its copy, not it.
        yield* toExtensions;
        yield* ownPage;
        assert.strictEqual(yield* ask("chrome.runtime.id"), id);
        assert.strictEqual(
          yield* ask(
            `Promise.all([chrome.storage.local.get("kept"), chrome.storage.sync.get("shade")]).then(([local, sync]) => (local.kept ?? "lost") + " " + (sync.shade ?? "lost"))`,
          ),
          "yes teal",
        );

        // On all sites again, with cove among the sites no extension is allowed on: harbor alone.
        yield* toExtensions;
        yield* step(async (window) => {
          await card(window).getByRole("button", { name: "Details" }).click({ timeout: STEP });
          await window.getByRole("radio", { name: "On all sites" }).click({ timeout: STEP });
          await window.getByRole("button", { name: "Back to extensions" }).click({ timeout: STEP });
          await window.getByRole("button", { name: "Site permissions" }).click({ timeout: STEP });
          await window.getByRole("textbox", { name: "Site" }).fill("cove.example");
          await window.getByRole("button", { name: "Add", exact: true }).click({ timeout: STEP });
          await window.getByText("cove.example", { exact: true }).waitFor({ timeout: STEP });
          await window.getByRole("button", { name: "Back to extensions" }).click({ timeout: STEP });
        });
        assert.strictEqual(yield* onBoth("blocked"), "ran none");
      }),
    240_000,
  );
});
