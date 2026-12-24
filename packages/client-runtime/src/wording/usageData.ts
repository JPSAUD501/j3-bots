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

const readOutcome = Schema.decodeUnknownOption(
  Schema.Struct({ properties: Schema.Struct({ outcome: Schema.String }) }),
);
const readRequest = Schema.decodeUnknownOption(
  Schema.Struct({ properties: Schema.Struct({ request: Schema.String }) }),
);

/** What the event `value`, called `event`, tells: a turn by how it ended, a kind of request by its name. */
const titleOf = (event: string, value: unknown, { t }: TimeContext["i18n"]): string => {
  if (event === "turn.finished") {
    const outcome = Option.getOrUndefined(readOutcome(value))?.properties.outcome;
    if (outcome === "failed") return t("usageData.event.turnFailed");
    if (outcome === "stopped") return t("usageData.event.turnStopped");
  }
  if (event === "rpc.timed") {
    const request = Option.getOrUndefined(readRequest(value))?.properties.request;
    if (request !== undefined) return t("usageData.event.requestTimed", { request });
  }
  return t(isNamed(event) ? titles[event] : "usageData.event.other");
};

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
      title:
        event === null
          ? time.i18n.t("usageData.event.other")
          : titleOf(event.event, Option.getOrNull(value), time.i18n),
      time: event === null ? null : dividerTime(event.timestamp, time),
      json: Option.match(value, {
        onNone: () => text,
        onSome: (each) => JSON.stringify(each, null, 2),
      }),
    };
  });
