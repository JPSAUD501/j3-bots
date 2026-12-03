// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalFetch:off -- a tool run by plain Node, outside any Effect program.
import { HTTP_PATHS, ServerInfo, SocketTicketGrant } from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// The RPC socket as the server sees it, with no client library between: each
// call's time to its first frame and the frames' exact sizes, as the socket
// wrote them. It speaks Effect RPC's JSON protocol, as a client does.

const RequestId = Schema.Union([Schema.String, Schema.Number]);
const Incoming = Schema.Union([
  Schema.TaggedStruct("Chunk", { requestId: RequestId, values: Schema.Array(Schema.Unknown) }),
  Schema.TaggedStruct("Exit", { requestId: RequestId, exit: Schema.Unknown }),
  Schema.TaggedStruct("Ping", {}),
]);
type Incoming = typeof Incoming.Type;
const decodeOne = Schema.decodeUnknownOption(Incoming);
const decodeInfo = Schema.decodeUnknownSync(Schema.toCodecJson(ServerInfo));
const decodeGrant = Schema.decodeUnknownSync(Schema.toCodecJson(SocketTicketGrant));

/** The messages one frame carries: one, or a batch. */
const messagesOf = (text: string): ReadonlyArray<Incoming> => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const items: ReadonlyArray<unknown> = Array.isArray(parsed) ? parsed : [parsed];
  return items.flatMap((item) => Option.toArray(decodeOne(item)));
};

export interface Reply {
  /** From the request leaving to the frame that answered it. */
  readonly ms: number;
  /** The answering frame, as sent. */
  readonly frame: string;
  /** A stream's first chunk's values, or a call's exit. */
  readonly message: Incoming;
}

export interface Connected {
  /** `GET /api/server`, the ticket and the socket's open, each in ms. */
  readonly infoMs: number;
  readonly ticketMs: number;
  readonly openMs: number;
  readonly protocolVersion: number;
  /** What the server answered the socket's extension offer: `permessage-deflate`, or "". */
  readonly extensions: string;
  /** Resolves with a stream's first chunk, then interrupts it; or with a call's exit. */
  readonly first: (tag: string, payload: unknown) => Promise<Reply>;
  readonly close: () => void;
}

export const connect = async (origin: string, token: string): Promise<Connected> => {
  const t0 = performance.now();
  const info = decodeInfo(await (await fetch(`${origin}${HTTP_PATHS.server}`)).json());
  const t1 = performance.now();
  const grant = decodeGrant(
    await (
      await fetch(`${origin}${HTTP_PATHS.socketTicket}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
      })
    ).json(),
  );
  const t2 = performance.now();
  const url = new URL(HTTP_PATHS.rpc, origin.replace(/^http/, "ws"));
  url.searchParams.set("ticket", grant.ticket);
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve(), { once: true });
    socket.addEventListener("error", () => reject(new Error("The RPC socket did not open.")), {
      once: true,
    });
  });
  const t3 = performance.now();

  let nextId = 1;
  const waiting = new Map<string, (reply: Reply) => void>();
  const sent = new Map<string, number>();
  socket.addEventListener("message", (event: MessageEvent<unknown>) => {
    const at = performance.now();
    const text =
      typeof event.data === "string"
        ? event.data
        : event.data instanceof ArrayBuffer
          ? new TextDecoder().decode(event.data)
          : null;
    if (text === null) return;
    for (const message of messagesOf(text)) {
      if (message._tag === "Ping") {
        socket.send(JSON.stringify({ _tag: "Pong" }));
        continue;
      }
      const id = String(message.requestId);
      if (message._tag === "Chunk") socket.send(JSON.stringify({ _tag: "Ack", requestId: id }));
      const resolve = waiting.get(id);
      if (resolve === undefined) continue;
      waiting.delete(id);
      if (message._tag === "Chunk")
        socket.send(JSON.stringify({ _tag: "Interrupt", requestId: id }));
      resolve({ ms: at - (sent.get(id) ?? at), frame: text, message });
    }
  });

  return {
    infoMs: t1 - t0,
    ticketMs: t2 - t1,
    openMs: t3 - t2,
    protocolVersion: info.protocolVersion,
    extensions: socket.extensions,
    first: (tag, payload) =>
      new Promise<Reply>((resolve) => {
        const id = String(nextId++);
        waiting.set(id, resolve);
        sent.set(id, performance.now());
        socket.send(JSON.stringify({ _tag: "Request", id, tag, payload, headers: [] }));
      }),
    close: () => socket.close(),
  };
};
