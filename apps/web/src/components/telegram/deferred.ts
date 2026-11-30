// SPDX-License-Identifier: AGPL-3.0-or-later
import { deferred } from "../../lib/deferred";

/**
 * Where a bot stands with Telegram, in its details: not part of the app's
 * first load, since the details open without it and most bots are never put
 * on Telegram. The history stays: the shell moves focus into it as it opens.
 */
export const telegramDetails = deferred(() =>
  import("./TelegramDetails").then((loaded) => loaded.TelegramDetails),
);
