// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- a native host is a program of its own, started and spoken to over its standard streams, as Chrome does.
import * as NodeChildProcess from "node:child_process";
import * as NodeFs from "node:fs/promises";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { frame, makeFrameReader } from "../../chromeLink/framing.ts";
import type { Loaded } from "./loaded.ts";
import { ApiError, refuse, type Router } from "./router.ts";

// Native messaging (decision 0178): an extension with the `nativeMessaging`
// permission talks to a program on the computer, a native host, which its
// manifest names, over the host's standard input and output, each message
// in a frame (`chromeLink/framing.ts`). The host's manifest is looked for
// where Chrome looks for it, so a host made for Chrome works here as it is;
// the app's own folder of data is looked in last
// (**Read**, https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).

/** A host's name, as Chrome takes one: lowercase words of letters, digits and `_`, joined by dots. */
const HOST_NAME = /^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/;
/** The largest message a host may send: Chrome's 1 MB. */
const LARGEST_FROM_HOST = 1024 * 1024;
/** The largest message an extension may send a host: Chrome's 64 MiB. */
const LARGEST_TO_HOST = 64 * 1024 * 1024;
/** How long a host has to end once its port is closed, before it is ended. */
const EXIT_GRACE_MS = 2_000;

const HostManifest = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
  type: Schema.Literal("stdio"),
  allowed_origins: Schema.Array(Schema.String),
});
const decodeManifest = Schema.decodeUnknownOption(Schema.fromJsonString(HostManifest));
/** A message from an extension's world, as the JSON text it sends. */
const decodeMessage = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

/** Chrome's messages, as an extension reads them in `runtime.lastError`. */
const NOT_FOUND = "Specified native messaging host not found.";
const FORBIDDEN = "Access to the specified native messaging host is forbidden.";
const EXITED = "Native host has exited.";
const BROKEN = "Error when communicating with the native messaging host.";

/**
 * The folders a host's manifest is read from on Linux and macOS: Chrome's,
 * the person's before the machine's, as Chrome looks (**Read** in Chromium
 * c80493afbd9b, `chrome/browser/extensions/api/messaging/launch_context_posix.cc`),
 * then the app's own.
 */
const manifestFolders = (userData: string): ReadonlyArray<string> => {
  const home = NodeOs.homedir();
  if (process.platform === "darwin")
    return [
      NodePath.join(home, "Library/Application Support/Google/Chrome/NativeMessagingHosts"),
      "/Library/Google/Chrome/NativeMessagingHosts",
      NodePath.join(userData, "NativeMessagingHosts"),
    ];
  const configHome = process.env.XDG_CONFIG_HOME ?? NodePath.join(home, ".config");
  return [
    NodePath.join(configHome, "google-chrome/NativeMessagingHosts"),
    "/etc/opt/chrome/native-messaging-hosts",
    NodePath.join(userData, "NativeMessagingHosts"),
  ];
};

/**
 * The default value of the registry key `key`, a path, or nothing. `reg`
 * names the default value in the system's own language, so the value is
 * read by its type, the one `REG_SZ` on the line after the key.
 */
const registryValue = (key: string, view: "32" | "64") =>
  new Promise<string | null>((resolve) => {
    NodeChildProcess.execFile(
      "reg.exe",
      ["query", key, "/ve", `/reg:${view}`],
      { windowsHide: true, encoding: "utf8" },
      (error, stdout) => {
        if (error !== null) {
          resolve(null);
          return;
        }
        const line = stdout.split(/\r?\n/).find((each) => /\sREG_(?:EXPAND_)?SZ\s/.test(each));
        const value = line?.replace(/^.*?\sREG_(?:EXPAND_)?SZ\s+/, "").trim();
        resolve(value === undefined || value === "" ? null : value);
      },
    );
  });

/**
 * Where the manifest of the host `name` may be, in the order Chrome looks:
 * the person's, then the machine's, and on Windows each in the registry's
 * 32-bit view before its 64-bit one (**Read** in Chromium c80493afbd9b,
 * `launch_context_win.cc`).
 */
const manifestPaths = async (name: string, userData: string): Promise<ReadonlyArray<string>> => {
  if (process.platform !== "win32")
    return manifestFolders(userData).map((folder) => NodePath.join(folder, `${name}.json`));
  const key = `Software\\Google\\Chrome\\NativeMessagingHosts\\${name}`;
  const found = await Promise.all([
    registryValue(`HKCU\\${key}`, "32"),
    registryValue(`HKCU\\${key}`, "64"),
    registryValue(`HKLM\\${key}`, "32"),
    registryValue(`HKLM\\${key}`, "64"),
  ]);
  return found.filter((each) => each !== null);
};

/** The program of the host `name` that `extension` may start, or why it may not. */
const findHost = async (name: string, extension: Loaded, userData: string) => {
  if (!HOST_NAME.test(name)) refuse("Invalid native messaging host name specified.");
  for (const path of await manifestPaths(name, userData)) {
    const text = await NodeFs.readFile(path, "utf8").catch(() => null);
    if (text === null) continue;
    const manifest = decodeManifest(text);
    if (Option.isNone(manifest) || manifest.value.name !== name) continue;
    if (!manifest.value.allowed_origins.includes(extension.url)) refuse(FORBIDDEN);
    // A Windows manifest may name its program from its own folder; elsewhere the path is whole.
    const program =
      process.platform === "win32"
        ? NodePath.resolve(NodePath.dirname(path), manifest.value.path)
        : manifest.value.path;
    if (!NodePath.isAbsolute(program)) refuse(NOT_FOUND);
    const file = await NodeFs.stat(program).catch(() => null);
    if (file === null || !file.isFile()) refuse(NOT_FOUND);
    return program;
  }
  return refuse(NOT_FOUND);
};

/**
 * Starts the host `program` for `extension`, as Chrome does: with the
 * extension's origin as its argument, and on Windows through `cmd.exe`,
 * which runs a batch file as it runs a program.
 */
const start = (program: string, extension: Loaded) => {
  if (process.platform !== "win32")
    return NodeChildProcess.spawn(program, [extension.url], {
      cwd: NodePath.dirname(program),
      stdio: ["pipe", "pipe", "ignore"],
    });
  if (program.includes('"')) refuse(NOT_FOUND);
  return NodeChildProcess.spawn(
    process.env.ComSpec ?? "cmd.exe",
    ["/d", "/s", "/c", `""${program}" ${extension.url} --parent-window=0"`],
    {
      cwd: NodePath.dirname(program),
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
      windowsVerbatimArguments: true,
    },
  );
};

/** A host started for one port: what it sends goes to `received`, its end to `ended`. */
const connect = (
  program: string,
  extension: Loaded,
  received: (message: unknown) => void,
  ended: (error: string | null) => void,
) => {
  const host = start(program, extension);
  const reader = makeFrameReader(LARGEST_FROM_HOST);
  let over = false;
  const end = (error: string | null) => {
    if (over) return;
    over = true;
    host.stdin?.end();
    // A host that does not end as its input closes is ended, as Chrome ends one.
    const kill = setTimeout(() => host.kill(), EXIT_GRACE_MS);
    host.once("exit", () => clearTimeout(kill));
    ended(error);
  };
  host.stdout?.on("data", (chunk: Buffer) => {
    const read = reader.push(chunk);
    for (const message of read.messages) if (!over) received(message);
    if (read.fault !== undefined) end(BROKEN);
  });
  host.on("error", () => end(EXITED));
  host.on("exit", () => end(EXITED));
  host.stdin?.on("error", () => end(EXITED));
  return {
    send: (message: unknown) => {
      if (over) return;
      const framed = frame(message);
      if (framed.length - 4 > LARGEST_TO_HOST) {
        end(BROKEN);
        return;
      }
      host.stdin?.write(framed);
    },
    close: () => end(null),
  };
};

/** Answers `runtime.connectNative` and `runtime.sendNativeMessage`. */
export const handleNativeMessaging = (options: {
  readonly router: Router;
  /** The app's folder of data, where a host's manifest is looked for last. */
  readonly userData: string;
}) => {
  const { router } = options;
  router.handle("runtime.connectNative", {
    args: Schema.Tuple([Schema.String, Schema.String]),
    permission: "nativeMessaging",
    run: async (caller, [name, port]) => {
      // The port is open from the call on, before its host is found: what the extension posts
      // in the meantime waits for the host, as Chrome keeps it.
      let host: ReturnType<typeof connect> | null = null;
      let closed = false;
      const waiting: Array<unknown> = [];
      const ends = router.openPort(caller, port, {
        receive: (text) => {
          const message = decodeMessage(text);
          if (Option.isNone(message)) return;
          if (host === null) waiting.push(message.value);
          else host.send(message.value);
        },
        close: () => {
          closed = true;
          host?.close();
        },
      });
      const program = await findHost(name, caller.extension, options.userData).catch(
        (cause: unknown) => {
          ends.closed(Schema.is(ApiError)(cause) ? cause.message : EXITED);
          throw cause;
        },
      );
      // Disconnected while its host was being found: it never starts, and the port is done.
      if (closed) {
        ends.closed(null);
        return;
      }
      host = connect(
        program,
        caller.extension,
        (message) => ends.deliver(JSON.stringify(message)),
        (error) => ends.closed(error),
      );
      for (const message of waiting.splice(0)) host.send(message);
    },
  });
  router.handle("runtime.sendNativeMessage", {
    args: Schema.Tuple([Schema.String, Schema.String]),
    permission: "nativeMessaging",
    run: async (caller, [name, text]) => {
      const message = decodeMessage(text);
      if (Option.isNone(message)) refuse(BROKEN);
      const program = await findHost(name, caller.extension, options.userData);
      return await new Promise<string>((resolve, reject) => {
        let answered = false;
        const host = connect(
          program,
          caller.extension,
          (reply) => {
            answered = true;
            resolve(JSON.stringify(reply));
            host.close();
          },
          (error) => {
            if (!answered) reject(new ApiError({ message: error ?? EXITED }));
          },
        );
        host.send(message.value);
      });
    },
  });
};
