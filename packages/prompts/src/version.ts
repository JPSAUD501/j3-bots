// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- a synchronous hash of constant text at load; Effect's Digest is asynchronous and needs a service.
import { BotId, DeviceId, EntryId, RoomId, RoutineId, RoutineRunId } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { createHash } from "node:crypto";
import {
  APP_SHOWN_LINE,
  CONNECTOR_UNAVAILABLE,
  type ConnectorResult,
  connectorSkillsDescription,
  connectorToolDescription,
  listingText,
  NOTHING_LISTED,
  renderConnectorResultWithNonce,
  SKILL_REFUSALS,
} from "./connectorResult.ts";
import { type AppDataRecord, appDataCut, renderAppDataWithNonce } from "./appData.ts";
import { type CatchUpItem, renderWakeWithNonce, type Wake } from "./envelope.ts";
import {
  BASE_TEMPLATE,
  BOT_TEMPLATE,
  BROWSER_TEMPLATE,
  CONNECTORS_TEMPLATE,
} from "./instructions.ts";
import { type MessageSearchResult, renderMessageSearchWithNonce } from "./messageSearch.ts";
import {
  renderScreenHistoryWithNonce,
  type ScreenHistory,
  type ScreenRequestRead,
} from "./screenHistory.ts";
import {
  renderRoomMovedOnWithNonce,
  renderRoomReadWithNonce,
  type RoomRead,
  type RoomReadEntry,
} from "./roomRead.ts";
import {
  BATCH_NOTES,
  BROWSER_NOTES,
  browserToolList,
  EXTENSION_NOTES,
  preApprovedTools,
} from "./browserTools.ts";
import { PHONE_NOTES, phoneToolList, renderPhoneAnswerWithNonce } from "./phoneTools.ts";
import {
  COMPUTER_NOTES,
  computerToolList,
  renderComputerAnswerWithNonce,
} from "./computerTools.ts";
import { sharedSkills } from "./skills.ts";
import {
  BROWSER_HELP_REQUESTED,
  FILL_NOTES,
  MANAGEMENT_NOTES,
  MANAGEMENT_REFUSED,
  SECRET_ASK_EXISTS,
  SECRET_ASK_SHOWN,
  SECRET_ASK_VALUES_SHOWN,
  toolList,
} from "./tools.ts";

/**
 * The prompt version: one identifier for the base prompt, the envelope format,
 * the tool descriptions, what the tools answer and the skills J3 Bots ships
 * together, derived from their content. What a bot on its user's screen reads
 * (`screen.ts`) is not in it: no session kept holds it. A session
 * records the version it was created with.
 *
 * The envelope format is code, so it enters the hash as rendered output: one
 * wake of every kind, with a fixed nonce. Any change to what a bot reads
 * changes the version; a change that leaves every text the same does not.
 */

const at = DateTime.makeUnsafe("2026-01-02T03:04:05Z");
const timeZone = DateTime.zoneMakeNamedUnsafe("America/Sao_Paulo");
const botId = Schema.decodeSync(BotId)("bot");
const teammate = { id: botId, name: "Bot", title: "Title" };
const message = { from: teammate, at, text: "text", urgent: false };
const base = { at, timeZone, sinceLastTurn: [] };
const entryId = Schema.decodeSync(EntryId)("entry");
const deviceId = Schema.decodeSync(DeviceId)("device");
const news = {
  room: { id: Schema.decodeSync(RoomId)("room"), name: "Room" },
  message: { id: entryId, from: "you", excerpt: "text" },
  reactions: [
    { from: "user", emoji: "👍" },
    { from: teammate, emoji: "🎉" },
  ],
} as const;

const SAMPLE_WAKES: ReadonlyArray<Wake> = [
  {
    ...base,
    kind: "user",
    sinceLastTurn: [
      { type: "routine-delivered", routine: "Routine", at, text: "text" },
      { type: "held-message", message },
      { type: "profile-changed", changes: [{ field: "job", value: "text" }] },
      ...(["access-revoked", "event-gone", "connector-gone", "refused"] as const).map(
        (reason): CatchUpItem => ({
          type: "routine-stopped",
          routine: "Routine",
          routineId: Schema.decodeSync(RoutineId)("routine"),
          connector: "Connector",
          at,
          reason,
        }),
      ),
      ...(["sign-in", "blocked", "gone", "target-gone", "no-browser"] as const).map(
        (reason): CatchUpItem => ({
          type: "watch-stopped",
          routine: "Routine",
          routineId: Schema.decodeSync(RoutineId)("routine"),
          at,
          reason,
        }),
      ),
      ...([0, 1] as const).map((left): CatchUpItem => ({
        type: "screen-run",
        startedAt: at,
        requests: [
          { at, asked: "text", text: "text", ended: "done" },
          { at, asked: "text", text: "", ended: "stopped" },
        ],
        left,
      })),
      { type: "reactions", news: { ...news, room: null } },
      {
        type: "app-context",
        connector: "Connector",
        tool: "Tool",
        at,
        text: "text",
        data: '{"key":"value"}',
      },
      {
        type: "session-rotated",
        digest: [
          { from: "user", text: "text", files: [], lookingAt: { app: "app", title: "text" } },
          { from: "you", text: "text", files: ["a.pdf"], lookingAt: null },
        ],
      },
    ],
    answer: {
      question: "text",
      room: "Room",
      response: { type: "answered", chosen: [{ label: "label", value: "value" }], text: "text" },
    },
    messages: [
      {
        id: entryId,
        at,
        text: "text",
        attachments: [
          { name: "a.pdf", path: "files/a.pdf", mediaType: "x", offset: null },
          { name: "a.zip", path: "files/a.zip", mediaType: "x", offset: null, workspaceOnly: true },
          // A voice message's transcript, and each way it has none.
          {
            name: "a.ogg",
            path: "files/a.ogg",
            mediaType: "x",
            offset: null,
            transcript: { _tag: "text", text: "text" },
          },
          {
            name: "b.ogg",
            path: "files/b.ogg",
            mediaType: "x",
            offset: null,
            transcript: { _tag: "none", reason: "not-set-up" },
          },
          {
            name: "c.ogg",
            path: "files/c.ogg",
            mediaType: "x",
            offset: null,
            transcript: { _tag: "none", reason: "failed" },
          },
        ],
        lookingAt: null,
      },
      // Where messages were sent from (decision 0152): a device every tool reaches, one
      // neither reaches, a phone, a computer, and a place with no device.
      ...(
        [
          { computer: true, phone: true },
          { computer: false, phone: false },
          { computer: false, phone: true },
          { computer: true, phone: false },
        ] as const
      ).map((reach) => ({
        at,
        text: "text",
        attachments: [],
        lookingAt: null,
        sentFrom: { via: "desktop", device: { id: deviceId, name: "Name", ...reach } } as const,
      })),
      {
        at,
        text: "text",
        attachments: [],
        lookingAt: null,
        sentFrom: { via: "web", device: null },
      },
      // A message forwarded on Telegram, and one that replies to another chat.
      {
        at,
        text: "text",
        attachments: [],
        lookingAt: null,
        forwardedFrom: { kind: "person", name: "Name" },
      },
      {
        at,
        text: "text",
        attachments: [],
        lookingAt: null,
        repliesElsewhere: { origin: { kind: "channel", name: "Name" }, passage: "text" },
      },
      {
        at,
        text: "text text",
        attachments: [{ name: "a.png", path: "files/a.png", mediaType: "x", offset: 4 }],
        lookingAt: { app: "App", title: "Title" },
        // Every way a mention reads: a teammate, and a room the bot is or is not in.
        mentions: [
          { kind: "bot", ...teammate },
          { kind: "room", id: Schema.decodeSync(RoomId)("room"), name: "Room", member: true },
          { kind: "room", id: Schema.decodeSync(RoomId)("room"), name: "Room", member: false },
        ],
        // Every way a quote reads: by the operator, the bot and a teammate; a passage, and a
        // reply to a whole message that goes on or does not.
        quotes: [
          { id: entryId, from: "user", at, quoted: { kind: "passage", text: "text" } },
          {
            id: entryId,
            from: "you",
            at,
            quoted: { kind: "message", opening: "text", more: true },
          },
          {
            id: entryId,
            from: teammate,
            at,
            quoted: { kind: "message", opening: "text", more: false },
          },
          // One brought over from the bot's Telegram conversation (decision 0135).
          {
            id: entryId,
            from: "user",
            at,
            quoted: { kind: "passage", text: "text" },
            conversation: "telegram",
          },
        ],
      },
    ],
  },
  // The person in the bot's Telegram conversation (decision 0133).
  {
    ...base,
    kind: "user",
    channel: "telegram",
    answer: null,
    messages: [{ id: entryId, at, text: "text", attachments: [], lookingAt: null }],
  },
  // A bot with no temperament yet (decision 0189).
  {
    ...base,
    kind: "user",
    noTemperament: true,
    answer: null,
    messages: [{ id: entryId, at, text: "text", attachments: [], lookingAt: null }],
  },
  {
    ...base,
    kind: "user",
    sinceLastTurn: [{ type: "session-rotated", digest: [] }],
    answer: { question: "text", room: null, response: { type: "dismissed" } },
    messages: [],
  },
  {
    ...base,
    kind: "room",
    room: {
      id: Schema.decodeSync(RoomId)("room"),
      name: "Room",
      members: [teammate],
      botsOnly: false,
    },
    reason: "user",
    closing: true,
    newcomer: true,
    omitted: 1,
    entries: [
      {
        author: "user",
        id: entryId,
        at,
        text: "text",
        mentions: "everyone",
        attachments: [],
        lookingAt: { app: "App", title: null },
        sentFrom: {
          via: "android",
          device: { id: deviceId, name: "Name", computer: false, phone: true },
        },
      },
      {
        author: teammate,
        id: entryId,
        at,
        text: "text",
        mentions: ["Bot"],
        files: ["a.pdf"],
        quotes: [{ id: entryId, from: "user", at, quoted: { kind: "passage", text: "text" } }],
      },
    ],
  },
  // A room of bots only, closing: its own lines (decision 0103).
  {
    ...base,
    kind: "room",
    room: {
      id: Schema.decodeSync(RoomId)("room"),
      name: "Room",
      members: [teammate],
      botsOnly: true,
    },
    reason: "member",
    closing: true,
    newcomer: false,
    omitted: 0,
    entries: [{ author: teammate, id: entryId, at, text: "text", mentions: [], files: [] }],
  },
  ...(["kickoff", "addressed", "everyone", "member"] as const).map((reason): Wake => ({
    ...base,
    kind: "room",
    room: {
      id: Schema.decodeSync(RoomId)("room"),
      name: "Room",
      members: [teammate],
      botsOnly: false,
    },
    reason,
    closing: false,
    newcomer: false,
    omitted: 0,
    entries: [{ author: teammate, id: entryId, at, text: "text", mentions: [], files: [] }],
  })),
  { ...base, kind: "bot", messages: [message] },
  // Every way the recent runs read: listed or none, and with runs left out to fit or not.
  ...[
    [
      { at, outcome: { type: "delivered", text: "text" } },
      { at, outcome: { type: "silent", note: null } },
    ] as const,
    [],
  ].flatMap((recentRuns) =>
    [false, true].map((recentRunsLeftOut): Wake => ({
      ...base,
      kind: "routine",
      routine: {
        id: Schema.decodeSync(RoutineId)("routine"),
        name: "Routine",
        trigger: { type: "schedule", cron: "3 8 * * *" },
        instruction: "text",
      },
      runId: Schema.decodeSync(RoutineRunId)("run"),
      recentRuns,
      recentRunsLeftOut,
      triggerData: "text",
      events: null,
      dueAt: at,
    })),
  ),
  // A run on a connector's event: what arrived, and whether some was missed.
  ...[false, true].map((missed): Wake => ({
    ...base,
    kind: "routine",
    routine: {
      id: Schema.decodeSync(RoutineId)("routine"),
      name: "Routine",
      trigger: { type: "event", connector: "Connector", event: "event" },
      instruction: "text",
    },
    runId: Schema.decodeSync(RoutineRunId)("run"),
    recentRuns: [],
    recentRunsLeftOut: false,
    triggerData: null,
    events: { occurrences: [{ name: "event", at, data: "{}" }], missed },
    dueAt: null,
  })),
  // A run on a page watch: its part before and now, for each condition.
  ...(
    [
      { _tag: "changes" },
      { _tag: "contains", text: "text" },
      { _tag: "lacks", text: "text" },
      { _tag: "above", value: 1, decimal: "," },
      { _tag: "below", value: 1, decimal: "." },
    ] as const
  ).map((condition): Wake => ({
    ...base,
    kind: "routine",
    routine: {
      id: Schema.decodeSync(RoutineId)("routine"),
      name: "Routine",
      trigger: { type: "page", url: "https://example.com/" },
      instruction: "text",
    },
    runId: Schema.decodeSync(RoutineRunId)("run"),
    recentRuns: [],
    recentRunsLeftOut: false,
    triggerData: null,
    events: null,
    change: { condition, before: { text: "text", at }, after: { text: "text", at } },
    dueAt: null,
  })),
  // A step of a routine with several steps: the first, and a later one after a yes, with every report it asks for.
  ...[
    {
      number: 1,
      earlier: [],
      approved: null,
      next: { condition: "text", yes: { onlyIf: "text" } },
    },
    {
      number: 2,
      earlier: [{ bot: "Bot", action: "text", result: "text", handoff: "text" }],
      approved: { question: "text", note: "text" },
      next: { condition: null, yes: { onlyIf: null } },
    },
    { number: 3, earlier: [], approved: null, next: null },
  ].map((step): Wake => ({
    ...base,
    kind: "routine",
    routine: {
      id: Schema.decodeSync(RoutineId)("routine"),
      name: "Routine",
      trigger: { type: "schedule", cron: "3 8 * * *" },
      instruction: "text",
    },
    step: { ...step, of: 3, action: "text" },
    runId: Schema.decodeSync(RoutineRunId)("run"),
    recentRuns: [],
    recentRunsLeftOut: false,
    triggerData: null,
    events: null,
    dueAt: null,
  })),
  ...[false, true].flatMap((askName) =>
    [false, true].map((fromTemplate): Wake => ({
      ...base,
      kind: "system",
      event: { name: "first-run", askName, fromTemplate },
    })),
  ),
  {
    ...base,
    kind: "system",
    event: { name: "profile-changed", changes: [{ field: "name", value: "text" }] },
  },
  { ...base, kind: "system", event: { name: "undelivered" } },
  { ...base, kind: "system", event: { name: "reaction", news } },
  { ...base, kind: "system", event: { name: "delegated-result", text: "text" } },
  {
    ...base,
    kind: "system",
    event: { name: "room-paused", room: { id: Schema.decodeSync(RoomId)("room"), name: "Room" } },
  },
  ...(
    ["done", "declined", "tab-closed", "timed-out", "handed-back", "held-tab-closed"] as const
  ).map((outcome): Wake => ({
    ...base,
    kind: "system",
    event: { name: "browser-help", outcome, site: "text" },
  })),
  ...(["saved", "declined", "expired"] as const).map((outcome): Wake => ({
    ...base,
    kind: "system",
    event: { name: "secret-ask", outcome, references: ["secret:name", "secret:other"] },
  })),
  ...(["added", "declined", "failed", "expired"] as const).map((outcome): Wake => ({
    ...base,
    kind: "system",
    event: { name: "connector-ask", outcome, server: "text", note: "text" },
  })),
  ...(["deleted", "declined"] as const).map((outcome): Wake => ({
    ...base,
    kind: "system",
    event: { name: "bot-app-delete", outcome, app: "text" },
  })),
  ...(["add", "remove"] as const).flatMap((ask) =>
    (["done", "declined"] as const).map((outcome): Wake => ({
      ...base,
      kind: "system",
      event: { name: "browser-extension", ask, outcome, extension: "text", id: "text" },
    })),
  ),
  ...(["asks-more", "unreachable"] as const).map((reason): Wake => ({
    ...base,
    kind: "system",
    event: { name: "browser-extension-not-added", reason, extension: "text", id: "text" },
  })),
];

const SAMPLE_CONNECTOR_RESULTS: ReadonlyArray<ConnectorResult> = [
  {
    type: "answer",
    connector: "Connector",
    tool: "tool",
    text: "text",
    isError: false,
    cut: false,
  },
  { type: "answer", connector: "Connector", tool: "tool", text: "text", isError: true, cut: true },
  {
    type: "data",
    connector: "Connector",
    slug: "connector",
    about: { kind: "resource", uri: "note://one" },
    text: "text",
    cut: false,
  },
  {
    type: "data",
    connector: "Connector",
    slug: "connector",
    about: { kind: "prompt", name: "prompt" },
    text: "text",
    cut: true,
  },
  {
    type: "data",
    connector: "Connector",
    slug: "connector",
    about: { kind: "listing", of: "resources" },
    ...listingText({
      of: "resources",
      items: [
        {
          kind: "template",
          uri: "note://{id}",
          name: "note",
          title: "Note",
          description: "text",
          mimeType: "text/plain",
        },
      ],
    }),
  },
  {
    type: "data",
    connector: "Connector",
    slug: "connector",
    about: { kind: "listing", of: "prompts" },
    ...listingText({
      of: "prompts",
      items: [
        {
          name: "prompt",
          title: "Prompt",
          description: "text",
          arguments: [{ name: "topic", description: "text", required: true }],
        },
      ],
    }),
  },
  {
    type: "data",
    connector: "Connector",
    slug: "connector",
    about: { kind: "listing", of: "events" },
    ...listingText({
      of: "events",
      items: [
        {
          name: "event",
          description: "text",
          arguments: '{"type":"object"}',
          payload: '{"type":"object"}',
          delivery: ["poll", "push", "webhook"],
        },
        { name: "event", description: "", arguments: "{}", payload: null, delivery: ["poll"] },
      ],
    }),
  },
  {
    type: "data",
    connector: "Connector",
    slug: "connector",
    about: { kind: "listing", of: "skills" },
    ...listingText({
      of: "skills",
      items: [{ name: "skill", uri: "skill://skill/SKILL.md", description: "text" }],
    }),
  },
  // A skill checked against a manifest of one file, of several, and one its server generates.
  ...[1, 3, null].map((files): ConnectorResult => ({
    type: "data",
    connector: "Connector",
    slug: "connector",
    about: { kind: "skill", name: "skill", uri: "skill://skill/SKILL.md", files },
    text: "text",
    cut: false,
  })),
  ...[false, true].map((folder): ConnectorResult => ({
    type: "data",
    connector: "Connector",
    slug: "connector",
    about: { kind: "skill-file", skill: "skill", path: "path", folder },
    text: "text",
    cut: false,
  })),
  ...CONNECTOR_UNAVAILABLE.map((reason): ConnectorResult => ({
    type: "unavailable",
    connector: "Connector",
    reason,
  })),
  ...SKILL_REFUSALS.map((reason): ConnectorResult => ({
    type: "skill-refused",
    connector: "Connector",
    reason,
  })),
];

const SAMPLE_ROOM = { id: Schema.decodeSync(RoomId)("room"), name: "Room" };
const SAMPLE_ROOM_ENTRIES: readonly [...Array<RoomReadEntry>, RoomReadEntry] = [
  { author: { type: "user", name: "Name" }, at, text: "text", mentions: "everyone", files: [] },
  { author: { type: "you" }, at, text: "text", mentions: [], files: [] },
  { author: { type: "teammate", teammate }, at, text: "text", mentions: ["Bot"], files: ["a.pdf"] },
];
const SAMPLE_ROOM_READS: ReadonlyArray<RoomRead> = [
  {
    at,
    timeZone,
    room: { ...SAMPLE_ROOM, archived: false },
    search: null,
    entries: [],
    earlier: 0,
    cut: false,
  },
  {
    at,
    timeZone,
    room: { ...SAMPLE_ROOM, archived: true },
    search: "text",
    entries: [],
    earlier: 0,
    cut: false,
  },
  {
    at,
    timeZone,
    room: { ...SAMPLE_ROOM, archived: false },
    search: null,
    entries: SAMPLE_ROOM_ENTRIES,
    earlier: 1,
    cut: true,
  },
  {
    at,
    timeZone,
    room: { ...SAMPLE_ROOM, archived: false },
    search: "text",
    entries: SAMPLE_ROOM_ENTRIES,
    earlier: 2,
    cut: false,
  },
];

const SAMPLE_SCREEN_REQUEST: ScreenRequestRead = {
  run: { startedAt: at, endedAt: null },
  at,
  asked: "text",
  text: "text",
  ended: "working",
};

const SAMPLE_SCREEN_HISTORIES: ReadonlyArray<ScreenHistory> = [
  { at, timeZone, requests: [], skipped: 0, more: false },
  { at, timeZone, requests: [], skipped: 10, more: false },
  {
    at,
    timeZone,
    requests: [
      { ...SAMPLE_SCREEN_REQUEST, run: { startedAt: at, endedAt: at }, ended: "done" },
      {
        ...SAMPLE_SCREEN_REQUEST,
        run: { startedAt: DateTime.add(at, { hours: 1 }), endedAt: null },
      },
    ],
    skipped: 0,
    more: true,
  },
];

const SAMPLE_SEARCHES: ReadonlyArray<MessageSearchResult> = [
  { at, timeZone, query: "text", messages: [], skipped: 0, more: false },
  { at, timeZone, query: "text", messages: [], skipped: 10, more: false },
  {
    at,
    timeZone,
    query: "text",
    messages: [
      {
        place: { type: "conversation" },
        author: { type: "user", name: "Name" },
        at,
        text: "text",
        files: [],
      },
      {
        place: { type: "telegram" },
        author: { type: "user", name: "Name" },
        at,
        text: "text",
        files: [],
        forwardedFrom: { kind: "person", name: "Other" },
      },
      { place: { type: "telegram" }, author: { type: "you" }, at, text: "text", files: ["a.pdf"] },
      {
        place: { type: "room", ...SAMPLE_ROOM, archived: true },
        author: { type: "teammate", teammate },
        at,
        text: "text",
        files: [],
      },
    ],
    skipped: 0,
    more: true,
  },
];

const SAMPLE_APP = { id: "bapp_0", name: "Shopping", version: 2 };

const SAMPLE_APP_RECORDS: ReadonlyArray<AppDataRecord> = [
  {
    id: "rec_0",
    collection: "items",
    rev: 2,
    fields: { name: "Bread", done: false },
    createdBy: "user",
    updatedBy: "you",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
  {
    id: "rec_1",
    collection: "items",
    rev: 1,
    fields: { name: "Apples", qty: 3 },
    createdBy: { teammate: "bot_0" },
    updatedBy: { teammate: "bot_0" },
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const fingerprint = (): string => {
  const hash = createHash("sha256");
  for (const part of [
    BASE_TEMPLATE,
    BOT_TEMPLATE,
    BROWSER_TEMPLATE,
    CONNECTORS_TEMPLATE,
    JSON.stringify(toolList),
    JSON.stringify(browserToolList),
    JSON.stringify(phoneToolList),
    ...Object.values(PHONE_NOTES.failed),
    PHONE_NOTES.notAllowed,
    PHONE_NOTES.which([{ id: "device", name: "phone" }]),
    renderPhoneAnswerWithNonce(
      { phone: "phone", action: "contacts.search", json: '{"contacts":[]}' },
      "000000000000",
    ),
    PHONE_NOTES.outOfReach("phone", "time"),
    PHONE_NOTES.unanswered,
    JSON.stringify(computerToolList),
    ...Object.values(COMPUTER_NOTES.failed),
    COMPUTER_NOTES.notAllowed,
    COMPUTER_NOTES.which([{ id: "device", name: "computer" }]),
    renderComputerAnswerWithNonce(
      { computer: "computer", action: "list", json: '{"entries":[]}' },
      "000000000000",
    ),
    COMPUTER_NOTES.outOfReach("computer", "time"),
    COMPUTER_NOTES.unanswered,
    COMPUTER_NOTES.unreadable,
    ...Object.values(BROWSER_NOTES).map((note) =>
      typeof note === "string" ? note : note("failed", 1),
    ),
    BATCH_NOTES.failed(2, 4),
    BATCH_NOTES.unfinished(2, 4),
    BATCH_NOTES.stopped(2, 4, BATCH_NOTES.outOfTime),
    BATCH_NOTES.openedTab(2, 4),
    BATCH_NOTES.newTab,
    BATCH_NOTES.closedTab(2, 4),
    BATCH_NOTES.openingTab(2, 4),
    ...Object.values(EXTENSION_NOTES).map((note) =>
      typeof note === "string" ? note : note("text", "add", false),
    ),
    BROWSER_HELP_REQUESTED,
    SECRET_ASK_SHOWN,
    SECRET_ASK_VALUES_SHOWN,
    SECRET_ASK_EXISTS,
    ...Object.values(FILL_NOTES),
    ...Object.values(MANAGEMENT_NOTES),
    ...Object.values(MANAGEMENT_REFUSED).map((refusal) =>
      typeof refusal === "string" ? refusal : refusal("name"),
    ),
    JSON.stringify(preApprovedTools),
    ...sharedSkills.flatMap((skill) => [skill.name, skill.text]),
    ...SAMPLE_WAKES.map((wake) => renderWakeWithNonce(wake, "000000000000")),
    connectorToolDescription("Connector", "text"),
    APP_SHOWN_LINE,
    // Every line the catalog adds, cut short; the tool's own description is in `toolList`.
    connectorSkillsDescription("", [
      {
        connector: "Connector",
        slug: "connector",
        name: "skill",
        uri: "skill://skill/SKILL.md",
        description: "text",
        shared: false,
      },
      ...Array.from({ length: 12 }, () => ({
        connector: "Connector",
        slug: "connector",
        name: "skill",
        uri: "skill://other/skill/SKILL.md",
        description: "x".repeat(300),
        shared: true,
      })),
    ]),
    ...Object.values(NOTHING_LISTED),
    ...SAMPLE_CONNECTOR_RESULTS.map((result) =>
      renderConnectorResultWithNonce(result, "000000000000"),
    ),
    ...SAMPLE_ROOM_READS.map((read) => renderRoomReadWithNonce(read, "000000000000")),
    ...SAMPLE_SEARCHES.map((search) => renderMessageSearchWithNonce(search, "000000000000")),
    ...SAMPLE_SCREEN_HISTORIES.map((history) =>
      renderScreenHistoryWithNonce(history, "000000000000"),
    ),
    renderRoomMovedOnWithNonce(
      { at, timeZone, room: SAMPLE_ROOM, entries: SAMPLE_ROOM_ENTRIES, omitted: 1 },
      "000000000000",
    ),
    ...[[], SAMPLE_APP_RECORDS].map((records) =>
      renderAppDataWithNonce({ app: SAMPLE_APP, records }, "000000000000"),
    ),
    appDataCut(1, 2),
  ]) {
    // Length-prefixed, so moving text from one part to the next changes the hash.
    hash.update(`${part.length}:${part}`);
  }
  return hash.digest("hex").slice(0, 12);
};

/** Twelve hex characters identifying the prompt texts this build renders. */
export const PROMPT_VERSION: string = fingerprint();
