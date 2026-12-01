# 0149: The person's look is one, kept by the server

**Status:** Accepted for 0.23. Amends [0104](0104-a-theme-is-data-two-colors-and-the-person-applies-it.md).

## Context

Up to 0.22.0 each device kept its own look: the web in the browser's local storage, the desktop app in its page's, Android in its own store. The server kept a theme for devices that had not picked one. To the person this read as a look that would not stay: a theme picked on the computer and a phone that still showed Palco, a choice made at one address of the server and gone at another (local storage belongs to an address, so `localhost` and the network name are two browsers to it), and, on Android, a dark look that went back to light.

On the desktop, every window's page shares the app's storage and paints in the kept look from its first frame (**Verified** on Linux under Xvfb, in the development build), but the browser's windows and the apps' took their window's fill only as they opened: one opened before a change kept the old fill, which shows as the window resizes or shows again. And a page whose script loaded while another window changed the look, after its first paint, kept the look it painted until the next change: it read the new one without drawing it.

On Android the last symptom was a defect of its own. The app applied the person's light or dark once, as its JavaScript started, through AppCompat's night mode. `expo-system-ui` sets that mode back to the manifest's style each time the main activity is created (`SystemUIReactActivityLifecycleListener.onCreate`, **Read** in `expo-system-ui` 58.0.7), and the app's style is `automatic`, "follow the system". When Back closed the activity and the app came back in a new one, its JavaScript still running, nothing set the choice again, and the app followed the system: light on a light phone, whatever the person chose.

## Decision

**The person has one look, light, dark or the system's and a theme, kept by the server from the first pick they make on 0.23.0. Every device and address shows it, and follows a pick made on any of them live. Until that first pick each device keeps the choice it had, so updating changes no device's look. A device keeps the last look it showed to paint its first frame in it. It ships in 0.23.0.**

- **On the server.** The settings row keeps the person's theme (`theme`) and appearance (`appearance`), both added by migration 0093 and null until the person picks each: null is "not picked yet", never a choice. `theme.setDefault` picks the theme, and sets `default_theme` with it, the theme a device with no pick of its own shows; `theme.setAppearance` picks the appearance; each is taken once per command id. The library that `themes.subscribe` streams carries `theme` and `appearance`, null until picked; a server that sends the keys keeps the look, and a client may call `theme.setAppearance` on it. A deleted theme in use puts Palco back.
- **On a device.** `j3.themes.look` in `@j3-bots/client-runtime` is the look to show: the server's, with a pick made on this device shown at once, before the server has it, and kept while the device is offline, until a library shows it. A pick the server refuses goes back to the server's look. Where the server's theme or appearance is null, the device shows its own: the theme it picked (`j3:theme`), else `default_theme`, and the appearance it kept (`j3:appearance`), which it neither clears nor rewrites. A pick on a device is kept there too. The device keeps what it last showed (the web in local storage, read by `index.html` before the first paint; Android in its own store), and shows it until the library arrives.
- **Android keeps the choice past the activity.** The app's night-mode module (`modules/app-night-mode`) keeps the choice it was last told, and each time the main activity comes to the front sets AppCompat's night mode to it, before React Native reads the theme, then has React Native read it.
- **Every desktop window follows the fill.** The browser's windows and the apps' follow the look's fill as it changes, as the main window and quick access did, and every page draws the look it reads as its script loads.
- **Existing installs.** The person's look starts not picked, so every device keeps the theme and the appearance it had, and a device with no theme of its own shows the server's default, as before. A device's own earlier pick is not uploaded, so no device overwrites another's on update: the first pick on any device is the look everywhere.
- **Older peers.** The library's `theme` and `appearance` are optional. A client of 0.23.0 against an older server keeps its theme and light or dark in the device, as before. An older client against a 0.23.0 server keeps its own picks; picking the default there picks the person's theme, which every device of 0.23.0 then shows.

## Costs

- **A phone and a computer cannot differ.** A person who wants dark on the phone and light on the computer picks the system's, and sets each system.
- **A pick reaches other devices only through the server.** A device offline keeps its own pick until it is back; whichever pick the server takes last is the look.

## Rejected

- **Per device, with a server default (0104 as it was).** It is what read as a look that would not stay.
- **Starting the look from the server's default and the system's.** Every device would take them as it met the server, so a person who had picked dark on each device would see light after updating: the defect this decision fixes.
- **Uploading each device's pick on update.** The devices would race, and the last to connect would win a choice the person never made then.
- **One look per address.** Two addresses of one server are the same person's.
- **Removing `expo-system-ui`'s reset.** It is the library's own behavior, and it also sets the window's background; the app sets its choice after it, where the app owns the code.
