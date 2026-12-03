// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off -- a tool run by plain Node, outside any Effect program.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeTimers from "node:timers/promises";
import * as NodeZlib from "node:zlib";
import { HTTP_PATHS, SocketTicketGrant } from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { entryTarget, type Fixture, idOf, type Target } from "./fixture.ts";
import { connect, type Reply } from "./rawRpc.ts";
import type { Samples } from "./report.ts";

// The server's side, over a bare RPC socket on loopback: how long each read a
// client starts with takes to its first frame, how large those frames are raw
// and deflated, and how long a message takes to be accepted.

const REPEATS = 20;
const SENDS = 6;

const Snapshot = Schema.TaggedStruct("snapshot", {
  sequence: Schema.Unknown,
  entries: Schema.Array(Schema.Struct({ order: Schema.Unknown })),
});
const decodeSnapshot = Schema.decodeUnknownOption(Snapshot);
/** A roster snapshot's version, which a server that resumes the roster sends. */
const decodeRosterVersion = Schema.decodeUnknownOption(
  Schema.TaggedStruct("snapshot", { version: Schema.String }),
);
const decodeGrant = Schema.decodeUnknownSync(Schema.toCodecJson(SocketTicketGrant));

/** The first value of a stream's first chunk. */
const firstValue = (reply: Reply) =>
  reply.message._tag === "Chunk" ? reply.message.values[0] : undefined;

/**
 * Whether the server takes up `permessage-deflate` when a client offers it, as
 * browsers do: the extension its upgrade answer names, or "".
 */
const negotiated = async (origin: string, token: string) => {
  const grant = decodeGrant(
    await (
      await fetch(`${origin}${HTTP_PATHS.socketTicket}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      })
    ).json(),
  );
  const url = new URL(HTTP_PATHS.rpc, origin);
  url.searchParams.set("ticket", grant.ticket);
  return new Promise<string>((resolve, reject) => {
    const request = NodeHttp.request(url, {
      headers: {
        connection: "Upgrade",
        upgrade: "websocket",
        "sec-websocket-version": "13",
        "sec-websocket-key": NodeCrypto.randomBytes(16).toString("base64"),
        "sec-websocket-extensions": "permessage-deflate; client_max_window_bits",
      },
    });
    request.on("upgrade", (response, socket) => {
      socket.destroy();
      const header = response.headers["sec-websocket-extensions"];
      resolve(typeof header === "string" ? header : "");
    });
    request.on("response", (response) => {
      response.resume();
      reject(new Error(`The socket's upgrade was answered ${response.statusCode}.`));
    });
    request.on("error", reject);
    request.end();
  });
};

export const runServerTimings = async (origin: string, fixture: Fixture, samples: Samples) => {
  for (let index = 0; index < 5; index++) {
    const connection = await connect(origin, fixture.token);
    samples.add("server.connect.info", "ms", connection.infoMs);
    samples.add("server.connect.ticket", "ms", connection.ticketMs);
    samples.add("server.connect.open", "ms", connection.openMs);
    connection.close();
  }
  const extension = await negotiated(origin, fixture.token);
  samples.add("wire.deflateNegotiated", "count", extension.includes("permessage-deflate") ? 1 : 0);

  const rpc = await connect(origin, fixture.token);
  try {
    const frames: Array<string> = [];
    const wire = (name: string, frame: string) => {
      frames.push(frame);
      samples.add(`wire.${name}.raw`, "B", Buffer.byteLength(frame));
      samples.add(`wire.${name}.deflated`, "B", NodeZlib.deflateRawSync(frame).length);
    };

    let roster: Reply | undefined;
    for (let index = 0; index < REPEATS; index++) {
      roster = await rpc.first("roster.subscribe", null);
      samples.add("server.roster.snapshot", "ms", roster.ms);
    }
    if (roster !== undefined) {
      wire("roster", roster.frame);
      // A reconnect resumes from the version it holds: what changed since, here nearly nothing.
      const held = decodeRosterVersion(firstValue(roster));
      if (Option.isSome(held)) {
        let resumed: Reply | undefined;
        for (let index = 0; index < REPEATS; index++) {
          resumed = await rpc.first("roster.subscribe", { after: held.value.version });
          samples.add("server.roster.resume", "ms", resumed.ms);
        }
        if (resumed !== undefined) wire("rosterResume", resumed.frame);
      }
    }

    const reads = async (name: string, target: Target) => {
      const payload = entryTarget(target);
      let snapshot: Reply | undefined;
      for (let index = 0; index < REPEATS; index++) {
        snapshot = await rpc.first("entries.subscribe", { target: payload, after: null });
        samples.add(`server.${name}.snapshot`, "ms", snapshot.ms);
      }
      if (snapshot === undefined) return;
      wire(name, snapshot.frame);
      const decoded = decodeSnapshot(firstValue(snapshot));
      if (Option.isNone(decoded)) return;
      const oldest = decoded.value.entries[0]?.order;
      if (oldest !== undefined)
        for (let index = 0; index < REPEATS; index++) {
          const page = await rpc.first("entries.history", {
            target: payload,
            before: oldest,
            limit: 50,
          });
          samples.add(`server.${name}.history`, "ms", page.ms);
        }
      for (let index = 0; index < REPEATS; index++) {
        const resumed = await rpc.first("entries.subscribe", {
          target: payload,
          after: decoded.value.sequence,
        });
        samples.add(`server.${name}.resume`, "ms", resumed.ms);
      }
    };
    await reads("big", fixture.big);
    await reads("second", fixture.second);
    await reads("room", fixture.room);
    await reads("small", fixture.small);

    // What deflating the frames above costs, as permessage-deflate does at zlib's default level.
    for (let index = 0; index < REPEATS; index++) {
      const start = performance.now();
      for (const frame of frames) NodeZlib.deflateRawSync(frame);
      samples.add("wire.deflateCpu", "ms", performance.now() - start);
    }

    for (let index = 0; index < SENDS; index++) {
      const bot = fixture.switches[index % fixture.switches.length] ?? fixture.small;
      const sent = await rpc.first("message.send", {
        commandId: `speed-bench-${Date.now()}-${index}`,
        target: { _tag: "conversation", botId: idOf(bot) },
        text: `Bench ${index} [[script:speak text=ok]]`,
        attachments: [],
      });
      samples.add("server.send.bot", "ms", sent.ms);
      await NodeTimers.setTimeout(1500);
    }
    for (let index = 0; index < SENDS; index++) {
      const sent = await rpc.first("message.send", {
        commandId: `speed-bench-room-${Date.now()}-${index}`,
        target: entryTarget(fixture.room),
        text: `Room bench ${index}`,
        attachments: [],
      });
      samples.add("server.send.room", "ms", sent.ms);
      await NodeTimers.setTimeout(1500);
    }
  } finally {
    rpc.close();
  }
};
