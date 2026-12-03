// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalFetch:off globalDate:off -- a tool run by plain Node; only the RPC phase is an Effect program.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import {
  Attachment,
  type BotId,
  CommandId,
  HTTP_PATHS,
  J3Rpcs,
  PairRequest,
  PairResult,
  type RoomId,
} from "@j3-bots/contracts";
import * as AdminClient from "@j3-bots/server/admin-client";
import { HOME_ENTRIES } from "@j3-bots/server/home-entries";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import { chromium } from "playwright-core";
import { BROWSER_LOCALE, chromiumPath } from "./browser.ts";
import { type Fixture, type FixturePaths, type Target, writeFixture } from "./fixture.ts";
import { drawPhotos, type Photo } from "./images.ts";
import { type Ports, startServer } from "./server.ts";

// Makes the fixture: a home of the size a person in long use has, through the
// server's own RPC first, so every kind of entry is one the server wrote,
// then multiplied in the database, which keeps every row's shape and only
// varies its text, id, place and time.
//
// The default shape: 20 bots and 5 rooms of 4; 8,000 entries with the first
// bot, 1,500 with each of the next four, 150 with each other bot and 750 in
// each room, about 20,000 in all. Of the entries: 40 % the operator's text,
// 2 % the operator's photos, 1 % a bot's photo, 0.7 % a visual of tens of
// kilobytes, a few questions, the rest bots' text.

const BOT_NAMES = [
  "Scout",
  "Atlas",
  "Nova",
  "Pixel",
  "Echo",
  "Juniper",
  "Orion",
  "Quill",
  "Rook",
  "Sable",
  "Tango",
  "Umber",
  "Vega",
  "Wren",
  "Xeno",
  "Yarrow",
  "Zephyr",
  "Birch",
  "Cobalt",
  "Dune",
] as const;
const ROOMS = 5;

export interface Shape {
  /** Entries with the first bot, the next four, every other bot, and each room. */
  readonly big: number;
  readonly long: number;
  readonly short: number;
  readonly room: number;
}

export const DEFAULT_SHAPE: Shape = { big: 8000, long: 1500, short: 150, room: 750 };

const services = Layer.mergeAll(
  NodeServices.layer,
  FetchHttpClient.layer,
  AdminClient.layer.pipe(Layer.provide(NodeServices.layer)),
);

const encodeBase64Url = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** A pairing code from the running server's admin channel. */
const pairingCode = Effect.fn("pairingCode")(function* (home: string) {
  const admin = yield* AdminClient.AdminClient;
  const offer = yield* admin
    .startPairing(NodePath.join(home, HOME_ENTRIES.adminSocket), { unlock: false })
    .pipe(Effect.flatMap((found) => Effect.fromOption(found)));
  if (offer._tag !== "granted") return yield* Effect.die("Pairing is locked on a new server.");
  return offer.code;
});

/** Pairs the bench, then makes the bots, rooms and entries the server writes itself. */
const throughTheServer = Effect.fn("throughTheServer")(
  function* (origin: string, home: string, photos: ReadonlyArray<Photo>) {
    const http = yield* HttpClient.HttpClient;
    const paired = yield* HttpClientRequest.post(`${origin}${HTTP_PATHS.pair}`).pipe(
      HttpClientRequest.schemaBodyJson(PairRequest)({
        code: yield* pairingCode(home),
        name: "Speed bench",
      }),
      Effect.flatMap(http.execute),
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(PairResult)),
    );
    const protocol = yield* Layer.build(
      RpcClient.layerProtocolSocket().pipe(
        Layer.provide(
          NodeSocket.layerWebSocket(`${origin.replace(/^http/, "ws")}${HTTP_PATHS.rpc}`, {
            headers: { authorization: `Bearer ${paired.token}` },
          }),
        ),
        Layer.provide(RpcSerialization.layerJson),
      ),
    );
    const client = yield* RpcClient.make(J3Rpcs).pipe(Effect.provide(protocol));
    const engine = yield* client["engine.subscribe"]().pipe(
      Stream.filter(
        (status) =>
          status.state._tag === "ready" &&
          status.providers.some(
            (provider) => provider.id === "scripted" && provider.status._tag === "ready",
          ),
      ),
      Stream.runHead,
      Effect.flatMap((found) => Effect.fromOption(found)),
      Effect.timeout("10 minutes"),
    );
    const scripted = engine.providers.find((provider) => provider.id === "scripted");
    const model = scripted?.models[0];
    if (scripted === undefined || model === undefined)
      return yield* Effect.die("The scripted agent offers no model.");

    let commands = 0;
    const commandId = () => CommandId.make(`speed-bench-${++commands}`);
    const bots: Array<{ readonly id: BotId; readonly name: string }> = [];
    for (const name of BOT_NAMES) {
      const bot = yield* client["bot.create"]({
        commandId: commandId(),
        name,
        job: `Helps with ${name.toLowerCase()} work: releases, research and the house.`,
        model: { providerId: scripted.id, modelId: model.id },
      });
      bots.push({ id: bot.id, name });
    }
    const rooms: Array<{ readonly id: RoomId; readonly name: string }> = [];
    for (let index = 0; index < ROOMS; index++) {
      const name = `Room ${index + 1}`;
      const room = yield* client["room.create"]({
        commandId: commandId(),
        name,
        members: bots.slice(index * 3, index * 3 + 4).map((bot) => bot.id),
      });
      rooms.push({ id: room.id, name });
    }

    const uploaded: Array<Attachment> = [];
    for (const photo of photos) {
      const attachment = yield* HttpClientRequest.post(
        `${origin}${HTTP_PATHS.attachments}?name=${encodeURIComponent(photo.name)}`,
      ).pipe(
        HttpClientRequest.bearerToken(paired.token),
        HttpClientRequest.bodyUint8Array(photo.bytes, "image/jpeg"),
        http.execute,
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Attachment)),
      );
      uploaded.push(attachment);
    }

    const idle = (botId: BotId) =>
      client["roster.subscribe"](null).pipe(
        Stream.filter((frame) =>
          (frame._tag === "snapshot" ? frame.items : frame.upsert).some(
            (item) =>
              item._tag === "bot" && item.bot.id === botId && item.bot.state._tag === "idle",
          ),
        ),
        Stream.runHead,
        Effect.timeout("2 minutes"),
      );
    /** The bot's messages in its conversation, from now on as they come. */
    const botMessages = (botId: BotId) =>
      client["entries.subscribe"]({ target: { _tag: "conversation", botId }, after: null }).pipe(
        Stream.scan(
          (): ReadonlySet<string> => new Set(),
          (held, frame) => {
            const next = new Set(frame._tag === "snapshot" ? [] : held);
            for (const entry of frame._tag === "snapshot" ? frame.entries : frame.upsert)
              if (entry._tag === "message" && entry.author._tag === "bot") next.add(entry.id);
            return next;
          },
        ),
        // The scan's first value is its empty start, before the snapshot.
        Stream.drop(1),
        Stream.map((messages) => messages.size),
      );
    /** Sends, then waits for the bot's answer and for its turn to end. */
    const turn = Effect.fn("turn")(function* (botId: BotId, text: string) {
      const before = yield* botMessages(botId).pipe(
        Stream.runHead,
        Effect.flatMap((found) => Effect.fromOption(found)),
      );
      yield* send(botId, text);
      yield* botMessages(botId).pipe(
        Stream.filter((count) => count > before),
        Stream.runHead,
        Effect.timeout("2 minutes"),
      );
      yield* idle(botId);
    });
    const send = (botId: BotId, text: string, attachments: ReadonlyArray<Attachment> = []) =>
      client["message.send"]({
        commandId: commandId(),
        target: { _tag: "conversation", botId },
        text,
        attachments: attachments.map((attachment) => attachment.id),
      });

    // Turns of every kind on the first bot: a reply, a work fold, a visual and a photo.
    const [first, second, , fourth] = bots;
    if (first === undefined || second === undefined || fourth === undefined)
      return yield* Effect.die("Too few bots.");
    const files = NodePath.join(home, HOME_ENTRIES.bots, first.id, "files");
    NodeFS.mkdirSync(files, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(files, "chart.html"),
      `<!doctype html><html><head><style>:root{color-scheme:light dark}body{font:14px system-ui;margin:0;padding:12px}</style></head><body><h3>Weekly build times</h3>${Array.from({ length: 40 }, (_, i) => `<div style="height:8px;margin:2px 0;background:var(--accent,#69f);width:${(i * 37) % 100}%"></div>`).join("")}</body></html>`,
    );
    const firstPhoto = photos[0];
    if (firstPhoto === undefined) return yield* Effect.die("No photos.");
    NodeFS.writeFileSync(NodePath.join(files, "photo.jpg"), firstPhoto.bytes);
    const visual = encodeBase64Url({
      text: "Here is the chart.",
      visual: { path: "files/chart.html", title: "Build times", height: 360 },
      done: true,
    });
    const photo = encodeBase64Url({
      text: "The photo you asked for.",
      attachments: ["files/photo.jpg"],
      done: true,
    });
    for (const text of [
      "Please check the logs [[script:speak text=Checked:_the_build_is_green_and_the_deploy_went_out_at_nine.]]",
      "Run the steps [[script:steps count=4 each=50 think=10]]",
      `Draw it [[script:tool name=say input=${visual}]]`,
      `Show the photo [[script:tool name=say input=${photo}]]`,
    ])
      yield* turn(first.id, text);
    yield* send(fourth.id, "Ask me [[script:question]]");

    const small = uploaded.filter((attachment) => attachment.name.startsWith("phone-"));
    const large = uploaded.filter((attachment) => attachment.name.startsWith("camera-"));
    yield* send(first.id, "Here are the pictures from the trip", small.slice(0, 3));
    yield* send(second.id, "Look at this", small.slice(3, 5));
    yield* send(first.id, "And the originals", large);
    for (const room of rooms)
      yield* client["message.send"]({
        commandId: commandId(),
        target: { _tag: "room", roomId: room.id },
        text: "Everyone, what is the status? [[script:room-answer]]",
        attachments: [],
      });
    // The rooms' answers and the question are written as their turns end.
    yield* Effect.sleep("10 seconds");
    return { token: paired.token, bots, rooms };
  },
  Effect.scoped,
  Effect.provide(services),
);

/** Pairs a browser profile with the server through the client's own pairing link. */
const pairBrowser = async (origin: string, home: string, profile: string) => {
  const code = await Effect.runPromise(pairingCode(home).pipe(Effect.provide(services)));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: chromiumPath(),
    headless: true,
    viewport: { width: 1280, height: 800 },
    locale: BROWSER_LOCALE,
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    // The link fills the code in; the person then pairs.
    await page.goto(`${origin}/pair#${code}`);
    await page.getByRole("button", { name: "Pair", exact: true }).click({ timeout: 60_000 });
    await page.waitForSelector("[data-roster-row^='bot:']", { timeout: 120_000 });
  } finally {
    await context.close();
  }
};

/** A seeded random (mulberry32), so every fixture holds the same text. */
const random = (() => {
  let state = 42;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
})();
const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
const pick = <A>(items: ReadonlyArray<A>): A => {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("Nothing to pick from.");
  return item;
};

const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const entryId = () => `entry_${Array.from({ length: 20 }, () => pick([...ID_ALPHABET])).join("")}`;

const WORDS = (
  "the build failed on the release branch because the migration ran before the schema was " +
  "published so I rolled it back and opened a pull request with the fix and a test that covers " +
  "the case where a column is renamed while a reader still holds the old name deploy staging " +
  "production review merge check the logs again tomorrow morning thanks **bold** `code` list"
).split(" ");

const text = (low: number, high: number) => {
  const length = between(low, high);
  const words: Array<string> = [];
  let size = 0;
  while (size < length) {
    const word = pick(WORDS);
    words.push(word);
    size += word.length + 1;
  }
  const joined = words.join(" ");
  return random() < 0.15
    ? `${joined.slice(0, length >> 1)}\n\n- ${joined.slice(length >> 1)}`
    : joined;
};

interface Row {
  readonly kind: string;
  readonly author_kind: string;
  readonly body_json: string;
}

const isRow = (value: unknown): value is Row =>
  typeof value === "object" &&
  value !== null &&
  "kind" in value &&
  typeof value.kind === "string" &&
  "author_kind" in value &&
  typeof value.author_kind === "string" &&
  "body_json" in value &&
  typeof value.body_json === "string";

const isBody = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The template's body with new text, no command, and for a visual, tens of kilobytes of page. */
const bodyFrom = (template: Row, newText: string, bigVisual = false) => {
  const parsed: unknown = JSON.parse(template.body_json);
  if (!isBody(parsed)) throw new Error("An entry's body is not an object.");
  const body: Record<string, unknown> = { ...parsed, commandId: null };
  if ("text" in body) body["text"] = newText;
  const visual = body["visual"];
  if (bigVisual && isBody(visual) && typeof visual["html"] === "string") {
    const rows = Array.from(
      { length: 250 },
      (_, i) =>
        `<div style="height:8px;margin:2px 0;background:var(--accent,#69f);width:${(i * 37) % 100}%" title="row ${i} ${text(20, 60)}"></div>`,
    ).join("");
    body["visual"] = { ...visual, html: visual["html"].replace("</body>", `${rows}</body>`) };
  }
  return JSON.stringify(body);
};

/**
 * Clones the entries the server wrote until each target holds its share.
 * Run with the server stopped. The clones follow the real entries, so the
 * newest a conversation shows are clones of every kind.
 */
const multiply = (
  database: string,
  bots: ReadonlyArray<{ readonly id: BotId }>,
  rooms: ReadonlyArray<{ readonly id: RoomId }>,
  shape: Shape,
) => {
  const db = new NodeSqlite.DatabaseSync(database);
  try {
    db.exec("PRAGMA foreign_keys = ON");
    const rows = db
      .prepare("SELECT kind, author_kind, body_json FROM entries ORDER BY seq")
      .all()
      .flatMap((row) => (isRow(row) ? [row] : []));
    const template = (name: string, matches: (row: Row) => boolean) => {
      const found = rows.find(matches);
      if (found === undefined) throw new Error(`The seed wrote no ${name} to clone.`);
      return found;
    };
    const message = (row: Row, author: string) =>
      row.kind === "message" && row.author_kind === author;
    const operatorText = template(
      "operator text",
      (row) => message(row, "operator") && row.body_json.includes('"attachments":[]'),
    );
    const operatorPhotos = template(
      "operator photo",
      (row) => message(row, "operator") && row.body_json.includes('"mediaType":"image'),
    );
    const botText = template(
      "bot text",
      (row) =>
        message(row, "bot") &&
        row.body_json.includes('"attachments":[]') &&
        !row.body_json.includes('"visual"'),
    );
    const botPhoto = template(
      "bot photo",
      (row) => message(row, "bot") && row.body_json.includes('"mediaType":"image'),
    );
    const botVisual = template(
      "visual",
      (row) => row.kind === "message" && row.body_json.includes('"visual"'),
    );
    const question = template("question", (row) => row.kind === "question");

    const members = new Map<string, ReadonlyArray<string>>(
      rooms.map((room) => [
        room.id,
        db
          .prepare("SELECT bot_id FROM room_members WHERE room_id = ?")
          .all(room.id)
          .flatMap((row) => (typeof row["bot_id"] === "string" ? [row["bot_id"]] : [])),
      ]),
    );
    const plan: ReadonlyArray<{
      readonly column: "conversation_bot_id" | "room_id";
      readonly id: string;
      readonly count: number;
    }> = [
      ...bots.map((bot, index) => ({
        column: "conversation_bot_id" as const,
        id: bot.id,
        count: index === 0 ? shape.big : index < 5 ? shape.long : shape.short,
      })),
      ...rooms.map((room) => ({ column: "room_id" as const, id: room.id, count: shape.room })),
    ];

    let inserted = 0;
    db.exec("BEGIN");
    for (const { column, id, count } of plan) {
      const insert = db.prepare(
        `INSERT INTO entries (id, ${column}, position, author_kind, author_bot_id, body_json, created_at, updated_at, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const last = db
        .prepare(`SELECT coalesce(max(position), -1) AS last FROM entries WHERE ${column} = ?`)
        .get(id);
      const base = (typeof last?.["last"] === "number" ? last["last"] : -1) + 1;
      let at = Date.UTC(2025, 11, 1);
      const recent: Array<string> = [];
      for (let index = 0; index < count; index++) {
        at += between(30, 1800) * 1000;
        const roll = random();
        const author = column === "conversation_bot_id" ? id : pick(members.get(id) ?? []);
        const clone: {
          readonly author: "operator" | "bot";
          readonly bot: string | null;
          readonly body: string;
          readonly kind: "message" | "question";
        } =
          roll < 0.4
            ? {
                author: "operator",
                bot: null,
                body: bodyFrom(operatorText, text(15, 300)),
                kind: "message",
              }
            : roll < 0.42
              ? {
                  author: "operator",
                  bot: null,
                  body: bodyFrom(operatorPhotos, text(5, 60)),
                  kind: "message",
                }
              : roll < 0.43
                ? {
                    author: "bot",
                    bot: author,
                    body: bodyFrom(botPhoto, text(10, 120)),
                    kind: "message",
                  }
                : roll < 0.437
                  ? {
                      author: "bot",
                      bot: author,
                      body: bodyFrom(botVisual, text(10, 80), true),
                      kind: "message",
                    }
                  : roll < 0.44 && column === "conversation_bot_id"
                    ? { author: "bot", bot: author, body: question.body_json, kind: "question" }
                    : {
                        author: "bot",
                        bot: author,
                        body: bodyFrom(botText, text(40, 900)),
                        kind: "message",
                      };
        const created = new Date(at).toISOString();
        const entry = entryId();
        insert.run(
          entry,
          id,
          base + index,
          clone.author,
          clone.bot,
          clone.body,
          created,
          created,
          clone.kind,
        );
        if (clone.kind === "message" && index >= count - 400) recent.push(entry);
        inserted++;
      }
      // Reactions on a few recent messages.
      const react = db.prepare(
        "INSERT OR IGNORE INTO reactions VALUES (?, 'operator', NULL, ?, ?)",
      );
      for (let index = 0; index < Math.min(30, recent.length); index++)
        react.run(pick(recent), "👍", new Date(at).toISOString());
    }
    db.exec("COMMIT");
    return inserted;
  } finally {
    db.close();
  }
};

export interface SeedOptions {
  readonly ports: Ports;
  readonly shape: Shape;
  readonly commit: string;
}

export const seed = async (paths: FixturePaths, options: SeedOptions): Promise<Fixture> => {
  NodeFS.mkdirSync(paths.root, { recursive: true });
  const browser = await chromium.launch({ executablePath: chromiumPath(), headless: true });
  const photos = await drawPhotos(browser).finally(() => browser.close());

  const server = await startServer(paths, options.ports, NodePath.join(paths.root, "seed.log"));
  let made: Effect.Success<ReturnType<typeof throughTheServer>>;
  try {
    console.log("Seeding through the server; the engine's first start downloads it…");
    made = await Effect.runPromise(throughTheServer(server.origin, paths.home, photos));
    console.log("Pairing the browser profile…");
    await pairBrowser(server.origin, paths.home, paths.profile);
  } finally {
    await server.stop();
  }

  console.log("Multiplying the entries…");
  const database = NodePath.join(paths.home, HOME_ENTRIES.database);
  const inserted = multiply(database, made.bots, made.rooms, options.shape);
  NodeFS.rmSync(paths.database, { force: true });
  const db = new NodeSqlite.DatabaseSync(database);
  try {
    db.exec(`VACUUM INTO '${paths.database.replaceAll("'", "''")}'`);
  } finally {
    db.close();
  }

  const counts = new NodeSqlite.DatabaseSync(paths.database, { readOnly: true });
  const entriesOf = (column: string, id: string) => {
    const row = counts.prepare(`SELECT count(*) AS n FROM entries WHERE ${column} = ?`).get(id);
    return typeof row?.["n"] === "number" ? row["n"] : 0;
  };
  const total = counts.prepare("SELECT count(*) AS n FROM entries").get();
  const botTarget = (index: number): Target => {
    const bot = made.bots[index];
    if (bot === undefined) throw new Error(`No bot ${index}.`);
    return {
      name: bot.name,
      key: `bot:${bot.id}`,
      entries: entriesOf("conversation_bot_id", bot.id),
    };
  };
  const firstRoom = made.rooms[0];
  if (firstRoom === undefined) throw new Error("No room.");
  const fixture: Fixture = {
    version: 1,
    commit: options.commit,
    ports: options.ports,
    token: made.token,
    bots: made.bots.length,
    rooms: made.rooms.length,
    entries: typeof total?.["n"] === "number" ? total["n"] : inserted,
    big: botTarget(0),
    second: botTarget(1),
    room: {
      name: firstRoom.name,
      key: `room:${firstRoom.id}`,
      entries: entriesOf("room_id", firstRoom.id),
    },
    switches: [2, 3, 4, 5, 1].map(botTarget),
    small: botTarget(10),
  };
  counts.close();
  writeFixture(paths, fixture);
  return fixture;
};
