# 0167: The browser's bubbles lie over the live page in views of their own

**Status:** Accepted for 0.26.

## Context

The desktop app's browser drew everything of its own in its window's page, and a tab's page is a view laid over that page ([0142](0142-the-desktops-browser-has-windows-each-with-its-own-tabs.md)), so nothing of the window's page can lie over a live tab. What had to sit over the page took one of two forms: a strip under the toolbar that pushed the page down (the find bar, a site's prompts), or a menu, for which the tab's view hides and a still of the page shows in its place. Neither is what Chrome does. Its find box, its zoom bubble, a site's permission prompt and the "Press Esc to exit full screen" line float over the page, which stays live under them: it scrolls to what is found, zooms as the person zooms, keeps playing a video in full screen. A strip makes the whole page jump as it comes and goes. A still freezes the page, which is wrong for a box the person keeps open while reading.

## Decision

**Each of the browser's bubbles (find, zoom, a site's prompt, the full screen line) is a view of its own, laid over the tab's view in the browser's window, and drawn by the window's page as a window of its own document. The page under it stays live.**

- **The window's page opens each bubble.** It calls `window.open("", "j3-bubble-<name>")`, and the main process's `setWindowOpenHandler` turns that one name into a transparent `WebContentsView`, created by Electron for the child window (`createWindow`, **Read** in Electron's `lib/browser/guest-window-manager.ts` at main). A same-origin `about:blank` child stays in its opener's process and is scripted by it directly (**Read** in Electron's `docs/api/window-open.md` at main). The page draws into it with a React portal and copies its own style sheets and root attributes (theme, language, direction) into it, so a bubble has the page's state, words and look, and no other page is loaded.
- **The page places it.** It sends each bubble's box, in its own CSS pixels, with room for the shadow (`placeBubble`); the main process scales the box by the window's zoom, shows the view, raises it above the tab's after every tab change, and gives it the keys when the page asks. A bubble the page puts away is hidden, not closed, so it opens again at once.
- **Under a menu, it is drawn in the page.** While something of the window's page lies over the tab (a menu, the site's info, a dialog) the tab shows as a still, and the bubble is drawn in the window's page instead, under that menu, so the menu stays on top.
- **The keys are the browser's in a bubble too.** Its window is the page's own: the browser's shortcuts are heard there as in the page, so `F3`, `Ctrl+G` and the zoom keys work with the find box or the zoom bubble focused.
- **What stays a strip.** Strips stay for what is not one of these four, as a login, an address or a card to save, and a passkey a site asks for.

## Costs

- **Each bubble is one more view.** It is created on first use and kept, hidden, until the window's page reloads. It loads nothing, and runs in the page's process.
- **Style sheets are copied.** The page's sheets are mirrored into each bubble as they change; a sheet that loads late shows the bubble a frame late. A bubble opened before its sheets have loaded waits for them.
- **No floating exit button in F11.** Chrome on Windows and Linux shows an × at the top edge of the screen when the pointer reaches it in full screen. The pointer over a tab's view is the tab's, and the window's page does not hear it, so following it would mean polling the pointer; it is left out. `F11` and `Esc` leave as they always have.
- **No "Press and hold Esc" line.** Chrome shows it when a page locks the keyboard (`navigator.keyboard.lock()`). No Electron event says a page did so, so the browser cannot tell when to show it.

## Rejected

- **Pushing the page down under a strip.** What the browser did: the page jumps as each one comes and goes, and a strip takes the page's full width for a box that needs a few hundred pixels.
- **A still of the page under the bubble.** As menus do: the page freezes, so finding cannot scroll to the next match, and a video in full screen stops moving behind the line.
- **One view for every bubble.** One transparent view as large as the page would take the page's clicks wherever no bubble is, which Electron gives no way to pass through.
- **A separate page per bubble, loaded from the app's origin.** Each would load the whole client and its state again, and talk to the window's page across processes for every keystroke.
