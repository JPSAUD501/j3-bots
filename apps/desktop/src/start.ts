// SPDX-License-Identifier: AGPL-3.0-or-later
import { RELAY_SWITCH } from "./chromeLink/relaySwitch.ts";
import { OVERLAY_SWITCH } from "./screen/overlay/start.ts";

// The app's entry. Started with J3 Link's switch, the executable is the relay
// a browser started (chromeLink/relayMode.ts), and with the overlay's, the
// process the app shows a bot's bar and marks with on Wayland
// (screen/overlay/main.ts), before the app holds its single instance, opens
// its profile or shows a window; otherwise it is the app (main.ts). Electron
// waits for this module, the import included, before it is ready. The app's
// errors are watched from before its own code is read (crash/guard.ts).

if (process.argv.includes(RELAY_SWITCH)) await import("./chromeLink/relayMode.ts");
else if (process.argv.includes(OVERLAY_SWITCH)) await import("./screen/overlay/main.ts");
else {
  const { failed, guard } = await import("./crash/guard.ts");
  guard();
  await import("./main.ts").catch(failed);
}
