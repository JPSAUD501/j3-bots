// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The relay runs on Node's streams, the browser's pipes, which the test plays.
// @effect-diagnostics globalTimers:off globalDate:off -- the test waits on the relay, and the app's socket, in real time.
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { PassThrough } from "node:stream";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { frame, makeFrameReader } from "./framing.ts";
import { type Accepted, EXTENSION_ORIGIN, listen } from "./listener.ts";
import type { NativeConnection } from "./extensionLink.ts";
import { relay } from "./relay.ts";

// The host as a browser starts it, against the app's listener: the relay,
// with the browser's pipes, which the test plays. The browser closing its end
// stops a relay still trying to reach the app.

const folders: Array<string> = [];
const inputs: Array<PassThrough> = [];

afterEach(() => {
  for (const input of inputs.splice(0)) input.end();
  for (const folder of folders.splice(0)) NodeFs.rmSync(folder, { recursive: true, force: true });
});

/** A folder of the app's own, with the link file naming `secret`. */
const appFolder = (secret: string) => {
  const folder = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "j3-link-"));
  folders.push(folder);
  const address = NodePath.join(folder, "link.sock");
  const linkFile = NodePath.join(folder, "link.json");
  NodeFs.writeFileSync(linkFile, JSON.stringify({ address, secret }));
  return { address, linkFile };
};

/** The host as the browser starts it, and the messages it writes back. */
const startHost = (linkFile: string) => {
  const input = new PassThrough();
  const output = new PassThrough();
  inputs.push(input);
  const reader = makeFrameReader(1024 * 1024);
  const heard: Array<unknown> = [];
  output.on("data", (chunk: Buffer) => heard.push(...reader.push(chunk).messages));
  const exited = new Promise<number>((end) =>
    relay({ origin: EXTENSION_ORIGIN, linkFile, input, output, end }),
  );
  return {
    heard,
    exited,
    say: (message: unknown) => input.write(frame(message)),
    close: () => input.end(),
  };
};

const until = async (holds: () => boolean, within = 8000) => {
  const deadline = Date.now() + within;
  while (!holds()) {
    if (Date.now() > deadline) throw new Error("It never happened.");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

/** Runs `test` while the app listens at `address` with `secret`; `accept` takes each proven host. */
const whileListening = (
  options: {
    readonly address: string;
    readonly secret: string;
    readonly accept: (connection: NativeConnection) => Accepted;
  },
  test: () => Promise<void>,
) => Effect.runPromise(Effect.scoped(Effect.andThen(listen(options), Effect.promise(test))));

describe("J3 Link's host", () => {
  it("passes the browser's frames to the app and the app's back", async () => {
    const secret = "secret-of-the-app-0001";
    const { address, linkFile } = appFolder(secret);
    const got: Array<unknown> = [];
    await whileListening(
      {
        address,
        secret,
        accept: (connection) => ({
          message: (message) => {
            got.push(message);
            connection.post({ _tag: "status", status: "linked" });
          },
          closed: () => undefined,
        }),
      },
      async () => {
        const host = startHost(linkFile);
        host.say({ _tag: "hello", n: 1 });
        await until(() => host.heard.length > 0);
        expect(got).toEqual([{ _tag: "hello", n: 1 }]);
        expect(host.heard).toEqual([{ _tag: "status", status: "linked" }]);
        // The browser closing its end ends the host.
        host.close();
        expect(await host.exited).toBe(0);
      },
    );
  });

  it("is refused by the app without the app's secret", async () => {
    const { address, linkFile } = appFolder("not-the-secret-000001");
    const got: Array<unknown> = [];
    await whileListening(
      {
        address,
        secret: "secret-of-the-app-0002",
        accept: () => ({ message: (message) => void got.push(message), closed: () => undefined }),
      },
      async () => {
        const host = startHost(linkFile);
        host.say({ _tag: "hello", n: 2 });
        await host.exited;
        expect(got).toEqual([]);
      },
    );
  });

  it("says the app is closed, and holds the browser's frames until the app is there", async () => {
    const secret = "secret-of-the-app-0003";
    const { address, linkFile } = appFolder(secret);
    const host = startHost(linkFile);
    host.say({ _tag: "hello", n: 3 });
    await until(() => host.heard.length > 0);
    expect(host.heard).toEqual([{ _tag: "status", status: "appClosed" }]);
    const got: Array<unknown> = [];
    await whileListening(
      {
        address,
        secret,
        accept: () => ({ message: (message) => void got.push(message), closed: () => undefined }),
      },
      () => until(() => got.length > 0),
    );
    expect(got).toEqual([{ _tag: "hello", n: 3 }]);
  });
});
