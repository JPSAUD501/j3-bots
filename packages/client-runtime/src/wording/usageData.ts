// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SentTelemetryEvent } from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { dividerTime, type TimeContext } from "./time.ts";

const titles: Record<SentTelemetryEvent["event"], KeyWith> = {
  "server.started": "usageData.event.serverStarted",
  "client.connected": "usageData.event.clientConnected",
  "install.active": "usageData.event.installActive",
  "turn.finished": "usageData.event.turnFinished",
  "message.sent": "usageData.event.messageSent",
  "bot.created": "usageData.event.botCreated",
  "room.created": "usageData.event.roomCreated",
  "routine.ran": "usageData.event.routineRan",
  "connector.added": "usageData.event.connectorAdded",
  "connector.removed": "usageData.event.connectorRemoved",
  "connector-app.shown": "usageData.event.connectorAppShown",
  "update.applied": "usageData.event.updateApplied",
  "app.updated": "usageData.event.appUpdated",
  "harness.prepared": "usageData.event.harnessPrepared",
  "feature.used": "usageData.event.featureUsed",
  "request.failed": "usageData.event.requestFailed",
  $exception: "usageData.event.errorCaught",
  "process.ended": "usageData.event.processEnded",
  "engine.ended": "usageData.event.engineEnded",
  "rpc.timed": "usageData.event.requestsTimed",
  "client.timed": "usageData.event.clientTimed",
};

const isNamed = (event: string): event is keyof typeof titles => Object.hasOwn(titles, event);

const readJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const readEvent = Schema.decodeUnknownOption(
  Schema.Struct({
    uuid: Schema.String,
    event: Schema.String,
    timestamp: Schema.DateTimeUtcFromString,
  }),
);

/** An event the server sent: a line that says what it tells, and all of what left. */
export interface SentEventLine {
  readonly id: string;
  readonly title: string;
  /** Null for an event that does not say when, as only another version's could. */
  readonly time: string | null;
  /** What was sent, indented to be read. */
  readonly json: string;
}

/**
 * The events a server sent, from the texts it sent them as. A newer server's
 * can be of a kind this client does not know: its line says so, and what
 * left is shown the same.
 */
export const sentEventLines = (
  texts: ReadonlyArray<string>,
  time: TimeContext,
): ReadonlyArray<SentEventLine> =>
  texts.map((text, index) => {
    const value = readJson(text);
    const event = Option.getOrNull(Option.flatMap(value, readEvent));
    return {
      id: event?.uuid ?? `${index}`,
      title: time.i18n.t(
        event !== null && isNamed(event.event) ? titles[event.event] : "usageData.event.other",
      ),
      time: event === null ? null : dividerTime(event.timestamp, time),
      json: Option.match(value, {
        onNone: () => text,
        onSome: (each) => JSON.stringify(each, null, 2),
      }),
    };
  });
