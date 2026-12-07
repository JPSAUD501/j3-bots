// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The relay a browser starts for each connection: nothing but the pipes to pass along, on Node's own streams.
// @effect-diagnostics globalTimers:off -- and it retries on Node's own timers.
import * as NodeFs from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import type { Readable, Writable } from "node:stream";
import { frame } from "./framing.ts";

// J3 Link's native messaging host (decision 0141), as the browser starts it:
// the app's own executable in relay mode (relayMode.ts), through the
// launcher, which names the link file. It reaches the app at the address the
// link file names, proves it was set up by the app with the secret there,
// then passes the browser's frames to the app and the app's back, as they
// come. While the app is not running it says so once and tries again,
// holding the browser's first frames meanwhile. It ends when either side
// does.

/** How long between tries to reach an app that is not running. */
const RETRY_MS = 2000;
/** The most the host holds for an app not reached yet, more than the frames before it answers could be. */
const MOST_HELD = 16 * 1024 * 1024;

/** The link file the app writes, read anew at each try: where it listens, and the secret it takes. */
const readLinkFile = (
  file: string | undefined,
): { readonly address: string; readonly secret: string } | undefined => {
  if (file === undefined || !NodePath.isAbsolute(file)) return undefined;
  try {
    const parsed: unknown = JSON.parse(NodeFs.readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const address: unknown = Reflect.get(parsed, "address");
    const secret: unknown = Reflect.get(parsed, "secret");
    return typeof address === "string" && typeof secret === "string"
      ? { address, secret }
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Relays between the browser, on `input` and `output`, and the app, until
 * either ends; then calls `end` once, with 0, or 1 when the browser sent more
 * than the relay holds for an app not reached yet.
 */
export const relay = (options: {
  /** The extension that started the host: the browser names its origin first. */
  readonly origin: string;
  /** The link file's path, as the launcher names it. */
  readonly linkFile: string | undefined;
  readonly input: Readable;
  readonly output: Writable;
  readonly end: (code: number) => void;
}): void => {
  const { input, output } = options;
  let ended = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let toldClosed = false;
  /** What the browser sent before the app was reached, until it is. */
  const early: Array<Buffer> = [];
  let held = 0;
  let reached: NodeNet.Socket | undefined;

  const end = (code: number) => {
    if (ended) return;
    ended = true;
    clearTimeout(retry);
    options.end(code);
  };

  const appClosed = () => {
    if (toldClosed) return;
    toldClosed = true;
    output.write(frame({ _tag: "status", status: "appClosed" }));
  };

  const tryAgain = () => {
    appClosed();
    if (!ended) retry = setTimeout(reach, RETRY_MS);
  };

  const reach = () => {
    const link = readLinkFile(options.linkFile);
    if (link === undefined) {
      tryAgain();
      return;
    }
    const socket = NodeNet.createConnection(link.address);
    socket.once("error", () => {
      socket.destroy();
      tryAgain();
    });
    socket.once("connect", () => {
      if (ended) {
        socket.destroy();
        return;
      }
      socket.removeAllListeners("error");
      socket.on("error", () => end(0));
      socket.write(`${JSON.stringify({ secret: link.secret, origin: options.origin })}\n`);
      for (const chunk of early.splice(0)) socket.write(chunk);
      reached = socket;
      socket.pipe(output);
      socket.on("close", () => end(0));
    });
  };

  input.on("data", (chunk: Buffer) => {
    if (reached !== undefined) {
      reached.write(chunk);
      return;
    }
    held += chunk.length;
    if (held > MOST_HELD) end(1);
    else early.push(chunk);
  });
  // The browser closing its end ends the host, once what it sent has reached the app.
  input.on("end", () => {
    if (reached === undefined) end(0);
    else reached.end();
  });
  output.on("error", () => end(0));
  reach();
};
