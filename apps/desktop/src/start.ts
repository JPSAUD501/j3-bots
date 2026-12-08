// SPDX-License-Identifier: AGPL-3.0-or-later
import { RELAY_SWITCH } from "./chromeLink/relaySwitch.ts";

// The app's entry. Started with J3 Link's switch, the executable is the relay
// a browser started (chromeLink/relayMode.ts), before the app holds its single
// instance, opens its profile or shows a window; otherwise it is the app
// (main.ts). Electron waits for this module, the import included, before it
// is ready.

if (process.argv.includes(RELAY_SWITCH)) await import("./chromeLink/relayMode.ts");
else await import("./main.ts");
