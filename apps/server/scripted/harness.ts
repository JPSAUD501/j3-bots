// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import {
  type BotId,
  type BotState,
  type EntryTarget,
  HTTP_PATHS,
  J3Rpcs,
  PairRequest,
  PairResult,
  type ReceivedEntry,
} from "@j3-bots/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as AdminClient from "../src/admin/AdminClient.ts";
import { HOME_ENTRIES } from "../src/home/entries.ts";
import { freePort, searchPathWithoutNode } from "../smoke/host.ts";

// What the scripted end-to-end tests share: a development server of this
// checkout, in a scratch home, on the pinned engine, with bots on the scripted
// agent only, and a paired device's client of it. Needs the network the first
// time, to download the engine.

const ENGINE_READY_WITHIN = Duration.minutes(10);
/** How long a test waits for what the bots do. */
export const BOTS_WITHIN = Duration.minutes(3);

const SERVER = `${import.meta.dirname}/../src/bin.ts`;
const SCRIPTED_AGENT = `${import.meta.dirname}/../../../packages/engine-t3/scripted-agent/agent.ts`;

/** The services a scripted test runs on. */
export const services = Layer.mergeAll(
  NodeServices.layer,
  FetchHttpClient.layer,
  AdminClient.layer.pipe(Layer.provide(NodeServices.layer)),
);

/**
 * Starts the server for as long as the scope lasts, pairs a device with it,
 * and waits for the engine and the scripted agent to be ready. The server's
 * log goes to the test's.
 */
export const startServer = Effect.fn("scripted.startServer")(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scratch = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "j3-scripted-" }));
  const home = path.join(scratch, "home");
  const userHome = path.join(scratch, "user");
  yield* fs.makeDirectory(userHome);

  // Claude Code and Codex are stand-ins that fail, so none of the machine's
  // own harnesses runs, nor writes in the scratch home while it is removed.
  const env: Record<string, string> = {
    PATH: yield* searchPathWithoutNode(path.join(scratch, "commands"), {
      claude: "exit 1",
      codex: "exit 1",
      gh: "exit 1",
    }),
    HOME: userHome,
    J3_HOME: home,
    J3_HOST: "127.0.0.1",
    J3_PORT: String(yield* freePort),
    J3_TOOL_PORT: String(yield* freePort),
    J3_ENGINE_PORT: String(yield* freePort),
    J3_SCRIPTED_AGENT: path.resolve(SCRIPTED_AGENT),
  };
  yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
    ChildProcess.make(process.execPath, [SERVER, "serve"], {
      env,
      extendEnv: true,
      stdin: "ignore",
      stdout: "inherit",
      stderr: "inherit",
      killSignal: "SIGTERM",
      forceKillAfter: "30 seconds",
    }),
  );
  const admin = yield* AdminClient.AdminClient;
  const socket = path.join(home, HOME_ENTRIES.adminSocket);
  const status = yield* admin.status(socket).pipe(
    Effect.flatMap((found) => Effect.fromOption(found)),
    Effect.retry(Schedule.spaced("500 millis")),
    Effect.timeout("1 minute"),
  );
  const origin = `http://127.0.0.1:${status.listener.port}`;

  // A device pairs and opens the client socket.
  const http = yield* HttpClient.HttpClient;
  const grant = yield* admin
    .startPairing(socket, { unlock: false })
    .pipe(Effect.flatMap((found) => Effect.fromOption(found)));
  if (grant._tag !== "granted") return yield* Effect.die("pairing is locked on a new server");
  const paired = yield* HttpClientRequest.post(`${origin}${HTTP_PATHS.pair}`).pipe(
    HttpClientRequest.schemaBodyJson(PairRequest)({ code: grant.code, name }),
    Effect.flatMap(http.execute),
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(PairResult)),
  );
  const protocol = yield* Layer.build(
    RpcClient.layerProtocolSocket().pipe(
      Layer.provide(
        NodeSocket.layerWebSocket(`ws://127.0.0.1:${status.listener.port}${HTTP_PATHS.rpc}`, {
          headers: { authorization: `Bearer ${paired.token}` },
        }),
      ),
      Layer.provide(RpcSerialization.layerJson),
    ),
  );
  const client = yield* RpcClient.make(J3Rpcs).pipe(Effect.provide(protocol));

  yield* client["engine.subscribe"]().pipe(
    Stream.filter(
      (current) =>
        current.state._tag === "ready" &&
        current.providers.some(
          (provider) => provider.id === "scripted" && provider.status._tag === "ready",
        ),
    ),
    Stream.runHead,
    Effect.flatMap((found) => Effect.fromOption(found)),
    Effect.timeout(ENGINE_READY_WITHIN),
  );

  /** The target's entries, oldest first, once `done` holds for them. */
  const entriesWhen = (
    target: EntryTarget,
    done: (entries: ReadonlyArray<ReceivedEntry>) => boolean,
  ) =>
    client["entries.subscribe"]({ target, after: null }).pipe(
      // Nothing is known of the target until its snapshot.
      Stream.scan(
        (): ReadonlyMap<string, ReceivedEntry> | null => null,
        (held, frame) => {
          const next = new Map(frame._tag === "snapshot" || held === null ? [] : held);
          for (const entry of frame._tag === "snapshot" ? frame.entries : frame.upsert) {
            next.set(entry.id, entry);
          }
          return next;
        },
      ),
      Stream.filter((held) => held !== null),
      Stream.map((held) => [...held.values()].toSorted((a, b) => a.order - b.order)),
      Stream.filter(done),
      Stream.runHead,
      Effect.flatMap((found) => Effect.fromOption(found)),
      Effect.timeout(BOTS_WITHIN),
    );

  /** Waits until the roster shows the bot idle. */
  const idle = (botId: BotId) =>
    client["roster.subscribe"]().pipe(
      Stream.scan(
        (): ReadonlyMap<string, BotState> => new Map(),
        (held, frame) => {
          const next = new Map(frame._tag === "snapshot" ? [] : held);
          for (const item of frame._tag === "snapshot" ? frame.items : frame.upsert) {
            if (item._tag === "bot") next.set(item.bot.id, item.bot.state);
          }
          return next;
        },
      ),
      Stream.filter((states) => states.get(botId)?._tag === "idle"),
      Stream.runHead,
      Effect.flatMap((found) => Effect.fromOption(found)),
      Effect.timeout(BOTS_WITHIN),
    );

  return { client, home, entriesWhen, idle };
});

/** The text of a message entry. */
export const textOf = (entry: ReceivedEntry | undefined) =>
  entry?._tag === "message" ? entry.text : null;

/** The bots' messages among the entries, as their author and text. */
export const botMessages = (entries: ReadonlyArray<ReceivedEntry>) =>
  entries.flatMap((entry) =>
    entry._tag === "message" && entry.author._tag === "bot"
      ? [[entry.author.botId, entry.text] as const]
      : [],
  );

/** The notice of a notice entry. */
export const noticeOf = (entry: ReceivedEntry | undefined) =>
  entry?._tag === "notice" ? entry.notice : null;
