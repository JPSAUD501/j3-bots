// SPDX-License-Identifier: AGPL-3.0-or-later
import { colors, fonts } from "@j3-bots/design-tokens";
import { BrowserWindow, type NativeImage, nativeTheme } from "electron";

// "Updating J3 Bots…": a small window the app shows right before it quits to
// install an update (decision 0158), so the seconds the server takes to stop,
// the install and the new version's start do not look like an app that froze
// or vanished. It lives until the app quits, or until an install that failed
// closes it. A page of its own, from a data URL: no script, nothing loaded.

const SIZE = { width: 360, height: 132 };

/** Escapes `text` for HTML. */
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const page = (title: string, hint: string, theme: "light" | "dark") => {
  const background = colors.surface[theme];
  const foreground = colors.foreground[theme];
  const muted = colors["muted-foreground"][theme];
  const track = colors["muted-strong"][theme];
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${escape(title)}</title><style>
html,body{margin:0;height:100%;background:${background};color:${foreground};font-family:${fonts.sans};-webkit-user-select:none;cursor:default}
body{display:flex;align-items:center;gap:16px;padding:0 28px;box-sizing:border-box}
.spin{flex:none;width:22px;height:22px;border-radius:50%;border:2.5px solid ${track};border-top-color:${foreground};animation:turn .9s linear infinite}
@keyframes turn{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.spin{animation-duration:2.4s}}
h1{margin:0;font-size:15px;font-weight:600;line-height:1.35}
p{margin:2px 0 0;font-size:13px;line-height:1.4;color:${muted}}
</style></head><body><div class="spin" role="progressbar" aria-label="${escape(title)}"></div>
<div><h1>${escape(title)}</h1><p>${escape(hint)}</p></div></body></html>`;
};

export interface SplashText {
  readonly title: string;
  readonly hint: string;
}

/** Shows the splash now, centered, without taking focus from where it is; answers a function that closes it. */
export const showSplash = (text: SplashText, icon: NativeImage | null): (() => void) => {
  const theme = nativeTheme.shouldUseDarkColors ? "dark" : "light";
  const splash = new BrowserWindow({
    ...SIZE,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    center: true,
    title: text.title,
    backgroundColor: colors.surface[theme],
    ...(icon === null ? {} : { icon }),
    webPreferences: {
      javascript: false,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  splash.once("ready-to-show", () => {
    if (!splash.isDestroyed()) splash.showInactive();
  });
  // One that does not load stays an empty window of the theme's color: the install goes on.
  void splash
    .loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(page(text.title, text.hint, theme))}`,
    )
    .catch(() => undefined);
  return () => {
    if (!splash.isDestroyed()) splash.destroy();
  };
};
