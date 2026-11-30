// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import { app, BaseWindow, session, WebContentsView } from "electron";
import { fitPopup } from "../src/browser/popupFit.ts";

// An extension's popup as the browser's window opens one (src/browser/extensions.ts), and
// alone: Electron on this file, the extension at `J3_CHECK_EXTENSION` loaded into a session of
// its own, on disk in `J3_CHECK_PROFILE` (Electron loads none into a session in memory), and its
// popup page under a button at the window's top right. No DevTools client is on the popup, as
// none is on the person's: Playwright's, which drives the desktop smoke, stops the size reports
// the popup is fitted by (extensionPopup.test.ts). Its steps, the bounds of the popup each time
// they change and the moment it is shown go to stdout, one JSON object a line.

const folder = process.env["J3_CHECK_EXTENSION"];
const profile = process.env["J3_CHECK_PROFILE"];
if (folder === undefined || profile === undefined)
  throw new Error("The popup check gave no extension or profile.");
app.setPath("userData", profile);

/**
 * The window, small enough for a 1280 × 1024 screen at 150%, as CI's `xvfb-run` gives, and
 * the button's right edge and bottom in it. Each step tells the window's area as it is then: a
 * screen too small for the window makes it smaller, and a frame of its own, drawn where no
 * window manager draws one, takes a row of it once it shows.
 */
const WINDOW = { width: 800, height: 600 };
const BUTTON = { right: 760, top: 40 };
/** How long each step is watched for. */
const STEP = "2 seconds";
const tell = (line: Record<string, unknown>) => process.stdout.write(`${JSON.stringify(line)}\n`);

app.on("window-all-closed", () => undefined);

const program = Effect.gen(function* () {
  yield* Effect.promise(() => app.whenReady());
  const shared = session.fromPartition("persist:popup-check");
  const extension = yield* Effect.promise(() => shared.extensions.loadExtension(folder));
  const window = new BaseWindow({ width: WINDOW.width, height: WINDOW.height, show: true });
  const view = new WebContentsView({
    webPreferences: {
      session: shared,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      enablePreferredSizeMode: true,
    },
  });
  view.on("bounds-changed", () => tell({ bounds: view.getBounds() }));
  fitPopup(view, {
    right: BUTTON.right,
    top: BUTTON.top,
    area: () => {
      const [width = 0, height = 0] = window.getContentSize();
      return { width, height };
    },
    shown: () => tell({ shown: true }),
  });
  window.contentView.addChildView(view);
  const contents = view.webContents;

  const step = (name: string) => {
    const [width = 0, height = 0] = window.getContentSize();
    tell({ step: name, area: { width, height }, button: BUTTON });
  };
  step("open");
  yield* Effect.promise(() => contents.loadURL(`chrome-extension://${extension.id}/popup.html`));
  yield* Effect.sleep(STEP);
  // Content grows past the most a popup may take, and goes back.
  step("taller");
  yield* Effect.promise(() =>
    contents.executeJavaScript("document.body.style.minHeight = '1500px'; 0"),
  );
  yield* Effect.sleep(STEP);
  step("back");
  yield* Effect.promise(() => contents.executeJavaScript("document.body.style.minHeight = ''; 0"));
  yield* Effect.sleep(STEP);
  step("done");
});

Effect.runFork(
  program.pipe(
    Effect.matchCause({
      onSuccess: () => app.exit(0),
      onFailure: (cause) => {
        process.stderr.write(`${String(cause)}\n`);
        app.exit(1);
      },
    }),
  ),
);
