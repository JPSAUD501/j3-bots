// SPDX-License-Identifier: AGPL-3.0-or-later
import { deferred } from "../../lib/deferred";

// Not part of the app's first load: most conversations show no bot app, and
// the Apps page opens only when asked for.

export const botAppBlock = deferred(() => import("./BotAppCard").then((m) => m.BotAppBlock));
export const appsScreen = deferred(() => import("./AppsScreen").then((m) => m.AppsScreen));
