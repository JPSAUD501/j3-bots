// SPDX-License-Identifier: AGPL-3.0-or-later
import type { J3Client } from "@j3-bots/client-runtime";
import { rosterKeyText } from "@j3-bots/client-runtime/presentation";
import { type Telling, tellReports } from "@j3-bots/client-runtime/telling";
import type { AppTarget, RosterItemKey } from "@j3-bots/contracts";
import { AppState } from "react-native";
import type { Session } from "../session.ts";
import { held, sinceStart } from "./held.ts";

// Tells the server the app runs a client for what this phone holds, and how
// long the person waited, each time ending on what they see. The same waits
// as the web's (apps/web/src/live/reports/telling.ts).

const now = () => performance.now();

let current: { readonly client: J3Client; readonly telling: Telling } | null = null;
/** Started out of sight, as for a notification, or on its pairing screen: how long it took is no wait. */
let started = AppState.currentState !== "active";
let pressed: { readonly key: string; readonly at: number } | null = null;

export const keepTelling = (session: Pick<Session, "state">): void => {
  const follow = () => {
    const state = session.state.get();
    if (state._tag === "none" || state._tag === "unreadable") started = true;
    const client = state._tag === "open" ? state.client : null;
    if (client === (current?.client ?? null)) return;
    current?.telling.stop();
    current = client === null ? null : { client, telling: tellReports(client, held, now) };
  };
  session.state.subscribe(follow);
  follow();
  AppState.addEventListener("change", (state) => {
    if (state !== "background") return;
    started = true;
    pressed = null;
    current?.telling.left();
  });
};

/** The bots and rooms are drawn; `cold` when none were kept from before. */
export const rosterDrawn = (cold: boolean): void => {
  requestAnimationFrame(() => {
    const took = sinceStart();
    if (!started && took !== null) current?.telling.took("start", took, cold);
    started = true;
  });
};

/** The person opens `item`'s conversation. */
export const conversationPressed = (item: RosterItemKey): void => {
  pressed = { key: rosterKeyText(item), at: now() };
};

/** `item`'s conversation is drawn; `cold` when it had to be read first. */
export const conversationDrawn = (item: RosterItemKey, cold: boolean): void => {
  requestAnimationFrame(() => {
    if (pressed?.key === rosterKeyText(item)) {
      current?.telling.took("open-conversation", now() - pressed.at, cold);
    }
    pressed = null;
  });
};

/** The person sent a message to `target`. */
export const messageSent = (target: AppTarget): void => {
  if (target._tag === "conversation") current?.telling.sent(target.botId);
};
