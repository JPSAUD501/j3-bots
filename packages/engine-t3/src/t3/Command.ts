// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";

/** How long a short command (unpacking the engine, minting a credential, `ps`) gets to stop. */
const SHORT_COMMAND_STOP = "2 seconds";

/**
 * A command the adapter runs. When its scope closes while it still runs, as
 * on the server's stop, it gets SIGTERM and then, once `stopWithin` has
 * passed, SIGKILL: a child that ignores SIGTERM never holds the stop up. The
 * spawner's own default would wait for it without limit.
 */
export const boundedCommand = (
  executable: string,
  args: ReadonlyArray<string>,
  options: Omit<ChildProcess.CommandOptions, keyof ChildProcess.KillOptions> = {},
  stopWithin: Duration.Input = SHORT_COMMAND_STOP,
) =>
  ChildProcess.make(executable, args, {
    ...options,
    killSignal: "SIGTERM",
    forceKillAfter: stopWithin,
  });

/**
 * The variables the engine is started with, from the server's own: what a
 * process needs to run as the operator's user (the search path, the home and
 * user, the shell, the locale and time zone, the temporary folder, the user's
 * runtime folder and session bus), and how it reaches the network (proxies and
 * extra certificate authorities). Nothing else passes: a variable that
 * configures T3 Code or a harness (`ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CONFIG_DIR`,
 * `CODEX_HOME`, `OPENAI_API_KEY`, `T3CODE_HOME`) would give bots the
 * operator's own credentials, folders or service.
 *
 * Windows names the same needs differently, and a program there cannot start
 * without some of them: `SystemRoot` (Windows' own folder, which its network
 * and crypto libraries load from), `ComSpec` and `PATHEXT` (how a `.cmd`
 * harness is started), the profile and its application data folders, the
 * temporary folders, the program folders, and the machine's and user's names.
 * Node starts no Windows program without some of them anyway: libuv copies
 * the server's `HOMEDRIVE`, `HOMEPATH`, `LOGONSERVER`, `PATH`, `SYSTEMDRIVE`,
 * `SYSTEMROOT`, `TEMP`, `USERDOMAIN`, `USERNAME`, `USERPROFILE` and `WINDIR`
 * into any environment it is given that lacks them (`required_vars` in
 * `src/win/process.c`). So they are all on the list, which is then exactly
 * what the engine gets; `LOGONSERVER` names the server that signed the user
 * in, and is set only where one did.
 */
const PASSED = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "TZ",
  "TMPDIR",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
]);

/** Windows' names, compared without case as Windows compares them. */
const PASSED_ON_WINDOWS = new Set(
  [
    "PATH",
    "PATHEXT",
    "SystemRoot",
    "SystemDrive",
    "windir",
    "ComSpec",
    "OS",
    "PROCESSOR_ARCHITECTURE",
    "NUMBER_OF_PROCESSORS",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "ProgramData",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramW6432",
    "CommonProgramFiles",
    "CommonProgramFiles(x86)",
    "CommonProgramW6432",
    "PUBLIC",
    "ALLUSERSPROFILE",
    "TEMP",
    "TMP",
    "USERNAME",
    "USERDOMAIN",
    "LOGONSERVER",
    "COMPUTERNAME",
    "TZ",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
  ].map((name) => name.toUpperCase()),
);

const passes = (name: string, platform: string) =>
  platform === "win32"
    ? PASSED_ON_WINDOWS.has(name.toUpperCase())
    : PASSED.has(name) || name.startsWith("LC_");

/**
 * The environment the engine starts with on `platform`: the allowed part of
 * the server's. The engine passes its environment on to every harness it
 * starts, so a bot's harness is configured only by what J3 Bots provisions.
 *
 * `T3CODE_FEATURE_FLAGS` is set, empty: the engine turns on T3 Code's
 * feature flags from it, and when its own environment lacks the variable it
 * copies the one the server user's login shell exports, which is meant for
 * their own T3 Code (**Read** at `64fe9a6`, `os-jank.ts`
 * `applyLoginShellEnvironment`, `FeatureFlags.ts` `parseList`). Empty, it is
 * present, so nothing is copied, and it names no flag.
 *
 * T3 Code's own telemetry is off. Its product analytics go to T3's ingest by
 * default, unless `T3CODE_TELEMETRY_ENABLED` is false, `DO_NOT_TRACK` is set
 * or it runs in CI (**Read** at `64fe9a6`, `AnalyticsService.ts`); its relay
 * tracing follows the same opt-outs (`otelEnvironment.ts`
 * `isRelayTracingEnabled`), and `T3CODE_OTEL_SDK_DISABLED` true turns off every
 * OpenTelemetry export, a saved one included (`otelEnvironment.ts` `load`,
 * `resolveSignalEndpoint`). Both are set here, after the allowed part of the
 * server's environment, so nothing in that environment turns them back on.
 * `DO_NOT_TRACK` is not used: the engine passes it to every harness, where it
 * would mean something else.
 *
 * `NODE_DISABLE_COMPILE_CACHE` is set: each run of the engine's command keeps
 * Node's compile cache in `$XDG_CACHE_HOME`, or on Linux in the operator's
 * own `~/.cache` (**Read** at `64fe9a6`, `cliCompileCache.ts`), and J3 Bots
 * leaves that home as it was. A bot's Node keeps none either, as before.
 */
export const engineEnvironment = (
  parent: Readonly<Record<string, string | undefined>>,
  platform: string,
): Record<string, string> => ({
  ...Object.fromEntries(
    Object.entries(parent).flatMap(([name, value]) =>
      value === undefined || !passes(name, platform) ? [] : [[name, value]],
    ),
  ),
  T3CODE_FEATURE_FLAGS: "",
  T3CODE_TELEMETRY_ENABLED: "false",
  T3CODE_OTEL_SDK_DISABLED: "true",
  NODE_DISABLE_COMPILE_CACHE: "1",
});

/**
 * A run of the engine's own command line (`auth …`), with the environment it
 * serves with: with the server's whole one, it would read what that one
 * configures, and keep a compile cache in the operator's home.
 */
export const engineCommand = (executable: string, args: ReadonlyArray<string>) =>
  Effect.sync(() =>
    boundedCommand(executable, args, {
      env: engineEnvironment(process.env, process.platform),
      extendEnv: false,
    }),
  );
