// SPDX-License-Identifier: AGPL-3.0-or-later
import { deferred } from "../../lib/deferred";

// Not part of the app's first load, since most bots are never put on
// Telegram: where a bot stands with it, in its details, and its Telegram
// conversation's history. A server that has Telegram fetches both once the
// page is idle, so the history is here when its button is pressed and the
// shell moves focus into it as it opens.

export const telegramDetails = deferred(() =>
  import("./TelegramDetails").then((loaded) => loaded.TelegramDetails),
);

export const telegramHistory = deferred(() =>
  import("./TelegramHistory").then((loaded) => loaded.TelegramHistory),
);
