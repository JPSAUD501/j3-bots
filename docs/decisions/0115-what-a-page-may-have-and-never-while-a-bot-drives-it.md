# 0115: What a page may have, and never while a bot drives it

**Status:** Accepted for 0.17. Replaces the refusal of every permission in the desktop's browser, which [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md) shipped with.

## Context

In 0.16 the desktop's browser refused every permission a page asked for, silently. It granted only writing to the clipboard, full screen and pointer lock inside the view, and the loopback. A page had no camera, microphone or location, could not read the clipboard, and sent no notifications. The person could not make a video call, use a map, or hear from a site they follow. The browser is one the person uses every day ([0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md)), so this was its largest gap after bookmarks.

The same tabs are the bots' ([0112](0112-j3s-browsers-say-what-they-are.md)). A bot drives a tab through its debugger, and it acts on what pages tell it. A page a bot reads could talk it into turning on the camera or the microphone, reading what the person copied, or finding where they are. If the person once allowed that site, a browser that only follows the site's decision would let it.

Electron gives every piece a browser needs, and nothing more (**Read** in Electron 44's `session` documentation):

- a request handler, a check handler, a device handler and a display-media handler;
- the HID, USB and serial chooser events;
- no prompt, and no store of decisions;
- a check answers only yes or no, so a site with no decision reads as `denied`, not `prompt`;
- a page's notification is shown under the app's name and icon, in the page's own words.

## Decision

**A page has what the person decides for its site, while they see its tab. While a bot is on the tab, the page has none of what would let anyone see, hear, locate or reach the person, whatever they decided.**

- **Without asking:** writing to the clipboard, full screen and pointer lock inside the view, the loopback, and the motion sensors, which Chrome gives a site unless the person blocks it.
- **Decided for the site:** the camera, the microphone, the location, notifications, reading the clipboard, MIDI, managing windows on all the displays, and knowing when the person is using the computer (idle detection). The person allows or blocks each for the site's origin, in a strip under the toolbar the first time the site asks. The decision is kept between launches for the shared tabs, and in memory for a private tab. A private tab sends no notifications: the system keeps them. The person changes or takes it back in the site's info, from the address bar, or in the browser's site settings page.
- **Chosen each time:** a screen or a window to share, and a HID, USB or serial device. Nothing is kept for the site, except a device for the rest of the run, in its partition.
- **Kept only while it would be given again.** A page keeps what it was given, a stream, a location it watches, MIDI or a device, until its document goes. When it may no longer have it, the person blocked or reset it or a bot came on, the page is reloaded.
- **Only in sight.** The camera, the microphone, a screen and the location are refused while the tab is not in front of the person, on screen. Nothing is asked then either.
- **Only the page's own origin.** A frame of another site in the page is refused, and is never asked about.
- **Never while a bot is on the tab:**
  - **What is refused.** The camera, the microphone, a screen, the location, the clipboard, MIDI, knowing when the person is using the computer, and every device are refused, even where the person allowed them, and nothing is asked.
  - **When.** "On" is 0112's: from before a bot's first page work until 30 minutes after it last used the tab.
  - **As the bot comes on.** Prompts still waiting are dismissed, and a page holding any of it is reloaded before the bot's first page work. A device chosen earlier is refused while a bot is on any tab with a frame of its site.
  - **What stays.** Notifications go on, since they come named with the site, and so does managing windows, which tells the site about the computer's displays, not the person. The person's decisions stay theirs. The site info says why they do not hold now.
- **Not offered,** where Electron gives no way to do it as Chrome does (**Verified** on Electron 44.10.1 unless marked):
  - **The computer's fonts.** Electron only checks `local-fonts`, and never asks: a site would have no moment to be asked in. It gets no fonts.
  - **Opening and saving files in place** (the File System Access pickers). Electron decides whether a site may read or write a file it was given from the permission check alone, called with no page, which overrides what the person granted (**Read** in Electron 44.0.0, `file_system_access_permission_context.cc`). A file the person picked could not be told from one a site kept from before, nor a bot's tab from theirs. The pickers are off, so the API is truthfully absent, as FedCM is: sites open a file with the file chooser and save it as a download, as in Firefox and Safari. A site's own private files stay.
  - **Blocking pop-ups.** Electron's handler for a new window does not say whether a click opened it, so a pop-up a page opened on its own could not be told from one the person asked for. A page's new window opens as a tab, which keeps its opener.
  - **JavaScript, images and insecure content per site.** Electron sets them for a page's view when it is made, not per site, so a tab could not change them as it moves between sites.
  - **Protocol handlers.** Electron has no `registerProtocolHandler` for a page, and the browser opens no external protocol.
- **A notification is the app's, named with the site.** The app refuses Electron's display of a page's notification. It reads the notification from the page and shows it itself, with the site's host as its title. A page can no longer show its words as the app's.

### Why this

- **The bot rule is about who drives, not which site.** A grant is the person's trust in a site while they use it. A bot on the tab is another party, acting on text the site controls. Refusing by the tab's state, whatever the grant, closes the route from a page's text to the person's camera. The tab says it is under automation all the while anyway (0112), so the site is told the truth: no one there to ask.
- **Asked in the app, not in the page.** The strip is the app's own interface, which a page cannot draw over, click or imitate inside its view. It takes no click for its first 600 ms, so a click meant for the page as the strip appears cannot answer it.
- **Kept per origin, as browsers do.** A grant for `https://example.com` does not reach `http://example.com` or another port.
- **Reloaded, not stopped from inside.** Stopping a page's tracks from inside it runs in the page's world, where the page can replace what the stop calls and keep its camera. Its document is what a page cannot keep, and a browser ends what a document holds only with it.
- **Honest.** Nothing is spoofed or bypassed. A site with no decision reads as `denied`, which is what Electron's check gives. Reading the notification changes nothing in the page. That is what a browser's own presenter does with what the page gave it.

## Alternatives considered

- **Keep refusing everything.** This is safe, but the person cannot use the browser for calls, maps or sites that notify.
- **Trust the person's grant even while a bot drives.** Rejected: it turns a page's words to a bot into the person's camera.
- **Refuse only the tab a bot is acting on this second.** Rejected: a page keeps what it was given. A grant taken between two of a bot's actions stays with the page while the bot reads on.
- **Show notifications through Electron's own presenter.** Rejected: it shows the page's words under the app's name, so a site could pose as the app.
- **Patch `Notification` in the page.** Rejected: the page can detect the patch, and the owner's rule is an honest browser.
- **Stop what a page captures from inside it.** Tried first, through the debugger. Rejected: a page that replaces `MediaStreamTrack.prototype.stop` keeps its camera, and the tab's dot would say it had stopped.
- **A prompt over the page.** Rejected: the page is a view under the app's overlays only as a still. A prompt over it would hide the page the person is deciding about.

## Consequences

- **A tab a bot used.** For half an hour after a bot last used a tab, a video call there gets no camera. The site info says why, and the same site in a new tab works.
- **A site with no decision reads as `denied`.** A site that reads `Notification.permission` or `navigator.permissions` before it asks may think it was refused and not ask. Asking still prompts.
- **A page that held something is reloaded** when a bot comes on or the person takes it back: a call there ends, and what was typed in the page and not saved is lost.
- **What is not shown.**
  - A service worker's notifications are not shown (**Assumed**: there is no page to read them from).
  - The page's own `onclick` on a notification does not run; a click brings its tab in front.
  - The page may hear its notification failed, from the refusal (**Assumed**).
- **Captures.** What a page captures shows on its tab from the grant until the page goes: Electron does not say when a capture ends.
- **Location** may still fail after it is allowed, where Electron has no location provider (**Assumed** on Linux).
- **The rules are one table** (`apps/desktop/src/browser/permissions.ts`), with a unit test of every case. The desktop smoke checks the whole path on a fake page: the prompt, a reload, the site info, a notification, and a bot on the tab, with a page that tries to keep what it holds.
