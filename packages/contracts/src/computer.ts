// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { BotId, PositiveInt } from "./base.ts";

// The computer link (decision 0143): the desktop app on a person's computer
// keeps a link of its own to their server, as an Android phone does
// (decision 0128), and the bots they chose run commands and work on files
// there through it.

/**
 * The computer link's own version, apart from `PROTOCOL_VERSION`: an app and
 * a server that speak different ones close the link.
 */
export const COMPUTER_LINK_PROTOCOL_VERSION = 1;

/**
 * How often a computer's link says it is there. A computer stays awake while
 * its app runs, unlike a dozing phone, so a short beat keeps a network's
 * idle timeout from cutting the socket and tells the server soon when it went.
 */
export const COMPUTER_PING_SECONDS = 45;

/** How long the server waits without a frame from a computer before it takes the link for gone. */
export const COMPUTER_SILENCE_SECONDS = 150;

/** One call to a computer, which its answer and its output name. */
export const ComputerCallId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
).pipe(Schema.brand("ComputerCallId"));
export type ComputerCallId = typeof ComputerCallId.Type;

/** The system a computer runs, which says what its shell is and how its paths are written. */
export const ComputerSystem = Schema.Literals(["windows", "macos", "linux"]);
export type ComputerSystem = typeof ComputerSystem.Type;

/** The longest path a computer says or is asked about, in characters. */
export const MAX_COMPUTER_PATH = 1_024;

/** A path on the computer, absolute, as its system writes it. */
export const ComputerPath = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_COMPUTER_PATH),
);

/** The most folders a person adds for the file tools. */
export const MAX_COMPUTER_FOLDERS = 32;

/** The folders the file tools work in, as the person added them. */
export const ComputerFolders = Schema.Array(ComputerPath).check(
  Schema.isMaxLength(MAX_COMPUTER_FOLDERS),
);

/**
 * What a computer says of itself: its system, the shell a command runs in
 * (`powershell` on Windows, the person's login shell elsewhere, by its path),
 * the person's home folder, where a command runs when it names none, and the
 * folders the file tools work in.
 */
export const ComputerSetup = Schema.Struct({
  system: ComputerSystem,
  shell: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_COMPUTER_PATH)),
  home: ComputerPath,
  folders: ComputerFolders,
});
export type ComputerSetup = typeof ComputerSetup.Type;

/** How long a command may run, in seconds: by default, and at most. */
export const COMPUTER_RUN_SECONDS = { default: 120, maximum: 600 } as const;

/**
 * The most of a command's output a bot reads, in characters: its start and
 * its end, with what lies between left out.
 */
export const COMPUTER_OUTPUT_LENGTH = 64 * 1024;

/** The longest command a bot runs, in characters. */
export const MAX_COMPUTER_COMMAND = 32_000;

/** The largest file a bot reads or writes whole, in bytes. */
export const COMPUTER_FILE_BYTES = 256 * 1024;

/** The most entries a folder's listing gives. */
export const COMPUTER_LIST_LIMIT = 500;

/**
 * The longest piece of output a computer sends while a command runs, in
 * characters: the newest of what came since the last piece.
 */
export const COMPUTER_OUTPUT_PIECE = 2_000;

/**
 * The longest frame a computer's link says, in characters, but an answer to a
 * call: a hello with every folder fits. A longer one ends the link.
 */
export const COMPUTER_FRAME_LENGTH = 64 * 1024;

/**
 * The longest answer a computer gives to a call, in characters: a file read
 * whole, as JSON, fits. A longer one ends the link.
 */
export const COMPUTER_ANSWER_LENGTH = 2 * 1024 * 1024;

const someText = (maximum: number) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maximum));

/**
 * Each thing a bot asks of a computer: run a command, or read, write or list
 * within the folders the person added. A work step that used a computer says
 * which it was (`StepComputer`).
 */
export const COMPUTER_ACTIONS = ["run", "read", "write", "list"] as const;
export const ComputerAction = Schema.Literals(COMPUTER_ACTIONS);
export type ComputerAction = typeof ComputerAction.Type;

/**
 * What a `call` asks of a computer. `run` runs `command` in the computer's
 * shell, in `cwd` or the home folder, for at most `seconds`. `read`, `write`
 * and `list` work on `path` only within the folders the person added, which
 * the computer checks, links followed.
 */
export const ComputerRequest = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("run"),
    command: someText(MAX_COMPUTER_COMMAND),
    cwd: Schema.optionalKey(ComputerPath),
    seconds: Schema.Int.check(
      Schema.isBetween({ minimum: 1, maximum: COMPUTER_RUN_SECONDS.maximum }),
    ),
  }),
  Schema.Struct({ action: Schema.Literal("read"), path: ComputerPath }),
  Schema.Struct({
    action: Schema.Literal("write"),
    path: ComputerPath,
    content: Schema.String.check(Schema.isMaxLength(COMPUTER_FILE_BYTES)),
  }),
  Schema.Struct({ action: Schema.Literal("list"), path: ComputerPath }),
]);
export type ComputerRequest = typeof ComputerRequest.Type;

/** One entry of a folder's listing. */
export const ComputerEntry = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["file", "folder", "link", "other"]),
  /** In bytes, for a file. */
  size: Schema.NullOr(Schema.Int),
  /** When it last changed, in ISO 8601. */
  modified: Schema.String,
});
export type ComputerEntry = typeof ComputerEntry.Type;

/** What each action's answer holds when it is done. */
export const COMPUTER_RESULTS = {
  /**
   * How the command ended: its exit code, null when it was stopped, as when
   * its time ran out (`timedOut`); the folder it ran in; and its output,
   * standard output and standard error as they came, at most
   * `COMPUTER_OUTPUT_LENGTH` of it, its middle left out when longer (`cut`).
   */
  run: Schema.Struct({
    exitCode: Schema.NullOr(Schema.Int),
    timedOut: Schema.Boolean,
    cwd: Schema.String,
    output: Schema.String.check(Schema.isMaxLength(COMPUTER_OUTPUT_LENGTH)),
    cut: Schema.Boolean,
  }),
  /** The file's real path, its size in bytes and its text. */
  read: Schema.Struct({ path: Schema.String, size: Schema.Int, content: Schema.String }),
  /** The file's real path and its size in bytes, as written. */
  write: Schema.Struct({ path: Schema.String, size: Schema.Int }),
  /** The folder's real path and its entries by name, at most `COMPUTER_LIST_LIMIT` (`cut` when more). */
  list: Schema.Struct({
    path: Schema.String,
    entries: Schema.Array(ComputerEntry),
    cut: Schema.Boolean,
  }),
} satisfies { readonly [A in ComputerAction]: Schema.Top };
export type ComputerResult<A extends ComputerAction> = (typeof COMPUTER_RESULTS)[A]["Type"];

/**
 * Why a computer did not do what a call asked. `off`: the person turned bots
 * off there since. `outside`: the path is not within the folders they added.
 * `not-found`: no such file or folder. `too-large`: a file larger than
 * `COMPUTER_FILE_BYTES`. `binary`: a file that is not text. `failed`:
 * anything else, as a command that could not start.
 */
export const ComputerFailure = Schema.Literals([
  "off",
  "outside",
  "not-found",
  "too-large",
  "binary",
  "failed",
]);
export type ComputerFailure = typeof ComputerFailure.Type;

/**
 * How a call ended on the computer: done, with what its action answers
 * (`COMPUTER_RESULTS`), which the server decodes, or not, and why, with a
 * short detail in English for the bot.
 */
export const ComputerOutcome = Schema.Union([
  Schema.TaggedStruct("done", { value: Schema.Json }),
  Schema.TaggedStruct("failed", {
    reason: ComputerFailure,
    detail: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  }),
]);
export type ComputerOutcome = typeof ComputerOutcome.Type;

/**
 * What a computer's link says, as JSON text (`HTTP_PATHS.computerLink`).
 * `hello` comes first, once: the link's version and the computer's setup.
 * `setup` when the folders change. `ping` every `COMPUTER_PING_SECONDS`.
 * `output` while a command runs: the newest of what it wrote, which the
 * person sees on the step. `answer` once the computer has done what a `call`
 * asked, or could not. `bye` when the person turns bots off there, or the app
 * leaves the server: the server forgets the computer and the bots chosen for
 * it, and closes the link. A link that only says goodbye says `bye` first, in
 * place of the `hello`.
 *
 * The server passes over a frame it does not know.
 */
export const ComputerClientFrame = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("hello"),
    protocol: PositiveInt,
    setup: ComputerSetup,
  }),
  Schema.Struct({ type: Schema.Literal("setup"), setup: ComputerSetup }),
  Schema.Struct({ type: Schema.Literal("ping") }),
  Schema.Struct({
    type: Schema.Literal("output"),
    id: ComputerCallId,
    text: Schema.String.check(Schema.isMaxLength(COMPUTER_OUTPUT_PIECE)),
  }),
  Schema.Struct({ type: Schema.Literal("answer"), id: ComputerCallId, outcome: ComputerOutcome }),
  Schema.Struct({ type: Schema.Literal("bye") }),
]);
export type ComputerClientFrame = typeof ComputerClientFrame.Type;

/**
 * What the server says on a computer's link, as JSON text. `pong` answers
 * each `ping`. `call` asks the computer to do one thing a bot asked for; it
 * answers with an `answer` of the same id. `cancel` stops a call whose turn
 * ended or whose wait ran out: a command it runs is stopped, with every
 * process it started.
 *
 * A computer passes over a frame it does not know.
 */
export const ComputerServerFrame = Schema.Union([
  Schema.Struct({ type: Schema.Literal("pong") }),
  Schema.Struct({ type: Schema.Literal("call"), id: ComputerCallId, request: ComputerRequest }),
  Schema.Struct({ type: Schema.Literal("cancel"), id: ComputerCallId }),
]);
export type ComputerServerFrame = typeof ComputerServerFrame.Type;

/**
 * Why the server closes a computer's link, as it closes a phone's:
 * `revoked`, the device was revoked, so the app stops dialing; `version`, the
 * link speaks another `COMPUTER_LINK_PROTOCOL_VERSION`; `replaced`, the same
 * computer dialed again and the newer link holds; `silent`, nothing came for
 * `COMPUTER_SILENCE_SECONDS`; `invalid`, the first frame was not a `hello`.
 */
export const COMPUTER_CLOSE_CODES = {
  revoked: 4401,
  version: 4426,
  replaced: 4409,
  silent: 4408,
  invalid: 1008,
} as const;

/**
 * What the server keeps of this computer, for its own app: since when its
 * link has been on, and the bots that may use it.
 */
export const ComputerGrant = Schema.Struct({
  linkedAt: Schema.DateTimeUtc,
  botIds: Schema.Array(BotId).check(Schema.isMaxLength(1_000)),
});
export type ComputerGrant = typeof ComputerGrant.Type;
