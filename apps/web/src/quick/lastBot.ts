// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId, DeviceId } from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

const KEY = "j3:quickAccess:bot";

/** The bot, and the pairing whose roster listed it: another server's bots are others. */
const LastBot = Schema.Struct({ pairing: DeviceId, botId: BotId });
type LastBot = typeof LastBot.Type;

const Kept = Schema.fromJsonString(LastBot);
const decode = Schema.decodeUnknownOption(Kept);
const encode = Schema.encodeSync(Kept);

function read(): LastBot | null {
  try {
    return Option.getOrNull(decode(localStorage.getItem(KEY)));
  } catch {
    // Storage can be unavailable: it opens on the primary bot then.
    return null;
  }
}

/**
 * The bot the person last wrote to or chose in quick access under `pairing`,
 * kept on this device, and what to call when they do. Null before the first.
 */
export function useLastBot(pairing: DeviceId | null) {
  const [last, setLast] = useState(read);
  return {
    lastBot: last !== null && last.pairing === pairing ? last.botId : null,
    remember: (botId: BotId) => {
      if (pairing === null) return;
      const next = { pairing, botId };
      setLast(next);
      try {
        localStorage.setItem(KEY, encode(next));
      } catch {
        // It still holds until the app closes.
      }
    },
  };
}
