// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import { app, BrowserWindow } from "electron";

// A bot app's document as Chromium draws it, alone: Electron on this file, the page at
// `J3_CHECK_PAGE` in a sandboxed window that is never shown, its profile in `J3_CHECK_PROFILE`.
// It tells, as one JSON object on stdout, the colors and type the page and each element with an
// id take (botAppControls.test.ts).

const page = process.env["J3_CHECK_PAGE"];
const profile = process.env["J3_CHECK_PROFILE"];
if (page === undefined || profile === undefined)
  throw new Error("The app check gave no page or profile.");
app.setPath("userData", profile);
app.on("window-all-closed", () => undefined);

const READ = `JSON.stringify(Object.fromEntries(
  [document.body, ...document.querySelectorAll("[id]")].map((element) => {
    const style = getComputedStyle(element);
    return [element.id || "body", {
      color: style.color,
      background: style.backgroundColor,
      border: style.borderTopColor,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      placeholder: getComputedStyle(element, "::placeholder").color,
    }];
  }),
))`;

const program = Effect.gen(function* () {
  yield* Effect.promise(() => app.whenReady());
  const window = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  yield* Effect.promise(() => window.loadFile(page));
  const told: unknown = yield* Effect.promise(() => window.webContents.executeJavaScript(READ));
  process.stdout.write(`${String(told)}\n`);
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
