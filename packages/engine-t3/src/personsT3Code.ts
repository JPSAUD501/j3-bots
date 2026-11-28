// SPDX-License-Identifier: AGPL-3.0-or-later
import { ExecutionEnvironmentDescriptor } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

// The person's own T3 Code, which J3 Bots connects as an MCP connector
// (decision 0116): a separate T3 Code from the engine, which J3 Bots never
// offers as theirs. This module is the only place that knows where a T3 Code
// says it listens, how it describes itself, and where it serves MCP. It reads
// nothing else of T3 Code's home: never its secrets, its database or its
// settings.
//
// **Read** at `bc0f04d` (T3 Code 0.1.13): the server writes
// `<home>/userdata/server-runtime.json` with its `port`, and no token
// (`serverRuntimeState.ts`); its default port is 3773 (`config.ts`); it
// answers `GET /.well-known/t3/environment` without authentication; it
// serves MCP to outside clients at `/mcp` on the same port, with OAuth
// (`McpHttpServer.ts`, `auth/McpOAuth.ts`). That a running server answers
// the descriptor is **Verified** on an isolated instance
// (`docs/research/t3-code.md`); the rest is not yet run against one.

/** The port a T3 Code listens on when nothing says otherwise. */
export const DEFAULT_T3_CODE_PORT = 3773;

/** How long a T3 Code has to describe itself. */
const DESCRIBE_TIMEOUT = Duration.seconds(3);

/** The part of the runtime file that is read: the port. */
const RuntimeFile = Schema.Struct({
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
});
const decodeRuntimeFile = Schema.decodeUnknownOption(Schema.fromJsonString(RuntimeFile));

/** The most a runtime file is read up to: it holds a few short fields. */
const RUNTIME_FILE_LIMIT = 16 * 1024;

/**
 * The person's T3 Code home, as T3 Code itself resolves it (**Read** at
 * `bc0f04d`, `resolveBaseDir` and `expandHomePath` in `os-jank.ts`):
 * `T3CODE_HOME` when the server's environment sets it, trimmed, with a
 * leading `~`, `~/` or `~\` read as the user's home folder; else `.t3` in
 * the user's home folder (`%USERPROFILE%` on Windows). T3 Code resolves a
 * relative one against the folder it started in, which J3 Bots can't know:
 * such a home is not looked in, and the default port is tried as ever.
 */
export const t3CodeHome = (
  path: Path.Path,
  input: { readonly variable: Option.Option<string>; readonly userHome: string },
): string => {
  const fallback = path.join(input.userHome, ".t3");
  const raw = Option.getOrElse(input.variable, () => "").trim();
  if (raw === "") return fallback;
  const expanded =
    raw === "~"
      ? input.userHome
      : raw.startsWith("~/") || raw.startsWith("~\\")
        ? path.join(input.userHome, raw.slice(2))
        : raw;
  return path.isAbsolute(expanded) ? path.resolve(expanded) : fallback;
};

/** What a T3 Code says of itself, cleaned: its environment, its version, its name. */
export interface T3CodeDescription {
  readonly environmentId: string;
  readonly version: string;
  readonly label: string;
}

/** What answers at an origin, as a T3 Code or not. */
export type T3CodeAnswer =
  | { readonly _tag: "t3-code"; readonly description: T3CodeDescription }
  | { readonly _tag: "not-t3-code" }
  | { readonly _tag: "unreachable" };

const CONTROL = /[\p{Cc}\p{Cf}]/gu;

/** A T3 Code's own text, as J3 Bots shows it: no control or format character, at most `max` characters. */
const cleaned = (text: string, max: number) => text.replace(CONTROL, "").trim().slice(0, max);

const decodeDescriptor = HttpClientResponse.schemaBodyJson(ExecutionEnvironmentDescriptor);

/**
 * What answers at `origin`'s descriptor, read with no credentials and no
 * redirect followed (the client the caller provides refuses them), within a
 * few seconds. An answer that is not a T3 Code's descriptor, a redirect
 * included, is `not-t3-code`; no answer at all is `unreachable`.
 */
export const describeT3Code = Effect.fn("personsT3Code.describe")(function* (origin: URL) {
  const client = yield* HttpClient.HttpClient;
  const request = HttpClientRequest.get(new URL("/.well-known/t3/environment", origin)).pipe(
    HttpClientRequest.acceptJson,
  );
  return yield* client.execute(request).pipe(
    Effect.flatMap((response) =>
      response.status !== 200
        ? Effect.succeed<T3CodeAnswer>({ _tag: "not-t3-code" })
        : decodeDescriptor(response).pipe(
            Effect.map((descriptor): T3CodeAnswer => ({
              _tag: "t3-code",
              description: {
                environmentId: descriptor.environmentId,
                version: cleaned(descriptor.serverVersion, 64),
                label: cleaned(descriptor.label, 200),
              },
            })),
            Effect.orElseSucceed((): T3CodeAnswer => ({ _tag: "not-t3-code" })),
          ),
    ),
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: DESCRIBE_TIMEOUT,
      orElse: () => Effect.succeed<T3CodeAnswer>({ _tag: "unreachable" }),
    }),
    Effect.orElseSucceed((): T3CodeAnswer => ({ _tag: "unreachable" })),
  );
});

/** Where a T3 Code at `origin` serves MCP to outside clients. */
export const t3CodeMcpUrl = (origin: URL): URL => new URL("/mcp", origin);

/**
 * Whether `version` is `minimum` or later, by their first three numbers: a
 * nightly (`0.1.14-nightly…`) counts as its release. A version that does not
 * start with three numbers is not.
 */
export const isT3CodeVersionAtLeast = (version: string, minimum: string): boolean => {
  const parts = (text: string) => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(text.trim());
    return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])];
  };
  const have = parts(version);
  const need = parts(minimum);
  if (have === null || need === null) return false;
  for (let index = 0; index < 3; index += 1) {
    const a = have[index] ?? 0;
    const b = need[index] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
};

/**
 * The port the T3 Code at `home` says it listens on, from its runtime file:
 * none when the file is missing, unreadable to the server's user, too large,
 * or says no port.
 */
const runtimePort = Effect.fn("personsT3Code.runtimePort")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(home, "userdata", "server-runtime.json");
  const info = yield* fs.stat(file).pipe(Effect.option);
  if (
    Option.isNone(info) ||
    info.value.type !== "File" ||
    Number(info.value.size) > RUNTIME_FILE_LIMIT
  ) {
    return Option.none<number>();
  }
  const text = yield* fs.readFileString(file).pipe(Effect.option);
  return Option.flatMap(text, (read) => Option.map(decodeRuntimeFile(read), ({ port }) => port));
});

/** A T3 Code found on this machine: where it is, and what it says of itself. */
export interface LocalT3Code {
  readonly origin: URL;
  readonly description: T3CodeDescription;
}

/**
 * The person's T3 Code on this machine, on loopback only: at the port its
 * runtime file under `home` names, else at `defaultPort`. Never J3 Bots'
 * own engine: not on `enginePort`, and not one whose environment is
 * `engineEnvironment`. The HTTP client the caller provides reaches loopback
 * only and follows no redirect.
 */
export const findLocalT3Code = Effect.fn("personsT3Code.findLocal")(function* (input: {
  readonly home: string;
  /** The port tried when the runtime file names none: `DEFAULT_T3_CODE_PORT`, but in tests. */
  readonly defaultPort: number;
  readonly enginePort: number;
  readonly engineEnvironment: Option.Option<string>;
}) {
  const named = yield* runtimePort(input.home);
  const ports = [...new Set([...Option.toArray(named), input.defaultPort])].filter(
    (port) => port !== input.enginePort,
  );
  for (const port of ports) {
    const origin = new URL(`http://127.0.0.1:${port}`);
    const answer = yield* describeT3Code(origin);
    if (answer._tag !== "t3-code") continue;
    if (
      Option.isSome(input.engineEnvironment) &&
      answer.description.environmentId === input.engineEnvironment.value
    ) {
      continue;
    }
    return Option.some<LocalT3Code>({ origin, description: answer.description });
  }
  return Option.none<LocalT3Code>();
});
