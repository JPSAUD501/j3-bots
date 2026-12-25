// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  SentTelemetryEvent,
  TelemetryErrorType,
  TelemetryModel,
  telemetryIdHash,
  telemetryMillis,
} from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { SAMPLE_NOW } from "./sample";

// What the sample server sent, as "See what is sent" shows it. Every id is
// made up for the gallery.

const install = telemetryIdHash("gallery-install");
const laptop = telemetryIdHash("gallery-laptop");

const server = {
  installId: install,
  $process_person_profile: false,
  $geoip_disable: true,
  $ip: "0.0.0.0",
  j3Version: "0.14.0",
  engineVersion: "0.1.13",
  os: "linux",
  arch: "x64",
  installKind: "service",
} as const;

const at = (minutesAgo: number) => DateTime.subtract(SAMPLE_NOW, { minutes: minutesAgo });

const frame = (position: string) => {
  const [file = "", line, column] = position.split(":");
  return {
    platform: "custom",
    lang: "javascript",
    function: position,
    filename: file,
    lineno: Number(line),
    colno: Number(column),
    resolved: false,
    in_app: true,
  } as const;
};

const events: ReadonlyArray<SentTelemetryEvent> = [
  {
    uuid: "019a7c3e-8d44-7a90-b7c2-6e1f0a9b3d04",
    event: "$exception",
    distinct_id: install,
    timestamp: at(1),
    properties: {
      process: "server",
      severity: "defect",
      code: "SQLITE_BUSY",
      foreignFrames: "1",
      repeats: "0",
      $exception_list: [
        {
          type: TelemetryErrorType.make("SqlError"),
          value: "",
          mechanism: { handled: true, synthetic: false },
          stacktrace: {
            type: "raw",
            frames: [frame("server/bin.mjs:9120:31"), frame("server/bin.mjs:812:14")],
          },
        },
      ],
      ...server,
    },
  },
  {
    uuid: "019a7c3e-5b10-7c2a-9f41-2d6e0b8a1c03",
    event: "turn.finished",
    distinct_id: install,
    timestamp: at(2),
    properties: {
      harness: "claude-code",
      model: TelemetryModel.make("claude-opus-5-5"),
      effort: "high",
      origin: "conversation",
      outcome: "completed",
      failure: null,
      durationSeconds: 48,
      queueMs: telemetryMillis(12),
      startMs: telemetryMillis(640),
      firstWordMs: telemetryMillis(2_300),
      wakeToWordMs: telemetryMillis(2_950),
      ...server,
    },
  },
  {
    uuid: "019a7c3d-9e02-7b11-8c20-5f1a3d4e6b02",
    event: "message.sent",
    distinct_id: install,
    timestamp: at(3),
    properties: {
      place: "conversation",
      mention: false,
      reply: true,
      quote: false,
      attachments: false,
      ...server,
      surface: "web",
      clientVersion: "0.14.0",
      clientOs: "linux",
      clientDevice: laptop,
    },
  },
  {
    uuid: "019a7c1f-2a40-7e53-a1b2-0c9d8e7f6a01",
    event: "install.active",
    distinct_id: install,
    timestamp: at(95),
    properties: { bots: "4-10", rooms: "1", routines: "2-3", connectors: "2-3", ...server },
  },
];

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.toCodecJson(SentTelemetryEvent)));

export const sampleSentEvents: ReadonlyArray<string> = events.map((event) => encode(event));
