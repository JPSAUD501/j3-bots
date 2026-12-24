// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AppAuthor,
  BOOKMARKS_BAR,
  BotAppId,
  BotAppManifest,
  type BotAppSummary,
  BotId,
  BrowserAction,
  BrowserActResult,
  BrowserBatchResult,
  BrowserDialogResult,
  BrowserDoneResult,
  BrowserEvaluateResult,
  BrowserExtensionId,
  type BrowserHostExtension,
  type BrowserOpenedTab,
  BrowserPageAfter,
  BrowserSnapshotResult,
  BrowserTabResult,
  BrowserTabsResult,
  type BrowserToolName,
  CommandId,
  COMPUTER_RESULTS,
  COMPUTER_RUN_SECONDS,
  ComputerRequest,
  type FillOutcome,
  type FormFillOutcome,
  type PinKey,
  PinsVersion,
  MAX_BOOKMARKS,
  OTHER_BOOKMARKS,
  MAX_COMPUTER_STEP_ABOUT,
  MAX_COMPUTER_STEP_OUTPUT,
  MAX_PHONE_STEP_ABOUT,
  MAX_THEME_BACKGROUND_SIZE,
  PHONE_RESULTS,
  PHONE_SAVE_LIMIT_BYTES,
  type PhoneAction,
  PhoneImageType,
  PhoneRequest,
  Profile,
  type Room,
  RoomId,
  Routine,
  type Secret,
  type SavedTheme,
  secretReference,
  type StepComputer,
  type StepPhone,
  type ThemeDefinition,
} from "@j3-bots/contracts";
import { BUNDLED_EXTENSIONS, storeExtensionOf } from "@j3-bots/browser/extensions";
import { BUILT_IN_THEME_IDS, BUILT_IN_THEMES } from "@j3-bots/design-tokens";
import type { SessionId } from "@j3-bots/engine-t3";
import {
  APP_SHOWN_LINE,
  BOOKMARK_NOTES,
  BROWSER_NOTES,
  type BrowserBatchStep,
  browserTools,
  COMPUTER_NOTES,
  type ComputerToolName,
  computerTools,
  DECODE_OPTIONS,
  EXTENSION_NOTES,
  FILL_NOTES,
  FORM_NOTES,
  inputCapRefusal,
  isConnectorTool,
  MANAGEMENT_REFUSED,
  MESSAGE_SEARCH_COUNT,
  SCREEN_HISTORY_COUNT,
  PHONE_CONTACTS_DEFAULT,
  PHONE_EVENTS_DAYS,
  PHONE_EVENTS_DEFAULT,
  PHONE_NOTES,
  PHONE_PHOTOS_DEFAULT,
  type PhoneToolName,
  phoneTools,
  renderComputerAnswer,
  renderPhoneAnswer,
  THEME_GUIDE,
  THEME_NOTES,
  type AppDataAuthor,
  renderAppData,
  type ToolInput,
  type ToolName,
  tools,
} from "@j3-bots/prompts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64 from "effect/encoding/Base64";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { AppData } from "../apps/AppData.ts";
import { BotApps } from "../apps/BotApps.ts";
import { Bookmarks } from "../bookmarks/Bookmarks.ts";
import { BOOKMARKS_FOUND, BOOKMARKS_LISTED, readingFor } from "../bookmarks/reading.ts";
import { BotStore } from "../bots/BotStore.ts";
import { Browser, type BrowserToolRefused } from "../browser/Browser.ts";
import type { BatchPlanStep } from "../browser/batch.ts";
import { ExtensionAsks } from "../browser/ExtensionAsks.ts";
import { ServerBrowser } from "../browser/server/ServerBrowser.ts";
import type { CardFailure } from "../browser/server/storeExtensions.ts";
import { Bots } from "../bots/Bots.ts";
import { type BotSession, EngineSessions } from "../bots/EngineSessions.ts";
import { Devices } from "../devices/Devices.ts";
import { ConnectorApps } from "../connectors/ConnectorApps.ts";
import {
  type ConnectorCallHooks,
  Connectors,
  type ToolCallAnswer,
  type ToolNotOffered,
} from "../connectors/Connectors.ts";
import { ConnectorInputs } from "../connectors/ConnectorInputs.ts";
import type { CallPlace } from "../turns/callSteps.ts";
import { ConnectorSteps } from "../turns/ConnectorSteps.ts";
import { type ActDid, BrowserActs } from "../turns/BrowserActs.ts";
import { BrowserBatches } from "../turns/BrowserBatches.ts";
import { PhoneSteps } from "../turns/PhoneSteps.ts";
import { ComputerSteps } from "../turns/ComputerSteps.ts";
import { type BotComputer, ComputerAccess } from "../computer/ComputerAccess.ts";
import { type ComputerCallFailed, ComputerLinks } from "../computer/ComputerLinks.ts";
import { Memory } from "../memory/Memory.ts";
import { type BotPhone, PhoneAccess } from "../phone/PhoneAccess.ts";
import { type PhoneCallFailed, PhoneLinks } from "../phone/PhoneLinks.ts";
import { Pins } from "../pins/Pins.ts";
import { Rooms } from "../rooms/Rooms.ts";
import { Entries } from "../entries/Entries.ts";
import { screenHistory } from "../screen/screenHistory.ts";
import { botSearch } from "../search/botSearch.ts";
import { MessageSearch } from "../search/MessageSearch.ts";
import { SettingsStore } from "../settings/SettingsStore.ts";
import { Routines } from "../routines/Routines.ts";
import { CredentialFills } from "../secrets/Fill.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { EngineState } from "../engine/EngineState.ts";
import { modelListing, modelSettingsOf } from "./models.ts";
import { imageTypeOf } from "../attachments/WorkImages.ts";
import { type WorkspaceRead, workspaceReader } from "../attachments/workspaceFile.ts";
import {
  type BackgroundImage,
  MAX_SAVED_THEMES,
  Themes,
  type ThemeRefused,
} from "../themes/Themes.ts";
import { isAnimated, isWhole } from "../themes/stillImage.ts";
import { type Caller, Management, type ManagementRefused } from "./Management.ts";
import type { ToolCallRequest, ToolCallResponse } from "./protocol.ts";
import {
  CallCutOff,
  type ClaimedPlace,
  RoomReadResult,
  type TurnToolCall,
  TurnToolRefused,
  TurnToolRetry,
  TurnTools,
} from "./TurnTools.ts";

const isRetry = Schema.is(TurnToolRetry);

/**
 * What a handler answers: a value the bridge encodes, with a picture of the
 * page when it has one, or text already framed for the bot.
 */
type Answered = Extract<ToolCallResponse, { readonly _tag: "result" | "image" | "text" }>;

const decodeRoomRead = Schema.decodeUnknownEffect(RoomReadResult);

/** Why a call did nothing, in words the bot reads. */
class Refused extends Schema.TaggedError<Refused>()("Refused", { reason: Schema.String }) {}

const encodeJson = <S extends Schema.Top>(schema: S) =>
  Schema.encodeEffect(Schema.toCodecJson(schema));

const encodeLine = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
const encodePage = Schema.encodeSync(Schema.toCodecJson(BrowserPageAfter));

/** A browser tool's refusal in the bot's words, with the page it gives, if any, as its results give one. */
const refusedByBrowser = ({ text, page }: BrowserToolRefused) =>
  new Refused({
    reason: page === undefined ? text : `${text}\n${encodeLine(encodePage(page))}`,
  });

const isJsonObject = Schema.is(Schema.JsonObject);

/**
 * The browser tools that change a page. The bridge forwards a request again
 * when its connection fails, so each runs once for a request, and a forward
 * of it gets that run's answer.
 */
const BROWSER_CHANGES: ReadonlySet<BrowserToolName> = new Set([
  "browser_open",
  "browser_navigate",
  "browser_act",
  "browser_batch",
  "browser_evaluate",
  "browser_dialog",
  "browser_close",
  "browser_extensions",
]);

/** Where an extension comes from, in the bot's words. */
const EXTENSION_FROM: { readonly [S in BrowserHostExtension["source"]]: string } = {
  bundled: "j3",
  store: "store",
  unpacked: "folder",
};

/** The ones that come with J3 Bots. */
const BUNDLED = new Set<BrowserExtensionId>(BUNDLED_EXTENSIONS.map((extension) => extension.id));

/** Why nothing was asked for `id`, when no card could be read for it. */
const cardRefusal = (failure: CardFailure, id: BrowserExtensionId): string => {
  switch (failure) {
    case "unknown":
      return EXTENSION_NOTES.unknown(id);
    case "withdrawn":
      return EXTENSION_NOTES.withdrawn(id);
    case "unreachable":
      return EXTENSION_NOTES.unreachable;
    case "package":
      return EXTENSION_NOTES.package(id);
  }
};

/** How long a browser call's answer is kept for a forward of its request: past the bridge's deadline. */
const BROWSER_ANSWER_KEPT = Duration.minutes(5);

/** Why a file a bot named in its workspace could not be read, said after its path; `limit` in MB. */
const fileProblems = (
  limit: number,
): Readonly<Record<Exclude<WorkspaceRead["_tag"], "read">, string>> => ({
  missing: "is not in your workspace at that path.",
  outside: "leads out of your workspace: name a file inside it.",
  "not-a-file": "is not a file.",
  "too-large": `is larger than ${limit} MB: make it smaller first.`,
  unreadable: "could not be read.",
});

/** Why an image a bot named cannot go to the phone's gallery. */
const PHOTO_FILE_PROBLEMS = fileProblems(PHONE_SAVE_LIMIT_BYTES / 1_000_000);

/** The file name ending each image type takes in the gallery. */
const PHOTO_EXTENSIONS: Readonly<Record<PhoneImageType, ReadonlyArray<string>>> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
};

/** `name`, ending as an image of `type` does. */
const photoName = (name: string, type: PhoneImageType): string => {
  const endings = PHOTO_EXTENSIONS[type];
  const lower = name.toLowerCase();
  return endings.some((ending) => lower.endsWith(ending)) ? name : `${name}${endings[0]}`;
};

const isPhoneImageType = Schema.is(PhoneImageType);

/** What a phone step says once the phone answered, but for its action and its phone. */
type PhoneSeen = Omit<StepPhone, "action" | "phone">;

/** A phone step's `about`: the texts given, on one line, cut to fit; none when they say nothing. */
const about = (...texts: ReadonlyArray<string | undefined>): PhoneSeen => {
  const line = texts
    .flatMap((text) => (text === undefined ? [] : [text.replace(/\s+/gu, " ").trim()]))
    .filter((text) => text !== "")
    .join(", ");
  if (line === "") return {};
  if (line.length <= MAX_PHONE_STEP_ABOUT) return { about: line };
  // Cut between characters, never inside one.
  return { about: `${line.slice(0, MAX_PHONE_STEP_ABOUT - 1).replace(/[\uD800-\uDBFF]$/, "")}…` };
};

/** What a search on the phone found: how many, by their names, or what it looked for when it found none. */
const found = (names: ReadonlyArray<string>, sought: string | undefined): PhoneSeen => ({
  count: names.length,
  ...(names.length > 0 ? about(...names) : about(sought)),
});

/** What a computer step says once the computer answered, but for its action and its computer. */
type ComputerSeen = Omit<StepComputer, "action" | "computer">;

/** A text cut to `limit` characters at its end, between characters, with an ellipsis. */
const cutEnd = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;

/** A computer step's `about`: the command or the path, on one line, cut to fit; none when empty. */
const computerAbout = (text: string): ComputerSeen => {
  const line = text.replace(/\s+/gu, " ").trim();
  return line === "" ? {} : { about: cutEnd(line, MAX_COMPUTER_STEP_ABOUT) };
};

/** The end of a command's output, as its step keeps it: at most `MAX_COMPUTER_STEP_OUTPUT`. */
const outputEnd = (output: string): string => {
  if (output.length <= MAX_COMPUTER_STEP_OUTPUT) return output;
  // Cut between characters, never inside one.
  return `…${output.slice(output.length - MAX_COMPUTER_STEP_OUTPUT + 1).replace(/^[\uDC00-\uDFFF]/, "")}`;
};

/** A fill's outcome as the bot reads it: a status and fixed words, never a value. */
const fillAnswer = (outcome: FillOutcome): Schema.Json =>
  outcome._tag === "filled"
    ? {
        status: "filled",
        submitted: outcome.submitted,
        note: FILL_NOTES[outcome.submitted ? "submitted" : "filled"],
      }
    : { status: "refused", reason: outcome.reason, note: FILL_NOTES[outcome.reason] };

/** The secrets a bot may use as it reads them: references and kinds, never a value. */
const listAnswer = (secrets: ReadonlyArray<Secret>): Schema.Json => ({
  status: "listed",
  secrets: secrets.map((secret): Schema.Json => {
    const reference = secretReference(secret.name);
    switch (secret.kind._tag) {
      case "login":
        return { reference, kind: "login", origins: [...secret.kind.origins] };
      case "value":
      case "address":
      case "card":
        // A card by its kind alone: not a digit of its number.
        return { reference, kind: secret.kind._tag };
    }
  }),
  note: FILL_NOTES.listed,
});

/** A form's fill, as `fill_form` answers it: never a value. */
const formAnswer = (outcome: FormFillOutcome): Schema.Json =>
  outcome._tag === "filled"
    ? { status: "filled", fields: outcome.fields, note: FORM_NOTES.filled }
    : { status: "refused", reason: outcome.reason, note: FORM_NOTES[outcome.reason] };

/** A theme's definition as `theme_read` gives it: the shape `theme_save` takes. */
const definitionAnswer = (definition: ThemeDefinition): { readonly [key: string]: Schema.Json } => {
  const { name, description, canvas, accent, colors, variants, css } = definition;
  return {
    name,
    ...(description === undefined ? {} : { description }),
    canvas,
    accent,
    ...(colors === undefined ? {} : { colors }),
    ...(variants === undefined
      ? {}
      : {
          variants: {
            ...(variants.light === undefined ? {} : { light: variants.light }),
            ...(variants.dark === undefined ? {} : { dark: variants.dark }),
          },
        }),
    ...(css === undefined ? {} : { css }),
  };
};

/** A theme's definition from `theme_save`'s arguments. */
const definitionOf = (input: ToolInput<"theme_save">): ThemeDefinition => {
  const { name, description, canvas, accent, colors, variants, css } = input;
  return {
    name,
    ...(description === undefined ? {} : { description }),
    canvas,
    accent,
    ...(colors === undefined ? {} : { colors }),
    ...(variants === undefined ? {} : { variants }),
    ...(css === undefined ? {} : { css }),
  };
};

/** Why a background image a bot named cannot be a theme's, in the words `THEME_NOTES.background` takes. */
const BACKGROUND_PROBLEMS = fileProblems(MAX_THEME_BACKGROUND_SIZE / (1024 * 1024));

const refusedTheme = (id: string, refused: ThemeRefused): string => {
  switch (refused.reason) {
    case "definition":
      return THEME_NOTES.refused(refused.detail);
    case "taken":
      return THEME_NOTES.taken(id);
    case "limit":
      return THEME_NOTES.limit(MAX_SAVED_THEMES);
  }
};

/**
 * The `j3` tools' server side. A call is accepted only from a live session of
 * a bot, with arguments that decode under the tool's own schema. The tools
 * that act for a turn go to `TurnTools`; the rest are answered here. A
 * connector tool's call is made only for a bot it is offered to, once it is
 * claimed for the bot's running turn, and what the connector answers goes
 * back as it is (`Connectors` frames it). A call that could not be matched to
 * its turn yet fails with `TurnToolRetry`, for the bridge to forward again.
 */
export class BotTools extends Context.Service<
  BotTools,
  { readonly call: (request: ToolCallRequest) => Effect.Effect<ToolCallResponse, TurnToolRetry> }
>()("@j3-bots/server/tools/BotTools") {}

/** A result with the new tab its call made the page open, or the window it asked for, said in its notice. */
const sayingOpened = <
  A extends {
    readonly opened?: BrowserOpenedTab;
    readonly opening?: true;
    readonly notice?: string;
  },
>({
  opening,
  ...done
}: A) => {
  const line =
    done.opened !== undefined
      ? BROWSER_NOTES.opened
      : opening === true
        ? BROWSER_NOTES.opening
        : undefined;
  if (line === undefined) return done;
  return { ...done, notice: done.notice === undefined ? line : `${done.notice} ${line}` };
};

export const layer = Layer.effect(
  BotTools,
  Effect.gen(function* () {
    const sessions = yield* EngineSessions;
    const devices = yield* Devices;
    const store = yield* BotStore;
    const engineState = yield* EngineState;
    const bots = yield* Bots;
    const memory = yield* Memory;
    const rooms = yield* Rooms;
    const routines = yield* Routines;
    const turnTools = yield* TurnTools;
    const logins = yield* CredentialFills;
    const secrets = yield* Secrets;
    const connectors = yield* Connectors;
    const management = yield* Management;
    const apps = yield* ConnectorApps;
    const inputs = yield* ConnectorInputs;
    const steps = yield* ConnectorSteps;
    const themes = yield* Themes;
    const bookmarks = yield* Bookmarks;
    const browser = yield* Browser;
    const phoneAccess = yield* PhoneAccess;
    const phoneSteps = yield* PhoneSteps;
    const browserBatches = yield* BrowserBatches;
    const browserActs = yield* BrowserActs;
    const layerScope = yield* Effect.scope;
    const random = yield* SecureRandom.SecureRandom;
    const phoneLinks = yield* PhoneLinks;
    const computerAccess = yield* ComputerAccess;
    const computerLinks = yield* ComputerLinks;
    const computerSteps = yield* ComputerSteps;
    const readWorkspaceFile = yield* workspaceReader;
    const botApps = yield* BotApps;
    const extensionAsks = yield* ExtensionAsks;
    const followed = (yield* ServerBrowser).storeExtensions;
    const appData = yield* AppData;
    const pins = yield* Pins;
    const searchMessages = botSearch({
      search: yield* MessageSearch,
      entries: yield* Entries,
      bots: store,
      rooms,
      settings: yield* SettingsStore,
    });
    const readScreenRuns = screenHistory({
      sql: yield* SqlClient.SqlClient,
      settings: yield* SettingsStore,
    });

    /** What a bot's read of a connector reaches: the operator, when the connector's server asks for something. */
    const askFor = (botId: BotId): Pick<ConnectorCallHooks, "ask"> => ({
      ask: (connector, request) => inputs.ask({ botId, connector, request }),
    });

    /**
     * What a bot's call to a connector reaches while it runs: its step, which
     * names the connector and shows how far it got, and the operator, in the
     * bot's conversation, when the connector's server asks for something.
     */
    const hooksFor = (botId: BotId, place: CallPlace): ConnectorCallHooks => ({
      started: ({ connector, ui }) => steps.started(place, { connectorId: connector.id, ui }),
      progress: ({ message, fraction }) =>
        steps.progress(
          place,
          message ?? (fraction === null ? "" : `${Math.round(fraction * 100)}%`),
        ),
      ...askFor(botId),
    });

    const asText = ({ text, isError }: ToolCallAnswer): Answered => ({
      _tag: "text",
      text,
      isError,
    });

    /** A listing's scope as the bot gave it: one connector or every one, and its search. */
    const scopeOf = (input: { readonly connector?: string; readonly search?: string }) => ({
      ...(input.connector === undefined ? {} : { slug: input.connector }),
      ...(input.search === undefined ? {} : { search: input.search }),
    });

    const refuseUnknownConnector = <A, R>(effect: Effect.Effect<A, ToolNotOffered, R>) =>
      Effect.catchTag(
        effect,
        "ToolNotOffered",
        () =>
          new Refused({
            reason:
              "You can use no connector by that name. Name it as its tools' names start, or leave it out to list every connector you can use.",
          }),
      );

    /** A command id for a tool call, the same on every retry of its forward. */
    const commandIdOf = (requestId: string) => CommandId.make(`tool:${requestId}`);

    const refuseFailure = <A, E extends { readonly message: string }, R>(
      effect: Effect.Effect<A, E, R>,
    ) => Effect.mapError(effect, (error) => new Refused({ reason: error.message }));

    const requirePrimary = Effect.fn("BotTools.requirePrimary")(function* (caller: BotSession) {
      const self = yield* store.find(caller.botId);
      if (Option.isNone(self) || !self.value.bot.primary) {
        return yield* new Refused({ reason: "Only the primary bot can do this." });
      }
    });

    /** The image a bot named for its theme's background, read from its workspace and typed by its bytes. */
    const backgroundOf = Effect.fn("BotTools.backgroundOf")(function* (
      root: Option.Option<string>,
      given: string,
    ) {
      if (Option.isNone(root)) {
        return yield* new Refused({ reason: THEME_NOTES.background(BACKGROUND_PROBLEMS.missing) });
      }
      const read = yield* readWorkspaceFile(root.value, given, MAX_THEME_BACKGROUND_SIZE);
      if (read._tag !== "read") {
        return yield* new Refused({
          reason: THEME_NOTES.background(BACKGROUND_PROBLEMS[read._tag]),
        });
      }
      const mediaType = imageTypeOf(read.bytes);
      if (mediaType !== "image/jpeg" && mediaType !== "image/png" && mediaType !== "image/webp") {
        return yield* new Refused({
          reason: THEME_NOTES.background("is not a JPEG, PNG or WebP image."),
        });
      }
      if (!isWhole(read.bytes, mediaType)) {
        return yield* new Refused({
          reason: THEME_NOTES.background("is cut short: the image does not hold its whole file."),
        });
      }
      if (isAnimated(read.bytes, mediaType)) {
        return yield* new Refused({
          reason: THEME_NOTES.background("is animated, and a theme's background stays still."),
        });
      }
      return { bytes: read.bytes, mediaType } satisfies BackgroundImage;
    });

    interface Call {
      readonly requestId: string;
      readonly caller: BotSession;
      /** The engine session the call came from. */
      readonly sessionId: SessionId;
      readonly arguments: Schema.Json;
    }

    /** A handler that decodes its arguments with the tool's schema, then runs. */
    const framedHandler =
      <S extends Schema.Decoder<unknown>, E, R>(
        schema: S,
        run: (input: S["Type"], call: Call) => Effect.Effect<Answered, E, R>,
      ) =>
      (call: Call) =>
        Schema.decodeEffect(schema)(call.arguments, DECODE_OPTIONS).pipe(
          Effect.mapError((error) => new Refused({ reason: error.message })),
          Effect.flatMap((input) => run(input, call)),
        );

    /** A handler whose answer is a value, which the bridge encodes for the bot. */
    const handler = <S extends Schema.Decoder<unknown>, E, R>(
      schema: S,
      run: (input: S["Type"], call: Call) => Effect.Effect<Schema.Json, E, R>,
    ) =>
      framedHandler(schema, (input, call) =>
        Effect.map(run(input, call), (value): Answered => ({ _tag: "result", value })),
      );

    /**
     * Claims a `j3` call for its turn before it acts, so it acts once and
     * only for a running turn: a connector's, or one that changes MCP
     * servers or skills, which the harness ran only once its permission mode
     * let it (decision 0049).
     */
    const claim = (tool: string, call: Call) =>
      turnTools
        .claimConnectorCall({
          tool,
          requestId: call.requestId,
          caller: call.caller,
          arguments: call.arguments,
        })
        .pipe(
          Effect.catchTags({
            TurnEnded: (error) => new Refused({ reason: error.message }),
            CallCutOff: (error) => new Refused({ reason: error.message }),
          }),
        );

    const callerOf = (call: Call): Caller => ({
      botId: call.caller.botId,
      requestId: call.requestId,
    });

    /** A management tool's answer, its refusal in the bot's words. */
    const managed = (effect: Effect.Effect<Schema.Json, ManagementRefused>) =>
      Effect.mapError(effect, (refused) => new Refused({ reason: refused.reason }));

    /** A management tool that changes something: claimed for its turn, then run. */
    const changing = (
      tool: ToolName,
      call: Call,
      run: Effect.Effect<Schema.Json, ManagementRefused>,
    ) => Effect.andThen(claim(tool, call), managed(run));

    /** Hands a turn tool's call to the turn it belongs to. */
    const admit = (call: TurnToolCall) =>
      turnTools.call(call).pipe(
        Effect.catchTags({
          TurnEnded: (error) => new Refused({ reason: error.message }),
          TurnToolRefused: (error) => new Refused({ reason: error.message }),
          Conflict: (error) => new Refused({ reason: error.message }),
        }),
      );

    // ---- Apps and the Pinned strip ---------------------------------------------------

    const noApp = (id: string) =>
      new Refused({
        reason: `No app has the id ${id}; it may have been deleted. \`list_apps\` shows the apps now.`,
      });

    /** The app a bot named, by an id from `list_apps`. */
    const appNamed = Effect.fn("BotTools.appNamed")(function* (id: string) {
      const appId = Option.getOrNull(Schema.decodeOption(BotAppId)(id));
      const found = appId === null ? Option.none<BotAppSummary>() : yield* botApps.find(appId);
      if (Option.isNone(found)) return yield* noApp(id);
      return found.value;
    });

    /** Who an app's maker or a record's writer is to the bot that reads: itself, or a teammate's id. */
    const botAs = (caller: BotId, botId: BotId): AppDataAuthor =>
      botId === caller ? "you" : { teammate: botId };
    const authorAs = (caller: BotId, author: AppAuthor): AppDataAuthor =>
      author._tag === "operator" ? "user" : botAs(caller, author.botId);

    const appListed = (caller: BotId, app: BotAppSummary) => {
      const madeBy = botAs(caller, app.madeBy);
      return {
        id: app.id,
        name: app.name,
        description: app.description,
        madeBy: typeof madeBy === "string" ? madeBy : madeBy.teammate,
        version: app.version,
        pinned: app.pinned,
        archived: app.archived,
      } satisfies Schema.Json;
    };

    /** The key of the strip a bot's id names: a bot, a room or an app, looked up in that order. */
    const pinKeyNamed = Effect.fn("BotTools.pinKeyNamed")(function* (id: string) {
      const botId = Option.getOrNull(Schema.decodeOption(BotId)(id));
      if (botId !== null && Option.isSome(yield* store.find(botId))) {
        return { _tag: "bot", botId } satisfies PinKey;
      }
      const appId = Option.getOrNull(Schema.decodeOption(BotAppId)(id));
      if (appId !== null && Option.isSome(yield* botApps.find(appId))) {
        return { _tag: "app", appId } satisfies PinKey;
      }
      const roomId = Option.getOrNull(Schema.decodeOption(RoomId)(id));
      if (roomId !== null && Option.isSome(yield* rooms.find(roomId))) {
        return { _tag: "room", roomId } satisfies PinKey;
      }
      return yield* new Refused({
        reason: `Nothing changed: no bot, room or app has the id ${id}. \`list_teammates\` and \`list_apps\` show them now.`,
      });
    });

    /** The strip as the bot reads it, first to last. */
    const stripAs = Effect.fn("BotTools.stripAs")(function* (
      caller: BotId,
      strip: ReadonlyArray<PinKey>,
    ) {
      const named = (found: Option.Option<{ readonly name: string }>) =>
        Option.match(found, { onNone: () => null, onSome: ({ name }) => name });
      const listed: Array<{ kind: PinKey["_tag"]; id: string; name: string | null }> = [];
      for (const key of strip) {
        switch (key._tag) {
          case "bot": {
            const found = Option.map(yield* store.find(key.botId), ({ bot }) => bot.profile);
            listed.push({
              kind: "bot",
              id: key.botId,
              name: key.botId === caller ? "you" : named(found),
            });
            break;
          }
          case "room":
            listed.push({
              kind: "room",
              id: key.roomId,
              name: named(yield* rooms.find(key.roomId)),
            });
            break;
          case "app":
            listed.push({
              kind: "app",
              id: key.appId,
              name: named(yield* botApps.find(key.appId)),
            });
            break;
        }
      }
      return listed;
    });

    const handlers: {
      readonly [N in ToolName]: (call: Call) => Effect.Effect<Answered, Refused | TurnToolRetry>;
    } = {
      say: handler(tools.say.input, (input, call) => admit({ tool: "say", input, ...call })),
      ask: handler(tools.ask.input, (input, call) => admit({ tool: "ask", input, ...call })),
      react: handler(tools.react.input, (input, call) => admit({ tool: "react", input, ...call })),
      request_browser_help: handler(tools.request_browser_help.input, (input, call) =>
        admit({ tool: "request_browser_help", input, ...call }),
      ),
      message_bot: handler(tools.message_bot.input, (input, call) =>
        admit({ tool: "message_bot", input, ...call }),
      ),
      set_routine: handler(tools.set_routine.input, (input, call) =>
        admit({ tool: "set_routine", input, ...call }),
      ),
      finish_step: handler(tools.finish_step.input, (input, call) =>
        admit({ tool: "finish_step", input, ...call }),
      ),
      set_operator_name: handler(tools.set_operator_name.input, (input, call) =>
        admit({ tool: "set_operator_name", input, ...call }),
      ),
      ask_for_secret: handler(tools.ask_for_secret.input, (input, call) =>
        admit({ tool: "ask_for_secret", input, ...call }),
      ),
      list_secrets: handler(tools.list_secrets.input, (_input, { caller }) =>
        secrets.usableBy(caller.botId).pipe(
          Effect.map(listAnswer),
          Effect.catchTag("Conflict", () =>
            Effect.succeed<Schema.Json>({
              status: "unavailable",
              note: FILL_NOTES["secrets-unavailable"],
            }),
          ),
        ),
      ),
      fill_credential: handler(tools.fill_credential.input, (input, call) =>
        logins
          .fillLogin({
            requestId: call.requestId,
            caller: call.caller,
            secret: input.secret,
            field: input.field,
            submit: input.submit ?? false,
            arguments: call.arguments,
          })
          .pipe(
            Effect.map(fillAnswer),
            Effect.catchTags({
              TurnEnded: (error) => new Refused({ reason: error.message }),
              TurnToolRefused: (error) => new Refused({ reason: error.message }),
              Conflict: (error) => new Refused({ reason: error.message }),
            }),
          ),
      ),
      fill_form: handler(tools.fill_form.input, (input, call) =>
        logins
          .fillForm({
            requestId: call.requestId,
            caller: call.caller,
            secret: input.secret,
            arguments: call.arguments,
          })
          .pipe(
            Effect.map(formAnswer),
            Effect.catchTags({
              TurnEnded: (error) => new Refused({ reason: error.message }),
              TurnToolRefused: (error) => new Refused({ reason: error.message }),
              Conflict: (error) => new Refused({ reason: error.message }),
            }),
          ),
      ),
      list_connector_resources: framedHandler(
        tools.list_connector_resources.input,
        (input, { caller }) =>
          connectors
            .resources({ botId: caller.botId, ...scopeOf(input) })
            .pipe(Effect.map(asText), refuseUnknownConnector),
      ),
      read_connector_resource: framedHandler(
        tools.read_connector_resource.input,
        (input, { caller }) =>
          connectors
            .readResource({
              botId: caller.botId,
              slug: input.connector,
              uri: input.uri,
              hooks: askFor(caller.botId),
            })
            .pipe(Effect.map(asText), refuseUnknownConnector),
      ),
      list_connector_events: framedHandler(tools.list_connector_events.input, (input, { caller }) =>
        connectors
          .events({ botId: caller.botId, ...scopeOf(input) })
          .pipe(Effect.map(asText), refuseUnknownConnector),
      ),
      list_connector_prompts: framedHandler(
        tools.list_connector_prompts.input,
        (input, { caller }) =>
          connectors
            .prompts({ botId: caller.botId, ...scopeOf(input) })
            .pipe(Effect.map(asText), refuseUnknownConnector),
      ),
      get_connector_prompt: framedHandler(tools.get_connector_prompt.input, (input, { caller }) =>
        connectors
          .getPrompt({
            botId: caller.botId,
            slug: input.connector,
            name: input.name,
            arguments: input.arguments ?? {},
            hooks: askFor(caller.botId),
          })
          .pipe(Effect.map(asText), refuseUnknownConnector),
      ),
      list_connector_skills: framedHandler(tools.list_connector_skills.input, (input, { caller }) =>
        connectors
          .skills({ botId: caller.botId, ...scopeOf(input) })
          .pipe(Effect.map(asText), refuseUnknownConnector),
      ),
      // Loading a skill asks first, as the bot's permission mode says: what
      // it says becomes the bot's instructions for the task (decision 0089).
      use_connector_skill: framedHandler(tools.use_connector_skill.input, (input, call) =>
        Effect.flatMap(claim("use_connector_skill", call), (place) =>
          connectors
            .loadSkill({
              botId: call.caller.botId,
              slug: input.connector,
              skill: input.skill,
              started: (connector) => steps.started(place, { connectorId: connector.id, ui: null }),
            })
            .pipe(Effect.map(asText), refuseUnknownConnector),
        ),
      ),
      read_connector_skill_file: framedHandler(
        tools.read_connector_skill_file.input,
        (input, { caller }) =>
          connectors
            .readSkillFile({
              botId: caller.botId,
              slug: input.connector,
              skill: input.skill,
              path: input.path,
            })
            .pipe(Effect.map(asText), refuseUnknownConnector),
      ),
      remember: handler(tools.remember.input, (input, { caller }) =>
        memory
          .remember({
            botId: caller.botId,
            fact: input.fact,
            tier: input.tier ?? "log",
            scope: input.scope ?? "bot",
          })
          .pipe(
            refuseFailure,
            Effect.map((result): Schema.Json => ({ ...result })),
          ),
      ),
      forget: handler(tools.forget.input, (input, { caller }) =>
        memory.forget({ botId: caller.botId, fact: input.fact, scope: input.scope ?? "bot" }).pipe(
          refuseFailure,
          Effect.map((result): Schema.Json => ({ ...result })),
        ),
      ),
      recall: handler(tools.recall.input, (input, { caller }) =>
        memory
          .recall({
            botId: caller.botId,
            query: input.query,
            scope: input.scope,
            limit: input.limit ?? 10,
          })
          .pipe(
            Effect.map((facts): Schema.Json => ({ facts: facts.map((fact) => ({ ...fact })) })),
          ),
      ),
      list_routines: handler(tools.list_routines.input, (_input, { caller }) =>
        routines.list(caller.botId).pipe(
          Effect.flatMap(encodeJson(Schema.Array(Routine))),
          Effect.orDie,
          Effect.map((list): Schema.Json => ({ routines: list })),
        ),
      ),
      phone_status: handler(tools.phone_status.input, () =>
        devices.phones.pipe(
          Effect.map((phones): Schema.Json => ({
            phones: phones.flatMap(({ id, name, phone }) =>
              phone === undefined
                ? []
                : [
                    {
                      id,
                      name,
                      connected: phone.connected,
                      since: DateTime.formatIso(phone.since),
                    },
                  ],
            ),
          })),
        ),
      ),
      list_teammates: handler(tools.list_teammates.input, (_input, { caller }) =>
        Effect.gen(function* () {
          const all = yield* store.list;
          const teammates = all
            .filter(({ bot }) => bot.id !== caller.botId)
            .map(({ bot }) => ({
              id: bot.id,
              name: bot.profile.name,
              title: bot.profile.title,
              job: bot.profile.job,
              listed: !bot.hidden,
            }));
          const listed = (room: Room) => ({
            id: room.id,
            name: room.name,
            members: [...room.members],
            archived: room.status === "archived",
            listed: !room.hidden,
            // A room of bots only, which the operator reads and never writes in.
            withUser: room.botsOnly !== true,
          });
          const primary = all.some(({ bot }) => bot.id === caller.botId && bot.primary);
          // The primary bot may show or hide any room, so it is told of those
          // it is not in too: their names and members, never what they say.
          const everyRoom = primary ? yield* rooms.list : yield* rooms.ofBot(caller.botId);
          const isMember = (room: Room) => room.members.includes(caller.botId);
          const others = everyRoom.filter((room) => !isMember(room)).map(listed);
          return {
            teammates,
            rooms: everyRoom.filter(isMember).map(listed),
            ...(primary ? { otherRooms: others } : {}),
          } satisfies Schema.Json;
        }),
      ),
      start_room: handler(tools.start_room.input, (input, call) =>
        admit({ tool: "start_room", input, ...call }),
      ),
      // The read is framed as envelopes frame room entries: the bot gets its text.
      read_room: framedHandler(tools.read_room.input, (input, call) =>
        admit({ tool: "read_room", input, ...call }).pipe(
          Effect.flatMap((value) => decodeRoomRead(value).pipe(Effect.orDie)),
          Effect.map(({ text }): Answered => ({ _tag: "text", text, isError: false })),
        ),
      ),
      // What was found is framed as envelopes frame what was said: the bot gets its text.
      search_messages: framedHandler(tools.search_messages.input, (input, { caller }) =>
        Effect.map(
          searchMessages(caller.botId, {
            query: input.query,
            count: input.count ?? MESSAGE_SEARCH_COUNT.default,
            skip: input.skip ?? 0,
          }),
          (text): Answered => ({ _tag: "text", text, isError: false }),
        ),
      ),
      // Framed the same way: what was on their screen may have written it.
      read_screen_runs: framedHandler(tools.read_screen_runs.input, (input, { caller }) =>
        Effect.map(
          readScreenRuns(caller.botId, {
            count: input.count ?? SCREEN_HISTORY_COUNT.default,
            skip: input.skip ?? 0,
          }),
          (text): Answered => ({ _tag: "text", text, isError: false }),
        ),
      ),
      // A turn tool of its own: the bot is saved with the call's pin on its
      // turn, which only this service's `Bots` can do.
      create_bot: handler(tools.create_bot.input, (input, call) =>
        Effect.gen(function* () {
          yield* requirePrimary(call.caller);
          return yield* turnTools
            .createBot({
              requestId: call.requestId,
              caller: call.caller,
              arguments: call.arguments,
              create: (madeBy) =>
                bots
                  .create({
                    commandId: commandIdOf(call.requestId),
                    draft: {
                      name: input.name,
                      ...(input.title === undefined ? {} : { title: input.title }),
                      ...(input.job === undefined ? {} : { job: input.job }),
                      hidden: !input.listed,
                      ...(input.model === undefined ? {} : modelSettingsOf(input.model)),
                    },
                    madeBy,
                  })
                  .pipe(
                    Effect.map((bot) => bot.id),
                    Effect.catchTags({
                      NotFound: (error) => new TurnToolRefused({ reason: error.message }),
                      Invalid: (error) => new TurnToolRefused({ reason: error.message }),
                      Conflict: (error) => new TurnToolRefused({ reason: error.message }),
                    }),
                  ),
            })
            .pipe(
              Effect.catchTags({
                TurnEnded: (error) => new Refused({ reason: error.message }),
                TurnToolRefused: (error) => new Refused({ reason: error.message }),
                Conflict: (error) => new Refused({ reason: error.message }),
              }),
            );
        }),
      ),
      update_bot: handler(tools.update_bot.input, (input, call) =>
        Effect.gen(function* () {
          yield* requirePrimary(call.caller);
          const { id, model, ...profile } = input;
          const bot = yield* bots
            .update({
              commandId: commandIdOf(call.requestId),
              botId: BotId.make(id),
              changes: { profile, ...(model === undefined ? {} : modelSettingsOf(model)) },
            })
            .pipe(refuseFailure);
          const saved = yield* encodeJson(Profile)(bot.profile).pipe(Effect.orDie);
          return {
            profile: saved,
            model: {
              account: bot.model.providerId,
              model: bot.model.modelId,
              effort: bot.effort,
              fast: bot.fast,
            },
          } satisfies Schema.Json;
        }),
      ),
      list_models: handler(tools.list_models.input, (_input, { caller }) =>
        Effect.gen(function* () {
          yield* requirePrimary(caller);
          const self = yield* store.find(caller.botId);
          if (Option.isNone(self)) return yield* new Refused({ reason: "You no longer exist." });
          return modelListing(yield* engineState.current, self.value.bot.model);
        }),
      ),
      search_mcp_servers: handler(tools.search_mcp_servers.input, (input, call) =>
        managed(management.searchServers(callerOf(call), input)),
      ),
      list_mcp_servers: handler(tools.list_mcp_servers.input, (_input, call) =>
        managed(management.listServers(callerOf(call))),
      ),
      // A server that needs the operator's yes asks it on a card, which wakes
      // the bot for the audience of the turn that asked.
      add_mcp_server: handler(tools.add_mcp_server.input, (input, call) =>
        Effect.flatMap(claim("add_mcp_server", call), (place) =>
          managed(
            management.addServer(
              {
                ...callerOf(call),
                turn: {
                  sessionId: place.sessionId,
                  botId: call.caller.botId,
                  turnId: place.turnId,
                  audience: place.audience,
                },
              },
              input,
            ),
          ),
        ),
      ),
      update_mcp_server: handler(tools.update_mcp_server.input, (input, call) =>
        changing("update_mcp_server", call, management.updateServer(callerOf(call), input)),
      ),
      remove_mcp_server: handler(tools.remove_mcp_server.input, (input, call) =>
        changing("remove_mcp_server", call, management.removeServer(callerOf(call), input)),
      ),
      set_mcp_server_bots: handler(tools.set_mcp_server_bots.input, (input, call) =>
        changing("set_mcp_server_bots", call, management.setServerBots(callerOf(call), input)),
      ),
      list_skills: handler(tools.list_skills.input, (_input, call) =>
        managed(management.listSkills(callerOf(call))),
      ),
      save_skill: handler(tools.save_skill.input, (input, call) =>
        changing("save_skill", call, management.saveSkill(callerOf(call), input)),
      ),
      install_skill: handler(tools.install_skill.input, (input, call) =>
        changing("install_skill", call, management.installSkill(callerOf(call), input)),
      ),
      remove_skill: handler(tools.remove_skill.input, (input, call) =>
        changing("remove_skill", call, management.removeSkill(callerOf(call), input)),
      ),
      theme_read: handler(tools.theme_read.input, (input, { caller }) =>
        Effect.gen(function* () {
          const library = yield* themes.library;
          const maker = (theme: SavedTheme) =>
            theme.madeBy._tag === "operator"
              ? "your user"
              : theme.madeBy.botId === caller.botId
                ? "you"
                : "another bot";
          const builtIn = BUILT_IN_THEME_IDS.find((id) => id === input.theme);
          const asked =
            input.theme === undefined
              ? undefined
              : builtIn !== undefined
                ? { id: builtIn, ...definitionAnswer(BUILT_IN_THEMES[builtIn]) }
                : yield* themes.find(input.theme).pipe(
                    Effect.flatMap(
                      Option.match({
                        onNone: () =>
                          new Refused({
                            reason: `There is no theme ${input.theme}. Call \`theme_read\` without \`theme\` to list them.`,
                          }),
                        onSome: (theme) =>
                          Effect.succeed({
                            id: theme.id,
                            ...definitionAnswer(theme.definition),
                            hasBackground: theme.background !== null,
                          }),
                      }),
                    ),
                  );
          return {
            guide: THEME_GUIDE,
            builtIn: BUILT_IN_THEME_IDS.map((id) => ({
              id,
              name: BUILT_IN_THEMES[id].name,
              description: BUILT_IN_THEMES[id].description ?? "",
            })),
            saved: library.themes.map((theme) => ({
              id: theme.id,
              name: theme.definition.name,
              madeBy: maker(theme),
              hasBackground: theme.background !== null,
            })),
            inUse: library.theme ?? library.defaultTheme,
            ...(asked === undefined ? {} : { theme: asked }),
          } satisfies Schema.Json;
        }),
      ),
      theme_save: handler(tools.theme_save.input, (input, call) =>
        Effect.gen(function* () {
          const self = yield* store.find(call.caller.botId);
          if (Option.isNone(self)) return yield* new Refused({ reason: "You are not a bot here." });
          const background =
            input.background === undefined
              ? null
              : yield* backgroundOf(self.value.workspaceRoot, input.background);
          const saved = yield* themes
            .saveFromBot({
              commandId: commandIdOf(call.requestId),
              botId: call.caller.botId,
              themeId: input.id,
              definition: definitionOf(input),
              background,
            })
            .pipe(
              Effect.catchTags({
                ThemeRefused: (refused) => new Refused({ reason: refusedTheme(input.id, refused) }),
                Conflict: (error) => new Refused({ reason: error.message }),
              }),
            );
          return {
            status: "saved",
            id: saved.theme.id,
            adjustments: saved.adjustments.map((a) => ({ ...a })),
            note: THEME_NOTES.saved,
          } satisfies Schema.Json;
        }),
      ),
      list_apps: handler(tools.list_apps.input, (_input, { caller }) =>
        Effect.map(botApps.library, ({ apps: library }): Schema.Json => ({
          apps: library.map((app) => appListed(caller.botId, app)),
        })),
      ),
      read_app: handler(tools.read_app.input, (input, { caller }) =>
        Effect.gen(function* () {
          const app = yield* appNamed(input.app);
          const state = yield* botApps.state(app.id);
          if (Option.isNone(state)) return yield* noApp(input.app);
          const manifest = yield* encodeJson(BotAppManifest)(state.value.manifest).pipe(
            Effect.orDie,
          );
          const read = { ...appListed(caller.botId, app), manifest } satisfies Schema.Json;
          if (input.folder === undefined) return read;
          const written = yield* botApps
            .checkout({ botId: caller.botId, appId: app.id, folder: input.folder })
            .pipe(Effect.catchTag("NotFound", () => noApp(input.app)));
          if (written._tag === "refused") {
            return yield* new Refused({ reason: `Nothing was written: ${written.problem}` });
          }
          return {
            ...read,
            folder: `apps/${input.folder}/`,
            note: `Version ${written.version} is in apps/${input.folder}/. Change it there, then publish it with \`publish_app\` (slug "${input.folder}", app "${app.id}").`,
          } satisfies Schema.Json;
        }),
      ),
      // From the caller's own workspace: any bot publishes any app's next version.
      publish_app: handler(tools.publish_app.input, (input, call) =>
        Effect.gen(function* () {
          const appId = input.app === undefined ? null : (yield* appNamed(input.app)).id;
          const place = yield* claim("publish_app", call);
          const published = yield* botApps
            .publish({
              commandId: commandIdOf(call.requestId),
              botId: call.caller.botId,
              slug: input.slug,
              appId,
              note: input.note ?? null,
              place,
            })
            .pipe(refuseFailure);
          switch (published._tag) {
            case "refused":
              return yield* new Refused({ reason: `Nothing was published: ${published.problem}` });
            case "unchanged":
              return {
                status: "unchanged",
                app: published.appId,
                version: published.version,
                note: "The folder is as this version already has it.",
              } satisfies Schema.Json;
            case "published":
              return {
                status: "published",
                app: published.appId,
                version: published.version,
                migrated: published.migrated,
                ...(published.shown
                  ? {}
                  : {
                      note: "Your user sees it on the Apps page; this turn's reply shows nothing of it.",
                    }),
              } satisfies Schema.Json;
          }
        }),
      ),
      // Framed as data: the operator and every bot wrote what the records hold.
      read_app_data: framedHandler(tools.read_app_data.input, (input, { caller }) =>
        Effect.gen(function* () {
          const app = yield* appNamed(input.app);
          const snapshot = yield* appData
            .snapshot(app.id, {
              ...(input.collection === undefined ? {} : { collection: input.collection }),
              ...(input.where === undefined ? {} : { where: input.where }),
              ...(input.limit === undefined ? {} : { limit: input.limit }),
            })
            .pipe(Effect.catchTag("NotFound", () => noApp(input.app)));
          const text = yield* renderAppData({
            app: { id: app.id, name: app.name, version: snapshot.version },
            records: snapshot.records.map((record) => ({
              id: record.id,
              collection: record.collection,
              rev: record.rev,
              fields: record.fields,
              createdBy: authorAs(caller.botId, record.createdBy),
              updatedBy: authorAs(caller.botId, record.updatedBy),
              updatedAt: DateTime.formatIso(record.updatedAt),
            })),
          }).pipe(Effect.provide(SecureRandom.layerWebCrypto));
          return { _tag: "text", text, isError: false } satisfies Answered;
        }),
      ),
      // Any app, whoever made it: an app is the operator's, and every bot works in it alike.
      write_app_data: handler(tools.write_app_data.input, (input, call) =>
        Effect.gen(function* () {
          yield* claim("write_app_data", call);
          const app = yield* appNamed(input.app);
          const outcome = yield* appData
            .write({
              commandId: commandIdOf(call.requestId),
              appId: app.id,
              version: null,
              author: { _tag: "bot", botId: call.caller.botId },
              ops: input.ops,
            })
            .pipe(
              Effect.catchTag("NotFound", () => noApp(input.app)),
              refuseFailure,
            );
          if (outcome._tag === "refused") {
            return yield* new Refused({
              reason: `Nothing changed (${outcome.reason}): ${outcome.detail}`,
            });
          }
          return {
            status: "applied",
            records: outcome.records.map((record) => ({ id: record.id, rev: record.rev })),
            removed: [...outcome.removed],
          } satisfies Schema.Json;
        }),
      ),
      archive_app: handler(tools.archive_app.input, (input, call) =>
        Effect.gen(function* () {
          yield* claim("archive_app", call);
          const app = yield* appNamed(input.app);
          const updated = yield* botApps
            .update({
              commandId: commandIdOf(call.requestId),
              appId: app.id,
              archived: input.archived ?? true,
            })
            .pipe(
              Effect.catchTag("NotFound", () => noApp(input.app)),
              refuseFailure,
            );
          return { app: updated.id, archived: updated.archived } satisfies Schema.Json;
        }),
      ),
      // Only the operator's yes on the card deletes it, which wakes the bot.
      delete_app: handler(tools.delete_app.input, (input, call) =>
        Effect.gen(function* () {
          const place = yield* claim("delete_app", call);
          const app = yield* appNamed(input.app);
          const card = yield* botApps
            .askDelete({
              commandId: commandIdOf(call.requestId),
              botId: call.caller.botId,
              appId: app.id,
              place,
            })
            .pipe(
              Effect.catchTag("NotFound", () => noApp(input.app)),
              refuseFailure,
            );
          if (card === null) {
            return yield* new Refused({
              reason:
                "Nothing was asked: this turn speaks to no one, so no card can ask your user. Ask in a turn that answers them.",
            });
          }
          return {
            status: "asked",
            note: "A card in your reply asks your user. Nothing is deleted until they say yes; you are woken when they answer.",
          } satisfies Schema.Json;
        }),
      ),
      // The bot arranges from the version it read, as a device does: when the
      // strip changed since, by the operator or another bot, nothing changes
      // and it gets the strip as it is now, to arrange again from there.
      arrange_pinned: handler(tools.arrange_pinned.input, (input, call) =>
        Effect.gen(function* () {
          const { botId } = call.caller;
          const now = Effect.flatMap(pins.strip, (strip) =>
            Effect.map(stripAs(botId, strip.pins), (pinned) => ({
              pinned,
              version: strip.version,
            })),
          );
          if (input.pinned === undefined) return (yield* now) satisfies Schema.Json;
          if (input.version === undefined) {
            return yield* new Refused({
              reason:
                "Nothing changed: give the strip's `version` as you read it. Call `arrange_pinned` with no `pinned` to read it.",
            });
          }
          if (new Set(input.pinned).size !== input.pinned.length) {
            return yield* new Refused({
              reason: "Nothing changed: the strip names something twice.",
            });
          }
          const place = yield* claim("arrange_pinned", call);
          const strip = yield* Effect.forEach(input.pinned, pinKeyNamed);
          const stale = yield* pins
            .arrange({
              commandId: commandIdOf(call.requestId),
              pins: strip,
              version: PinsVersion.make(input.version),
              by: { _tag: "bot", botId, place },
            })
            .pipe(
              Effect.as(false),
              Effect.catchTags({
                Invalid: () =>
                  new Refused({
                    reason:
                      "Nothing changed: something in the strip was deleted meanwhile. `list_teammates` and `list_apps` show what there is now.",
                  }),
                Conflict: (conflict) =>
                  conflict.reason === "pins-stale"
                    ? Effect.succeed(true)
                    : new Refused({ reason: conflict.message }),
              }),
            );
          const current = yield* now;
          return (
            stale
              ? {
                  status: "changed-since",
                  note: "Nothing changed: the strip changed since the version you read. Here it is now: arrange it again from this one.",
                  ...current,
                }
              : { status: "arranged", ...current }
          ) satisfies Schema.Json;
        }),
      ),
      // A bot or a room, by its id: bots are looked up first, as ids of both
      // kinds are never the same (`Ids`). Both store one receipt
      // (`visibilityCommand`), so a retry finds its result either way. The
      // server keeps the operator's word for it, hidden; the bot reads listed.
      set_listed: handler(tools.set_listed.input, (input, call) =>
        Effect.gen(function* () {
          const commandId = commandIdOf(call.requestId);
          const botId = BotId.make(input.id);
          const hidden = !input.listed;
          if (Option.isSome(yield* store.find(botId))) {
            const shown = yield* bots
              .showOrHide({ commandId, caller: call.caller.botId, botId, hidden })
              .pipe(refuseFailure);
            return { id: shown.id, listed: !shown.hidden } satisfies Schema.Json;
          }
          const shown = yield* rooms
            .showOrHide({
              commandId,
              caller: call.caller.botId,
              roomId: RoomId.make(input.id),
              hidden,
            })
            .pipe(
              Effect.catchTag(
                "NotFound",
                () =>
                  new Refused({
                    reason: `Nothing changed: no bot or room has the id ${input.id}. \`list_teammates\` shows them now.`,
                  }),
              ),
              refuseFailure,
            );
          return { id: shown.id, listed: !shown.hidden } satisfies Schema.Json;
        }),
      ),
      // A member of a room the operator formed names it once its members agree;
      // the first name stands, and a later call is told the name it has.
      name_room: handler(tools.name_room.input, (input, call) =>
        Effect.gen(function* () {
          const roomId = Option.getOrNull(Schema.decodeOption(RoomId)(input.room));
          const unknown = () =>
            new Refused({
              reason: `Nothing changed: you are in no room with the id ${input.room}. Use the id the event that woke you gives.`,
            });
          if (roomId === null) return yield* unknown();
          const named = yield* rooms
            .nameByMember({
              commandId: commandIdOf(call.requestId),
              roomId,
              botId: call.caller.botId,
              name: input.name,
            })
            .pipe(Effect.catchTag("NotFound", unknown), refuseFailure);
          if (named._tag === "named-already") {
            return yield* new Refused({
              reason: `Nothing changed: a member already named the room "${named.name}", and that name stands.`,
            });
          }
          return { name: named.name } satisfies Schema.Json;
        }),
      ),
      // Any bot may change its own profile or a teammate's: the one it asks for
      // is the bot's to judge, and a teammate's conversation says who did it.
      update_profile: handler(tools.update_profile.input, (input, call) =>
        Effect.gen(function* () {
          const { bot: target, avatar, temperament, ...rest } = input;
          if (Option.isNone(yield* store.find(call.caller.botId))) {
            return yield* new Refused({ reason: "You no longer exist." });
          }
          // A temperament comes from the bot's own job (decision 0189).
          if (temperament !== undefined && target !== undefined && target !== call.caller.botId) {
            return yield* new Refused({ reason: MANAGEMENT_REFUSED.othersTemperament });
          }
          const unknown = () =>
            new Refused({ reason: MANAGEMENT_REFUSED.unknownBot(target ?? call.caller.botId) });
          const botId =
            target === undefined
              ? call.caller.botId
              : Option.getOrNull(Schema.decodeOption(BotId)(target));
          const found = botId === null ? Option.none() : yield* store.find(botId);
          if (Option.isNone(found)) return yield* unknown();
          // A part of the avatar left out stays as the bot has it.
          const profile =
            avatar === undefined
              ? rest
              : { ...rest, avatar: { ...found.value.bot.profile.avatar, ...avatar } };
          const bot = yield* bots
            .update({
              commandId: commandIdOf(call.requestId),
              botId: found.value.bot.id,
              changes: {
                // A temperament alone leaves the profile, and the instructions it renders, as they are.
                ...(Object.keys(profile).length === 0 ? {} : { profile }),
                ...(temperament === undefined ? {} : { temperament }),
              },
              by: call.caller.botId,
            })
            .pipe(Effect.catchTag("NotFound", unknown), refuseFailure);
          return yield* encodeJson(Profile)(bot.profile).pipe(Effect.orDie);
        }),
      ),
    };

    const isToolName = (name: string): name is ToolName => Object.hasOwn(handlers, name);

    /**
     * A `browser_*` call runs only while the bot's browser is on, and the
     * session it came from was started with it, so the tools and the rules
     * for them always come together.
     */
    const browsing = Effect.fn("BotTools.browsing")(function* (caller: BotSession) {
      const found = yield* store.find(caller.botId);
      if (!caller.browser || Option.isNone(found) || !found.value.bot.browser) {
        return yield* new Refused({ reason: BROWSER_NOTES.off });
      }
      return caller.botId;
    });

    /** A browser tool's answer, its refusal in the bot's words. */
    const browserHandler = <S extends Schema.Decoder<unknown>, R extends Schema.Top>(
      schema: S,
      result: R,
      run: (
        botId: BotId,
        input: S["Type"],
        caller: BotSession,
      ) => Effect.Effect<R["Type"], BrowserToolRefused>,
    ) =>
      framedHandler(schema, (input, call) =>
        Effect.gen(function* () {
          const botId = yield* browsing(call.caller);
          const value = yield* run(botId, input, call.caller).pipe(
            Effect.mapError(refusedByBrowser),
          );
          return {
            _tag: "result",
            value: yield* encodeJson(result)(value).pipe(Effect.orDie),
          } as const;
        }),
      );

    const decodeAction = Schema.decodeUnknownEffect(BrowserAction);

    /**
     * Where a browser call is, claimed for its turn: none for one no turn of
     * the session holds, as a subagent's, or one that cannot be claimed now.
     */
    const placeOf = (tool: BrowserToolName, call: Call): Effect.Effect<Option.Option<CallPlace>> =>
      turnTools
        .claimConnectorCall({
          tool,
          requestId: call.requestId,
          caller: call.caller,
          arguments: call.arguments,
        })
        .pipe(Effect.asSome, Effect.orElseSucceed(Option.none));

    /** Keeps what a call's actions did on its step, once the claim of `place` is known. */
    const keepDid = (
      place: Fiber.Fiber<Option.Option<CallPlace>>,
      acts: ReadonlyArray<ActDid>,
    ): Effect.Effect<void> =>
      Effect.flatMap(Fiber.join(place), (found) =>
        Option.isSome(found) ? browserActs.did(found.value, acts) : Effect.void,
      );

    /** A batch's step as it runs, its action checked as `browser_act` checks one. */
    const planStep = (step: BrowserBatchStep, i: number): Effect.Effect<BatchPlanStep, Refused> => {
      const snapshot = step.snapshot ?? false;
      switch (step.step) {
        case "navigate": {
          const { step: _, snapshot: _snapshot, ...input } = step;
          return Effect.succeed({ _tag: "navigate", input, snapshot });
        }
        case "act": {
          const { step: _, snapshot: _snapshot, ...flat } = step;
          return decodeAction(flat, DECODE_OPTIONS).pipe(
            Effect.mapError(
              (error) =>
                new Refused({
                  reason: `Nothing ran: step ${i + 1} is not right. ${error.message}`,
                }),
            ),
            Effect.map((action) => ({ _tag: "act", action, snapshot }) as const),
          );
        }
        case "wait": {
          const { step: _, snapshot: _snapshot, ...input } = step;
          return Effect.succeed({ _tag: "wait", input, snapshot });
        }
        case "dialog": {
          const { step: _, snapshot: _snapshot, ...input } = step;
          return Effect.succeed({ _tag: "dialog", input, snapshot });
        }
      }
    };

    const browserHandlers: {
      readonly [N in BrowserToolName]: (
        call: Call,
      ) => Effect.Effect<Answered, Refused | TurnToolRetry>;
    } = {
      browser_tabs: browserHandler(browserTools.browser_tabs.input, BrowserTabsResult, (botId) =>
        Effect.map(browser.tools.tabs(botId), (tabs) => ({ tabs })),
      ),
      browser_open: browserHandler(
        browserTools.browser_open.input,
        BrowserTabResult,
        (_botId, input, caller) => browser.tools.open(caller, input),
      ),
      browser_navigate: browserHandler(
        browserTools.browser_navigate.input,
        BrowserTabResult,
        (_botId, input, caller) => browser.tools.navigate(caller, input),
      ),
      // A picture the bot asked for goes to it as an image beside the page's text.
      browser_snapshot: framedHandler(browserTools.browser_snapshot.input, (input, call) =>
        Effect.gen(function* () {
          yield* browsing(call.caller);
          const snapshot = yield* browser.tools
            .snapshot(call.caller, input)
            .pipe(Effect.mapError(refusedByBrowser));
          const { image, ...page } = snapshot;
          const value = yield* encodeJson(BrowserSnapshotResult)(
            image === undefined
              ? page
              : {
                  ...page,
                  image: {
                    width: image.width,
                    height: image.height,
                    ...(image.scale === undefined ? {} : { scale: image.scale }),
                  },
                },
          ).pipe(Effect.orDie);
          return image === undefined
            ? ({ _tag: "result", value } as const)
            : ({
                _tag: "image",
                text: encodeLine(value),
                image: { mimeType: image.mimeType, data: image.data },
              } as const);
        }),
      ),
      // The call is claimed for its turn beside the action, never before it, so its step can
      // say what it did without the action waiting on the claim, or a claim that fails keeping
      // it from running. Its step then says what it was to do.
      browser_act: framedHandler(browserTools.browser_act.input, (input, call) =>
        Effect.gen(function* () {
          yield* browsing(call.caller);
          const { tab, ...step } = input;
          const action = yield* decodeAction(step, DECODE_OPTIONS).pipe(
            Effect.mapError((error) => new Refused({ reason: error.message })),
          );
          const place = yield* Effect.forkIn(placeOf("browser_act", call), layerScope);
          const { did, ...done } = yield* browser.tools
            .act(call.caller, tab, action)
            .pipe(Effect.mapError(refusedByBrowser));
          if (did !== undefined)
            yield* Effect.forkIn(keepDid(place, [{ step: 0, did }]), layerScope);
          const value = yield* encodeJson(BrowserActResult)(sayingOpened(done)).pipe(Effect.orDie);
          return { _tag: "result", value } as const;
        }),
      ),
      // Every step is checked before any runs. The call is claimed for its turn, so its step
      // can say how far it got; one no turn of the session holds, as a subagent's, runs all
      // the same, and its step says only what it was to do.
      browser_batch: framedHandler(browserTools.browser_batch.input, (input, call) =>
        Effect.gen(function* () {
          yield* browsing(call.caller);
          const steps = yield* Effect.forEach(input.steps, planStep);
          const place = yield* turnTools
            .claimConnectorCall({
              tool: "browser_batch",
              requestId: call.requestId,
              caller: call.caller,
              arguments: call.arguments,
            })
            .pipe(
              Effect.asSome,
              Effect.catchTags({
                TurnEnded: () => Effect.succeedNone,
                CallCutOff: (error) => new Refused({ reason: error.message }),
              }),
            );
          const done = yield* browser.tools
            .batch(call.caller, input.tab, steps)
            .pipe(Effect.mapError(refusedByBrowser));
          if (Option.isSome(place)) {
            yield* browserBatches.ran(place.value, done.ran);
            yield* browserActs.did(place.value, done.acts);
          }
          const value = yield* encodeJson(BrowserBatchResult)(done.result).pipe(Effect.orDie);
          return { _tag: "result", value } as const;
        }),
      ),
      browser_evaluate: browserHandler(
        browserTools.browser_evaluate.input,
        BrowserEvaluateResult,
        (_botId, input, caller) => browser.tools.evaluate(caller, input),
      ),
      browser_wait_for: browserHandler(
        browserTools.browser_wait_for.input,
        BrowserDoneResult,
        (_botId, input, caller) => browser.tools.waitFor(caller, input),
      ),
      browser_dialog: browserHandler(
        browserTools.browser_dialog.input,
        BrowserDialogResult,
        (_botId, input, caller) => Effect.map(browser.tools.dialog(caller, input), sayingOpened),
      ),
      browser_close: browserHandler(
        browserTools.browser_close.input,
        BrowserDoneResult,
        (_botId, input, caller) => browser.tools.close(caller, input),
      ),
      // The person's bookmarks: read whole, and added to only in the bot's own folder.
      browser_bookmarks: handler(browserTools.browser_bookmarks.input, (input, call) =>
        Effect.gen(function* () {
          const botId = yield* browsing(call.caller);
          const reading = readingFor(yield* bookmarks.library, botId);
          switch (input.action) {
            case "search": {
              const found = reading.search(input.query ?? "", BOOKMARKS_FOUND);
              return {
                status: "found",
                bookmarks: found.bookmarks.map((bookmark) => ({ ...bookmark })),
                more: found.more,
              } satisfies Schema.Json;
            }
            case "list": {
              if (input.folder === undefined) {
                return {
                  status: "listed",
                  folders: [BOOKMARKS_BAR, OTHER_BOOKMARKS].map((id) => ({
                    id,
                    title: reading.pathOf(id),
                    holds: reading.folder(id).length,
                  })),
                } satisfies Schema.Json;
              }
              if (!reading.isFolder(input.folder)) {
                return yield* new Refused({ reason: BOOKMARK_NOTES.noFolder(input.folder) });
              }
              const items = reading.folder(input.folder);
              return {
                status: "listed",
                folder: reading.pathOf(input.folder),
                items: items.slice(0, BOOKMARKS_LISTED).map((item) => ({ ...item })),
                more: items.length > BOOKMARKS_LISTED,
              } satisfies Schema.Json;
            }
            case "add": {
              if (input.url === undefined || input.title === undefined) {
                return yield* new Refused({ reason: "Adding needs `url` and `title`." });
              }
              const self = yield* store.find(botId);
              if (Option.isNone(self)) {
                return yield* new Refused({ reason: "You are not a bot here." });
              }
              const added = yield* bookmarks
                .addFromBot({
                  commandId: commandIdOf(call.requestId),
                  botId,
                  folderTitle: self.value.bot.profile.name,
                  title: input.title,
                  url: input.url,
                })
                .pipe(
                  Effect.catchTag("Conflict", (conflict) =>
                    Effect.fail(
                      new Refused({
                        reason:
                          conflict.reason === "bookmarks-full"
                            ? BOOKMARK_NOTES.full(MAX_BOOKMARKS)
                            : conflict.message,
                      }),
                    ),
                  ),
                );
              return {
                status: "added",
                id: added.id,
                folder: readingFor(yield* bookmarks.library, botId).pathOf(added.parent),
                note: BOOKMARK_NOTES.added,
              } satisfies Schema.Json;
            }
          }
        }),
      ),
      // A bot reads and turns the extensions of its tabs' browsers; it only
      // asks to add or remove one, on a card the person says yes to.
      browser_extensions: handler(browserTools.browser_extensions.input, (input, call) =>
        Effect.gen(function* () {
          const botId = yield* browsing(call.caller);
          switch (input.action) {
            case "list": {
              const listed = yield* browser.tools
                .extensions(call.caller, input.tab)
                .pipe(Effect.mapError(refusedByBrowser));
              return {
                status: "listed",
                site: listed.site,
                extensions: listed.extensions.map((each) => ({
                  id: each.id,
                  name: each.name,
                  version: each.version,
                  from: EXTENSION_FROM[each.source],
                  ...(each.site === null ? {} : { site: each.site }),
                })),
                note: EXTENSION_NOTES.listed,
                ...(listed.notice === undefined ? {} : { notice: listed.notice }),
              } satisfies Schema.Json;
            }
            case "site": {
              if (input.extension === undefined || input.on === undefined) {
                return yield* new Refused({ reason: "`site` needs `extension` and `on`." });
              }
              const id = Schema.decodeOption(BrowserExtensionId)(input.extension);
              if (Option.isNone(id)) {
                return yield* new Refused({ reason: EXTENSION_NOTES.notRunning(input.extension) });
              }
              // Claimed first, so a forward of the call turns nothing twice.
              const place = yield* claim("browser_extensions", call);
              const turned = yield* browser.tools
                .extensionSite(call.caller, { tab: input.tab, extension: id.value, on: input.on })
                .pipe(Effect.mapError(refusedByBrowser));
              // It reaches the person's tabs of the site too, so they see it where the bot speaks.
              yield* extensionAsks.siteTurned({
                botId,
                place,
                extension: turned.name,
                site: turned.site,
                on: input.on,
              });
              return {
                status: "done",
                note: EXTENSION_NOTES.turned(turned.name, turned.site, input.on),
                ...(turned.notice === undefined ? {} : { notice: turned.notice }),
              } satisfies Schema.Json;
            }
            case "add":
            case "remove": {
              if (input.extension === undefined) {
                return yield* new Refused({ reason: `\`${input.action}\` needs \`extension\`.` });
              }
              const id = storeExtensionOf(input.extension);
              if (id === null) {
                return yield* new Refused({ reason: EXTENSION_NOTES.notStore(input.extension) });
              }
              const follows = yield* followed.follows(id);
              if (input.action === "add") {
                if (BUNDLED.has(id) || follows) {
                  return yield* new Refused({ reason: EXTENSION_NOTES.installed(id) });
                }
                if ((yield* followed.devices).length === 0) {
                  return yield* new Refused({ reason: EXTENSION_NOTES.noApp });
                }
              } else {
                if (BUNDLED.has(id)) {
                  return yield* new Refused({ reason: EXTENSION_NOTES.comesWithJ3(id) });
                }
                if (!follows)
                  return yield* new Refused({ reason: EXTENSION_NOTES.notFollowed(id) });
              }
              const place = yield* claim("browser_extensions", call);
              // A removal shows the copy the server or an app keeps, never the store's.
              const extension =
                input.action === "add"
                  ? yield* followed
                      .cardToAdd(id)
                      .pipe(
                        Effect.mapError(
                          (failure) => new Refused({ reason: cardRefusal(failure, id) }),
                        ),
                      )
                  : yield* followed.keptCard(id).pipe(
                      Effect.filterOrElse(Option.isSome, () => browser.extensionCardOf(id)),
                      Effect.flatMap(Effect.fromOption),
                      Effect.mapError(() => new Refused({ reason: EXTENSION_NOTES.noCopy(id) })),
                    );
              const asked = yield* extensionAsks
                .ask({
                  commandId: commandIdOf(call.requestId),
                  botId,
                  place,
                  ask: input.action,
                  extension,
                })
                .pipe(refuseFailure);
              switch (asked._tag) {
                case "speaks-nowhere":
                  return yield* new Refused({ reason: EXTENSION_NOTES.speaksNowhere });
                case "other-open":
                  return yield* new Refused({ reason: EXTENSION_NOTES.otherOpen(id, asked.ask) });
                case "too-many":
                  return yield* new Refused({ reason: EXTENSION_NOTES.tooMany });
                case "asked":
                  break;
              }
              return { status: "asked", note: EXTENSION_NOTES.asked } satisfies Schema.Json;
            }
          }
        }),
      ),
    };

    const isBrowserToolName = (name: string): name is BrowserToolName =>
      Object.hasOwn(browserHandlers, name);

    /**
     * The phone a bot's call reaches: the one it named, by its id or a name
     * no other has, or the only one linked. Refused when none is, or the bot
     * must say which, by id.
     */
    const phoneFor = Effect.fn("BotTools.phoneFor")(function* (named: string | undefined) {
      const phones = yield* phoneAccess.phones;
      const [only] = phones;
      if (only === undefined) return yield* new Refused({ reason: PHONE_NOTES.notAllowed });
      if (named === undefined && phones.length === 1) return only;
      const wanted = named?.toLocaleLowerCase();
      const byId = phones.find(({ deviceId }) => deviceId === named);
      const byName = phones.filter(({ name }) => name.toLocaleLowerCase() === wanted);
      const [found, other] = byId === undefined ? byName : [byId];
      if (found === undefined || other !== undefined) {
        const which = phones.map(({ deviceId, name }) => ({ id: deviceId, name }));
        return yield* new Refused({ reason: PHONE_NOTES.which(which) });
      }
      return found;
    });

    /** Why a phone did nothing, or may not have, as the bot reads it. */
    const phoneRefusal = (phone: BotPhone, failed: PhoneCallFailed): Refused => {
      switch (failed.reason) {
        case "out-of-reach":
          return new Refused({
            reason: PHONE_NOTES.outOfReach(phone.name, DateTime.formatIso(phone.heardAt)),
          });
        case "unanswered":
          return new Refused({ reason: PHONE_NOTES.unanswered });
        default: {
          const said = PHONE_NOTES.failed[failed.reason];
          return new Refused({
            reason: failed.detail === undefined ? said : `${said} ${failed.detail}`,
          });
        }
      }
    };

    /** A phone call claimed for its turn: the phone it reaches, and where its step is. */
    interface PhoneCall {
      readonly phone: BotPhone;
      readonly place: CallPlace;
    }

    /** What `phone` answered to `action`, as the bot reads it: framed as data (`renderPhoneAnswer`). */
    const framedFrom = (phone: BotPhone, action: PhoneAction, value: Schema.Json) =>
      renderPhoneAnswer({ phone: phone.name, action, json: encodeLine(value) }).pipe(
        Effect.provideService(SecureRandom.SecureRandom, random),
      );

    /**
     * Asks the phone to do `request`, checked as the link carries it, and
     * answers its result as `R` reads it, and as the bot reads it, framed.
     * Its step then says what it did there, as `seen` reads the result, so
     * the person sees it; or, when the phone did nothing, only which phone it
     * asked.
     */
    const askPhone = Effect.fnUntraced(function* <R extends Schema.Codec<unknown, unknown>>(
      { phone, place }: PhoneCall,
      request: typeof PhoneRequest.Encoded,
      result: R,
      seen: (read: R["Type"]) => PhoneSeen,
    ) {
      const step = { action: request.action, phone: phone.name } satisfies StepPhone;
      const answered = Effect.gen(function* () {
        const checked = yield* Schema.decodeEffect(PhoneRequest)(request, DECODE_OPTIONS).pipe(
          Effect.mapError((error) => new Refused({ reason: error.message })),
        );
        const value = yield* phoneLinks
          .call(phone.deviceId, checked)
          .pipe(Effect.mapError((failed) => phoneRefusal(phone, failed)));
        return yield* Schema.decodeEffect(result)(value).pipe(
          Effect.mapError(
            () =>
              new Refused({
                reason:
                  "The phone answered in a way this J3 Bots does not read: the app on it may need an update.",
              }),
          ),
        );
      });
      const read = yield* answered.pipe(Effect.tapError(() => phoneSteps.told(place, step)));
      yield* phoneSteps.told(place, { ...step, ...seen(read) });
      // Framed only when the bot reads it whole: a photo's goes beside it as an image.
      const answer = encodeJson(result)(read).pipe(
        Effect.orDie,
        Effect.flatMap((value) => framedFrom(phone, request.action, value)),
        Effect.map((text): Answered => ({ _tag: "text", text, isError: false })),
      );
      return { read, answer };
    });

    /**
     * A phone tool's answer: the phone it reaches, then what it does there.
     * Every call is claimed for its turn first, so it acts once, only for a
     * running turn, and its step can say what it did; a change, only as its
     * permission mode let it run.
     */
    const phoneHandler = <N extends PhoneToolName>(
      tool: N,
      run: (
        input: (typeof phoneTools)[N]["input"]["Type"],
        at: PhoneCall,
        call: Call,
      ) => Effect.Effect<Answered, Refused | TurnToolRetry>,
    ) =>
      framedHandler(phoneTools[tool].input, (input, call) =>
        Effect.gen(function* () {
          const phone = yield* phoneFor(input.phone);
          const place = yield* claim(tool, call);
          return yield* run(input, { phone, place }, call);
        }),
      );

    /** An event as `phone_calendar_change` gives it, as the phone takes it. */
    const draftOf = (
      event: NonNullable<(typeof phoneTools)["phone_calendar_change"]["input"]["Type"]["event"]>,
    ) => ({
      ...(event.calendar === undefined ? {} : { calendar: event.calendar }),
      title: event.title,
      allDay: event.all_day ?? false,
      start: event.start,
      end: event.end,
      ...(event.location === undefined ? {} : { location: event.location }),
      ...(event.notes === undefined ? {} : { notes: event.notes }),
    });

    /** Each field of a contact `phone_contacts_change` names, as the phone takes it. */
    const contactFieldsOf = (
      input: (typeof phoneTools)["phone_contacts_change"]["input"]["Type"],
    ) => ({
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.phones === undefined ? {} : { phones: input.phones }),
      ...(input.emails === undefined ? {} : { emails: input.emails }),
      ...(input.organization === undefined ? {} : { organization: input.organization }),
      ...(input.note === undefined ? {} : { note: input.note }),
    });

    const phoneHandlers: {
      readonly [N in PhoneToolName]: (
        call: Call,
      ) => Effect.Effect<Answered, Refused | TurnToolRetry>;
    } = {
      phone_calendar_events: phoneHandler("phone_calendar_events", (input, at) =>
        Effect.gen(function* () {
          const from = input.from ?? DateTime.formatIso(yield* DateTime.now);
          // A `from` that is no moment is refused as the request is checked.
          const to =
            input.to ??
            Option.match(DateTime.make(from), {
              onNone: () => from,
              onSome: (start) =>
                DateTime.formatIso(DateTime.add(start, { days: PHONE_EVENTS_DAYS })),
            });
          const { answer } = yield* askPhone(
            at,
            {
              action: "calendar.events",
              from,
              to,
              ...(input.search === undefined ? {} : { search: input.search }),
              limit: input.limit ?? PHONE_EVENTS_DEFAULT,
            },
            PHONE_RESULTS["calendar.events"],
            ({ events }) =>
              found(
                events.map(({ title }) => title),
                input.search,
              ),
          );
          return yield* answer;
        }),
      ),
      phone_calendar_change: phoneHandler("phone_calendar_change", (input, at) =>
        Effect.gen(function* () {
          // The tool's own check makes sure each action has what it needs.
          const { action, id, event } = input;
          const scope = input.scope === undefined ? {} : { scope: input.scope };
          if (action === "delete" && id !== undefined) {
            const { answer } = yield* askPhone(
              at,
              { action: "calendar.delete", id, ...scope },
              PHONE_RESULTS["calendar.delete"],
              ({ event }) => about(event.title),
            );
            return yield* answer;
          }
          if (action === "update" && id !== undefined && event !== undefined) {
            const { answer } = yield* askPhone(
              at,
              { action: "calendar.update", id, ...scope, event: draftOf(event) },
              PHONE_RESULTS["calendar.update"],
              (read) => about(read.event.title),
            );
            return yield* answer;
          }
          if (action === "create" && event !== undefined) {
            const { answer } = yield* askPhone(
              at,
              { action: "calendar.create", event: draftOf(event) },
              PHONE_RESULTS["calendar.create"],
              (read) => about(read.event.title),
            );
            return yield* answer;
          }
          return yield* new Refused({ reason: "That action needs `id` or `event`." });
        }),
      ),
      phone_contacts_find: phoneHandler("phone_contacts_find", (input, at) =>
        Effect.flatMap(
          askPhone(
            at,
            {
              action: "contacts.search",
              query: input.query,
              limit: input.limit ?? PHONE_CONTACTS_DEFAULT,
            },
            PHONE_RESULTS["contacts.search"],
            ({ contacts }) =>
              found(
                contacts.map(({ name }) => name),
                input.query,
              ),
          ),
          ({ answer }) => answer,
        ),
      ),
      phone_contacts_change: phoneHandler("phone_contacts_change", (input, at) =>
        Effect.gen(function* () {
          // The tool's own check makes sure each action has what it needs.
          const { action, id, name } = input;
          if (action === "update" && id !== undefined) {
            const { answer } = yield* askPhone(
              at,
              { action: "contacts.update", id, changes: contactFieldsOf(input) },
              PHONE_RESULTS["contacts.update"],
              (read) => about(read.contact.name),
            );
            return yield* answer;
          }
          if (action === "create" && name !== undefined) {
            const { answer } = yield* askPhone(
              at,
              { action: "contacts.create", contact: { ...contactFieldsOf(input), name } },
              PHONE_RESULTS["contacts.create"],
              (read) => about(read.contact.name),
            );
            return yield* answer;
          }
          return yield* new Refused({ reason: "Creating needs `name`; updating needs `id`." });
        }),
      ),
      phone_photos_find: phoneHandler("phone_photos_find", (input, at) =>
        Effect.flatMap(
          askPhone(
            at,
            {
              action: "photos.search",
              ...(input.from === undefined ? {} : { from: input.from }),
              ...(input.to === undefined ? {} : { to: input.to }),
              ...(input.album === undefined ? {} : { album: input.album }),
              limit: input.limit ?? PHONE_PHOTOS_DEFAULT,
            },
            PHONE_RESULTS["photos.search"],
            ({ photos }) => ({ count: photos.length, ...about(input.album) }),
          ),
          ({ answer }) => answer,
        ),
      ),
      // The photo goes to the bot as an image beside what the gallery says of it.
      phone_photo: phoneHandler("phone_photo", (input, at) =>
        Effect.gen(function* () {
          const { read } = yield* askPhone(
            at,
            { action: "photos.get", id: input.id },
            PHONE_RESULTS["photos.get"],
            ({ photo }) => about(photo.name),
          );
          const photo = yield* encodeJson(PHONE_RESULTS["photos.get"].fields.photo)(
            read.photo,
          ).pipe(Effect.orDie);
          return {
            _tag: "image",
            text: yield* framedFrom(at.phone, "photos.get", { photo }),
            image: { mimeType: "image/jpeg", data: read.jpeg },
          } as const;
        }),
      ),
      // Its step says none of where the phone is.
      // An image from the bot's workspace, checked by its bytes, to the album J3 Bots.
      phone_photo_save: phoneHandler("phone_photo_save", (input, at, call) =>
        Effect.gen(function* () {
          const self = yield* store.find(call.caller.botId);
          const root = Option.flatMap(self, ({ workspaceRoot }) => workspaceRoot);
          const refuse = (problem: string) =>
            new Refused({ reason: `The file ${input.file} ${problem}` });
          if (Option.isNone(root)) return yield* refuse(PHOTO_FILE_PROBLEMS.missing);
          const read = yield* readWorkspaceFile(root.value, input.file, PHONE_SAVE_LIMIT_BYTES);
          if (read._tag !== "read") return yield* refuse(PHOTO_FILE_PROBLEMS[read._tag]);
          const type = imageTypeOf(read.bytes);
          if (type === undefined || !isPhoneImageType(type)) {
            return yield* refuse("is not a JPEG, PNG or WebP image.");
          }
          if (!isWhole(read.bytes, type)) {
            return yield* refuse("is cut short: the image does not hold its whole file.");
          }
          const { answer } = yield* askPhone(
            at,
            {
              action: "photos.save",
              name: photoName(input.name ?? read.name, type),
              mimeType: type,
              data: Base64.encode(read.bytes),
            },
            PHONE_RESULTS["photos.save"],
            ({ photo }) => about(photo.name),
          );
          return yield* answer;
        }),
      ),
      phone_location: phoneHandler("phone_location", (_input, at) =>
        Effect.flatMap(
          askPhone(
            at,
            { action: "location.current" },
            PHONE_RESULTS["location.current"],
            () => ({}),
          ),
          ({ answer }) => answer,
        ),
      ),
      // The phone says nothing back but that it copied it.
      phone_clipboard_set: phoneHandler("phone_clipboard_set", (input, at) =>
        Effect.as(
          askPhone(
            at,
            { action: "clipboard.set", text: input.text },
            PHONE_RESULTS["clipboard.set"],
            () => about(input.text),
          ),
          { _tag: "result", value: { status: "copied" } } as const,
        ),
      ),
    };

    const isPhoneToolName = (name: string): name is PhoneToolName =>
      Object.hasOwn(phoneHandlers, name);

    /**
     * The computer a bot's call reaches: the one it named, by its id or a
     * name no other has, or the only one whose link is on. Refused when none
     * is, or the bot must say which, by id.
     */
    const computerFor = Effect.fn("BotTools.computerFor")(function* (named: string | undefined) {
      const computers = yield* computerAccess.computers;
      const [only] = computers;
      if (only === undefined) return yield* new Refused({ reason: COMPUTER_NOTES.notAllowed });
      if (named === undefined && computers.length === 1) return only;
      const wanted = named?.toLocaleLowerCase();
      const byId = computers.find(({ deviceId }) => deviceId === named);
      const byName = computers.filter(({ name }) => name.toLocaleLowerCase() === wanted);
      const [found, other] = byId === undefined ? byName : [byId];
      if (found === undefined || other !== undefined) {
        const which = computers.map(({ deviceId, name }) => ({ id: deviceId, name }));
        return yield* new Refused({ reason: COMPUTER_NOTES.which(which) });
      }
      return found;
    });

    /** Why a computer did nothing, or may not have, as the bot reads it. */
    const computerRefusal = (computer: BotComputer, failed: ComputerCallFailed): Refused => {
      switch (failed.reason) {
        case "out-of-reach":
          return new Refused({
            reason: COMPUTER_NOTES.outOfReach(computer.name, DateTime.formatIso(computer.heardAt)),
          });
        // Stopped as its turn ended: no turn reads it, and it may have been part done.
        case "unanswered":
        case "stopped":
          return new Refused({ reason: COMPUTER_NOTES.unanswered });
        default: {
          const said = COMPUTER_NOTES.failed[failed.reason];
          return new Refused({
            reason: failed.detail === undefined ? said : `${said} ${failed.detail}`,
          });
        }
      }
    };

    /** A computer call claimed for its turn: the computer it reaches, and where its step is. */
    interface ComputerCall {
      readonly computer: BotComputer;
      readonly place: ClaimedPlace;
    }

    /**
     * Asks the computer to do `request`, checked as the link carries it, and
     * answers what it did, framed as data for the bot. Its step says what it
     * is about from the start, the last line a command wrote while it runs,
     * and once the computer answered, what `seen` reads of the result.
     */
    const askComputer = Effect.fnUntraced(function* <R extends Schema.Codec<unknown, unknown>>(
      { computer, place }: ComputerCall,
      request: typeof ComputerRequest.Encoded,
      result: R,
      about: string,
      seen: (read: R["Type"]) => ComputerSeen,
    ) {
      const step = {
        action: request.action,
        computer: computer.name,
        ...computerAbout(about),
      } satisfies StepComputer;
      const checked = yield* Schema.decodeEffect(ComputerRequest)(request, DECODE_OPTIONS).pipe(
        Effect.mapError((error) => new Refused({ reason: error.message })),
      );
      yield* computerSteps.told(place, step);
      const read = yield* computerLinks
        .call(computer.deviceId, checked, {
          output: (text) => computerSteps.progress(place, text),
          wanted: place.stillRunning,
        })
        .pipe(
          Effect.mapError((failed) => computerRefusal(computer, failed)),
          Effect.flatMap((value) =>
            Schema.decodeEffect(result)(value).pipe(
              Effect.mapError(() => new Refused({ reason: COMPUTER_NOTES.unreadable })),
            ),
          ),
        );
      yield* computerSteps.told(place, { ...step, ...seen(read) });
      const value = yield* encodeJson(result)(read).pipe(Effect.orDie);
      const text = yield* renderComputerAnswer({
        computer: computer.name,
        action: request.action,
        json: encodeLine(value),
      }).pipe(Effect.provideService(SecureRandom.SecureRandom, random));
      return { _tag: "text", text, isError: false } satisfies Answered;
    });

    /** The `computer_*` tools that reach a computer: every one but `computer_status`. */
    type ComputerCallTool = Exclude<ComputerToolName, "computer_status">;

    /**
     * A computer tool's answer: the computer it reaches, then what it does
     * there. Every call is claimed for its turn first, so it acts once, only
     * for a running turn, and its step can say what it did; a command or a
     * write, only as the bot's permission mode let it run.
     */
    const computerHandler = <N extends ComputerCallTool>(
      tool: N,
      run: (
        input: (typeof computerTools)[N]["input"]["Type"],
        at: ComputerCall,
      ) => Effect.Effect<Answered, Refused>,
    ) =>
      framedHandler(computerTools[tool].input, (input, call) =>
        Effect.gen(function* () {
          const computer = yield* computerFor(input.computer);
          const place = yield* claim(tool, call);
          return yield* run(input, { computer, place });
        }),
      );

    const computerHandlers: {
      readonly [N in ComputerToolName]: (
        call: Call,
      ) => Effect.Effect<Answered, Refused | TurnToolRetry>;
    } = {
      computer_status: handler(computerTools.computer_status.input, () =>
        Effect.gen(function* () {
          const computers = yield* computerAccess.computers;
          const listed: Array<Schema.Json> = [];
          for (const { deviceId, name, setup, heardAt } of computers) {
            const open = yield* computerLinks.openSince(deviceId);
            listed.push({
              id: deviceId,
              name,
              connected: open !== null,
              since: DateTime.formatIso(open ?? heardAt),
              system: setup.system,
              shell: setup.shell,
              home: setup.home,
            });
          }
          return { computers: listed } satisfies Schema.Json;
        }),
      ),
      computer_run: computerHandler("computer_run", (input, at) =>
        askComputer(
          at,
          {
            action: "run",
            command: input.command,
            ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
            seconds: input.timeout ?? COMPUTER_RUN_SECONDS.default,
          },
          COMPUTER_RESULTS.run,
          input.command,
          ({ exitCode, output }) => ({ exitCode, output: outputEnd(output) }),
        ),
      ),
      computer_read: computerHandler("computer_read", (input, at) =>
        askComputer(
          at,
          { action: "read", path: input.path },
          COMPUTER_RESULTS.read,
          input.path,
          () => ({}),
        ),
      ),
      computer_write: computerHandler("computer_write", (input, at) =>
        askComputer(
          at,
          { action: "write", path: input.path, content: input.content },
          COMPUTER_RESULTS.write,
          input.path,
          () => ({}),
        ),
      ),
      computer_list: computerHandler("computer_list", (input, at) =>
        askComputer(
          at,
          { action: "list", path: input.path },
          COMPUTER_RESULTS.list,
          input.path,
          ({ entries }) => ({ count: entries.length }),
        ),
      ),
    };

    const isComputerToolName = (name: string): name is ComputerToolName =>
      Object.hasOwn(computerHandlers, name);

    /** The answers of browser calls that change a page, by session and request. */
    interface BrowserAnswer {
      readonly answer: Deferred.Deferred<Answered, Refused | TurnToolRetry>;
      settledAt: number | null;
    }
    const browserAnswers = new Map<string, BrowserAnswer>();

    /**
     * Runs `run` once for the request: a forward of it waits for, and gets,
     * the same answer. A run that found no turn to claim it for did nothing,
     * so it is not kept: a forward after it runs again.
     */
    const oncePerRequest = Effect.fnUntraced(function* (
      tool: BrowserToolName,
      call: Call,
      run: Effect.Effect<Answered, Refused | TurnToolRetry>,
    ) {
      const at = yield* Clock.currentTimeMillis;
      for (const [key, entry] of browserAnswers)
        if (
          entry.settledAt !== null &&
          at - entry.settledAt > Duration.toMillis(BROWSER_ANSWER_KEPT)
        )
          browserAnswers.delete(key);
      const key = [call.sessionId, call.requestId, tool].join("\u0000");
      const known = browserAnswers.get(key);
      if (known !== undefined) return yield* Deferred.await(known.answer);
      const entry: BrowserAnswer = { answer: Deferred.makeUnsafe(), settledAt: null };
      browserAnswers.set(key, entry);
      return yield* run.pipe(
        Effect.onExit((exit) =>
          Effect.gen(function* () {
            entry.settledAt = yield* Clock.currentTimeMillis;
            if (Exit.isFailure(exit) && Option.exists(Cause.findErrorOption(exit.cause), isRetry))
              browserAnswers.delete(key);
            // A run cut short may or may not have changed the page.
            const settled = Exit.hasInterrupts(exit)
              ? Exit.fail(new Refused({ reason: new CallCutOff().message }))
              : exit;
            Deferred.doneUnsafe(entry.answer, settled);
          }),
        ),
      );
    });

    /**
     * A connector tool's call. Its arguments are checked before anything is
     * claimed, and the call is claimed for its turn before it is made, so it
     * is made once and only for a running turn; `Connectors` decides whether
     * the bot is offered the tool. Interrupting the call (the bridge's
     * harness gave up on it) abandons it at the connector.
     */
    const connectorCall = Effect.fn("BotTools.connectorCall")(function* (tool: string, call: Call) {
      const input = call.arguments;
      if (!isJsonObject(input)) {
        return yield* new Refused({ reason: "The arguments must be an object." });
      }
      const tooLarge = inputCapRefusal(input);
      if (tooLarge !== undefined) return yield* new Refused({ reason: tooLarge });
      const place = yield* claim(tool, call);
      const answer = yield* connectors
        .call({
          botId: call.caller.botId,
          name: tool,
          arguments: input,
          hooks: hooksFor(call.caller.botId, place),
        })
        .pipe(Effect.catchTag("ToolNotOffered", (error) => new Refused({ reason: error.message })));
      if (Option.isNone(answer.app)) return answer;
      const shown = yield* apps.record({
        place,
        botId: call.caller.botId,
        input,
        app: answer.app.value,
      });
      // The bot reads that its user sees the app, only once it is shown.
      return shown ? { ...answer, text: `${answer.text}\n${APP_SHOWN_LINE}` } : answer;
    });

    const answer = (
      tool: string,
      call: Call,
    ): Effect.Effect<ToolCallResponse, Refused | TurnToolRetry> => {
      if (isToolName(tool)) return handlers[tool](call);
      if (isBrowserToolName(tool)) {
        const run = browserHandlers[tool](call);
        return BROWSER_CHANGES.has(tool) ? oncePerRequest(tool, call, run) : run;
      }
      if (isPhoneToolName(tool)) return phoneHandlers[tool](call);
      if (isComputerToolName(tool)) return computerHandlers[tool](call);
      if (isConnectorTool(tool)) {
        return connectorCall(tool, call).pipe(
          Effect.map(({ text, isError }) => ({ _tag: "text", text, isError })),
        );
      }
      return Effect.fail(new Refused({ reason: `There is no tool named ${tool}.` }));
    };

    const call = Effect.fn("BotTools.call")(function* (request: ToolCallRequest) {
      const caller = yield* sessions.ofEngineSession(request.sessionId);
      if (Option.isNone(caller)) {
        return { _tag: "refused", message: "This is not a J3 Bots session." } as const;
      }
      return yield* answer(request.tool, {
        requestId: request.requestId,
        caller: caller.value,
        sessionId: request.sessionId,
        arguments: request.arguments,
      }).pipe(
        Effect.catchTag("Refused", (refused) =>
          Effect.succeed<ToolCallResponse>({ _tag: "refused", message: refused.reason }),
        ),
      );
    });

    return BotTools.of({ call });
  }),
).pipe(Layer.provide(SecureRandom.layerWebCrypto));
