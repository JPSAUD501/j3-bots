// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A local socket or named pipe that only the app's own host reaches, which Effect's platform has no server for.
// @effect-diagnostics globalTimers:off -- the handshake deadline is kept by Node's socket callbacks, outside any Effect program.
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";
import { EXTENSION_ID } from "@j3-bots/chrome-link/protocol";
import * as Effect from "effect/Effect";
import type { NativeConnection } from "./extensionLink.ts";
import { frame, makeFrameReader } from "./framing.ts";

// Where J3 Link's host reaches the app (decision 0141): a Unix socket in the
// app's own folder, or a named pipe on Windows. The host's first line proves
// the app set it up, with the secret the app wrote to the link file only the
// person's account reads, and names the extension the browser started it
// for. Then come the browser's frames, as the browser wrote them.

/** The most bytes of the host's first line. */
const MOST_HANDSHAKE = 4096;
/** How long the host has to say its first line. */
const HANDSHAKE_WITHIN_MS = 5000;
/** The most bytes of one message from the extension, under the 64 MiB the browser allows. */
const MOST_FROM_EXTENSION = 16 * 1024 * 1024;

/** The only extension whose host the app answers. */
export const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}/`;

/** What the app does with a connection the host proved: hears its messages, then that it closed. */
export interface Accepted {
  readonly message: (raw: unknown) => void;
  readonly closed: () => void;
}

const sameSecret = (said: string, secret: string) => {
  const a = Buffer.from(said);
  const b = Buffer.from(secret);
  return a.length === b.length && NodeCrypto.timingSafeEqual(a, b);
};

/** Whether `line` is the host's handshake with `secret`, for J3 Link. */
const provesHost = (line: string, secret: string): boolean => {
  try {
    const parsed: unknown = JSON.parse(line);
    if (typeof parsed !== "object" || parsed === null) return false;
    const said: unknown = Reflect.get(parsed, "secret");
    const origin: unknown = Reflect.get(parsed, "origin");
    return typeof said === "string" && sameSecret(said, secret) && origin === EXTENSION_ORIGIN;
  } catch {
    return false;
  }
};

const serve = (
  socket: NodeNet.Socket,
  secret: string,
  accept: (connection: NativeConnection) => Accepted,
) => {
  let line = Buffer.alloc(0);
  let accepted: Accepted | undefined;
  const reader = makeFrameReader(MOST_FROM_EXTENSION);
  const deadline = setTimeout(() => socket.destroy(), HANDSHAKE_WITHIN_MS);

  const connection: NativeConnection = {
    post: (message) => {
      if (!socket.destroyed) socket.write(frame(message));
    },
    close: () => socket.end(),
  };

  const frames = (bytes: Buffer) => {
    const read = reader.push(bytes);
    for (const message of read.messages) accepted?.message(message);
    if (read.fault !== undefined) socket.destroy();
  };

  socket.on("data", (chunk: Buffer) => {
    if (accepted !== undefined) return frames(chunk);
    line = Buffer.concat([line, chunk]);
    const end = line.indexOf(0x0a);
    if (end === -1) {
      if (line.length > MOST_HANDSHAKE) socket.destroy();
      return;
    }
    clearTimeout(deadline);
    if (end > MOST_HANDSHAKE || !provesHost(line.subarray(0, end).toString("utf8"), secret)) {
      socket.destroy();
      return;
    }
    accepted = accept(connection);
    frames(line.subarray(end + 1));
  });
  socket.on("error", () => socket.destroy());
  socket.on("close", () => {
    clearTimeout(deadline);
    accepted?.closed();
  });
};

/**
 * Listens at `address` for as long as the scope lasts, and hands `accept`
 * each connection whose host proves itself with `secret`.
 */
export const listen = Effect.fn("ChromeLink.listen")(function* (options: {
  readonly address: string;
  readonly secret: string;
  readonly accept: (connection: NativeConnection) => Accepted;
}) {
  const sockets = new Set<NodeNet.Socket>();
  return yield* Effect.acquireRelease(
    Effect.callback<NodeNet.Server, Error>((resume) => {
      const server = NodeNet.createServer((socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        serve(socket, options.secret, options.accept);
      });
      server.once("error", (error) => resume(Effect.fail(error)));
      server.listen(options.address, () => {
        server.removeAllListeners("error");
        server.on("error", () => undefined);
        resume(Effect.succeed(server));
      });
    }),
    // The app's end closes every host's connection: each browser's link waits for the next run.
    (server) =>
      Effect.sync(() => {
        server.close();
        for (const socket of sockets) socket.destroy();
      }),
  );
});
