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

/** How long each step is watched for. */
const STEP = "2 seconds";
const tell = (line: Record<string, unknown>) => process.stdout.write(`${JSON.stringify(line)}\n`);

app.on("window-all-closed", () => undefined);

const program = Effect.gen(function* () {
  yield* Effect.promise(() => app.whenReady());
  const shared = session.fromPartition("persist:popup-check");
  const extension = yield* Effect.promise(() => shared.extensions.loadExtension(folder));
  const window = new BaseWindow({ width: 1000, height: 700, show: true });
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
    right: 960,
    top: 40,
    area: () => {
      const [width = 0, height = 0] = window.getContentSize();
      return { width, height };
    },
    shown: () => tell({ shown: true }),
  });
  window.contentView.addChildView(view);
  const contents = view.webContents;

  tell({ step: "open" });
  yield* Effect.promise(() => contents.loadURL(`chrome-extension://${extension.id}/popup.html`));
  yield* Effect.sleep(STEP);
  // Content grows past the most a popup may take, and goes back.
  tell({ step: "taller" });
  yield* Effect.promise(() =>
    contents.executeJavaScript("document.body.style.minHeight = '1500px'; 0"),
  );
  yield* Effect.sleep(STEP);
  tell({ step: "back" });
  yield* Effect.promise(() => contents.executeJavaScript("document.body.style.minHeight = ''; 0"));
  yield* Effect.sleep(STEP);
  tell({ step: "done" });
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
