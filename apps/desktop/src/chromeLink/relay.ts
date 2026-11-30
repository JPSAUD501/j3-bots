// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A process of its own, which the browser starts for each connection: Node alone, quick to start, with nothing but the pipes to pass along.
// @effect-diagnostics globalTimers:off -- and it retries on Node's own timers.
import * as NodeFs from "node:fs";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import { frame } from "./framing.ts";

// J3 Link's native messaging host (decision 0141), as the browser starts it:
// the app's own executable run as Node (`ELECTRON_RUN_AS_NODE`) on this
// script, through the launcher beside it, which names the link file in
// `J3_CHROME_LINK`. It reaches the app at the address the link file names, proves it was set up by the app with the secret
// there, then passes the browser's frames to the app and the app's back, as
// they come. While the app is not running it says so once and tries again,
// holding the browser's first frames meanwhile. It ends when either side
// does.

/** How long between tries to reach an app that is not running. */
const RETRY_MS = 2000;
/** The most the host holds for an app not reached yet, more than the frames before it answers could be. */
const MOST_HELD = 16 * 1024 * 1024;

/** The link file the app writes, read anew at each try: where it listens, and the secret it takes. */
const readLinkFile = (): { readonly address: string; readonly secret: string } | undefined => {
  const file = process.env["J3_CHROME_LINK"];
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

/** The extension that started the host: the browser names its origin first. */
const origin = process.argv[2] ?? "";
let toldClosed = false;
/** What the browser sent before the app was reached, until it is. */
const early: Array<Buffer> = [];
let held = 0;
let reached: NodeNet.Socket | undefined;

const appClosed = () => {
  if (toldClosed) return;
  toldClosed = true;
  process.stdout.write(frame({ _tag: "status", status: "appClosed" }));
};

const reach = () => {
  const link = readLinkFile();
  if (link === undefined) {
    appClosed();
    setTimeout(reach, RETRY_MS);
    return;
  }
  const socket = NodeNet.createConnection(link.address);
  socket.once("error", () => {
    socket.destroy();
    appClosed();
    setTimeout(reach, RETRY_MS);
  });
  socket.once("connect", () => {
    socket.removeAllListeners("error");
    socket.on("error", () => process.exit(0));
    socket.write(`${JSON.stringify({ secret: link.secret, origin })}\n`);
    for (const chunk of early.splice(0)) socket.write(chunk);
    reached = socket;
    socket.pipe(process.stdout);
    socket.on("close", () => process.exit(0));
  });
};

process.stdin.on("data", (chunk: Buffer) => {
  if (reached !== undefined) {
    reached.write(chunk);
    return;
  }
  held += chunk.length;
  if (held > MOST_HELD) process.exit(1);
  early.push(chunk);
});
// The browser closing its end ends the host, once what it sent has reached the app.
process.stdin.on("end", () => {
  if (reached === undefined) process.exit(0);
  else reached.end();
});
process.stdout.on("error", () => process.exit(0));
reach();
