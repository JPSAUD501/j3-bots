// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type DeviceId,
  type EngineStatus,
  type EntryTarget,
  MemoryPath,
  type MemoryScope,
  type ProviderId,
  SCREEN_CLOSE_CODES,
  SCREEN_LINK_PROTOCOL_VERSION,
  SCREEN_SILENCE_SECONDS,
  ScreenClientFrame,
  type ScreenHearing,
  type ScreenServerFrame,
} from "@j3-bots/contracts";
import { renderScreenInstructions } from "@j3-bots/prompts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { BotStore } from "../bots/BotStore.ts";
import { PINNED_FILE } from "../bots/Workspaces.ts";
import { EngineState } from "../engine/EngineState.ts";
import { Entries, SNAPSHOT_SIZE } from "../entries/Entries.ts";
import { MemoryFiles } from "../memory/MemoryFiles.ts";
import { SettingsStore } from "../settings/SettingsStore.ts";
import { conversationDigest } from "../turns/digest.ts";
import { Voice } from "../voice/Voice.ts";
import { accountsFor, answers, type ScreenAccount } from "./accounts.ts";
import { makeHearing, type ScreenHears } from "./hearing.ts";
import { LiveScreens } from "./LiveScreens.ts";
import { makeRun, type ScreenRun } from "./run.ts";
import { ScreenModels } from "./ScreenModels.ts";
import { ScreenRunStore } from "./ScreenRecords.ts";

/** How long a link may stay open before its `hello`. */
const HELLO_WAIT = Duration.seconds(30);

/** How long a run waits for the engine to look at its accounts. */
const CHECK_WAIT = Duration.seconds(20);

const SAID_GOODBYE = 1000;

const decodeClientFrame = Schema.decodeUnknownOption(Schema.fromJsonString(ScreenClientFrame));

/** The link went away while something was being sent on it. */
export class LinkClosed extends Schema.TaggedError<LinkClosed>()("LinkClosed", {}) {}

/** The app's end of one open screen link. */
export interface ScreenConnection {
  readonly send: (frame: ScreenServerFrame) => Effect.Effect<void, LinkClosed>;
  /** Closes the link with one of `SCREEN_CLOSE_CODES`, or 1000 when the app said goodbye. */
  readonly close: (code: number) => Effect.Effect<void>;
  /** The text of each frame the app says, in order, until it hangs up. */
  readonly incoming: Stream.Stream<string>;
}

/** Why a link ends from this side, with the code it closes with. */
class Ended extends Schema.TaggedError<Ended>()("Ended", { code: Schema.Int }) {}

type Hello = Extract<ScreenClientFrame, { readonly type: "hello" }>;

/**
 * Bots on people's own screens (decision 0192): each desktop app that has one
 * there keeps a link open, on which it sends what the person asks with
 * pictures of the screen, and gets the bot's commands. The model runs beside
 * the engine, on an AI account the person is signed in to, with no tool and
 * no file. One run's link per device; a newer one replaces it. A run lives as
 * long as its link: nothing goes on by itself once it dropped.
 */
export class ScreenRuns extends Context.Service<
  ScreenRuns,
  {
    /**
     * Serves one screen link of the device until it ends: the app hangs up
     * or says goodbye, another link of the device takes over, nothing comes
     * for `SCREEN_SILENCE_SECONDS`, or no `hello` of this version comes first.
     */
    readonly serve: (deviceId: DeviceId, connection: ScreenConnection) => Effect.Effect<void>;
  }
>()("@j3-bots/server/screen/ScreenRuns") {}

export const layer = Layer.effect(
  ScreenRuns,
  Effect.gen(function* () {
    const bots = yield* BotStore;
    const settings = yield* SettingsStore;
    const engineState = yield* EngineState;
    const entries = yield* Entries;
    const memory = yield* MemoryFiles;
    const models = yield* ScreenModels;
    const voice = yield* Voice;
    const screens = yield* LiveScreens;
    const store = yield* ScreenRunStore;
    /** The link of each device's run. */
    const links = new Map<DeviceId, ScreenConnection>();
    const scope = yield* Effect.scope;

    /** A pinned note; nothing when it leads out of its memory folder, as `Workspaces` has it. */
    const pinned = (scope: MemoryScope, path: MemoryPath) =>
      memory.read(scope, path).pipe(
        Effect.option,
        Effect.map((read) => Option.getOrElse(Option.flatten(read), () => ({ text: "" })).text),
      );

    /**
     * The engine's status once it has looked at its accounts, or as it stands
     * after `CHECK_WAIT`: right after a start none is known to be signed in.
     */
    const checked = engineState.changes.pipe(
      Stream.filter(
        ({ state, providers }) =>
          state._tag !== "starting" &&
          !providers.some(({ status }) => status._tag === "unavailable" && status.checking),
      ),
      Stream.runHead,
      Effect.timeoutOption(CHECK_WAIT),
      Effect.flatMap((settled) =>
        Option.match(Option.flatten(settled), {
          onNone: () => engineState.current,
          onSome: Effect.succeed,
        }),
      ),
    );

    /** The accounts of `status` that could answer now, each with its model for the screen. */
    const accountsOf = Effect.fnUntraced(function* (status: Effect.Effect<EngineStatus>) {
      const { providers } = yield* status;
      const accounts = yield* Effect.forEach(
        providers.filter(answers),
        (provider) =>
          Effect.map(
            models.of(provider),
            Option.map((model) => ({ provider, model })),
          ),
        { concurrency: "unbounded" },
      );
      return accounts.flatMap((each) => Option.toArray(each));
    });

    /** The accounts of `status` a bot whose own is `own` can run on now, best first. */
    const usableBy = Effect.fnUntraced(function* (
      own: ProviderId,
      status: Effect.Effect<EngineStatus>,
    ) {
      const { screenProvider } = yield* settings.get;
      return accountsFor(yield* accountsOf(status), { chosen: screenProvider ?? null, own });
    });

    /**
     * Readies what a run on `accounts` would wait for, ahead of one: the
     * person is told whose AI sees their screen a moment before they agree to
     * it, and the app asks when one is likely to come. It outlives the link
     * that asked, which is closed once it is answered.
     */
    const readyAhead = (accounts: ReadonlyArray<ScreenAccount | null>) =>
      Effect.forEach(
        new Map(
          accounts.flatMap((each) => (each === null ? [] : [[each.provider.id, each.model]])),
        ).values(),
        (model) => model.ready,
        { concurrency: "unbounded", discard: true },
      ).pipe(Effect.forkIn(scope));

    /** The run a `hello` opens, or why there is none. */
    const open = Effect.fn("ScreenRuns.open")(function* (
      hello: Hello,
      connection: ScreenConnection,
    ) {
      const { botId, system, agreed, acts, draws } = hello;
      const send = (frame: ScreenServerFrame) => Effect.ignore(connection.send(frame));
      const found = yield* bots.find(botId);
      if (Option.isNone(found)) return yield* send({ type: "refused", reason: "bot" });
      const { bot } = found.value;
      const usable = yield* usableBy(bot.model.providerId, checked);
      const { operatorName, screenProvider } = yield* settings.get;
      const [first] = usable;
      if (first === undefined) {
        const reason = (screenProvider ?? null) === null ? "no-account" : "chosen-account";
        return yield* send({ type: "refused", reason });
      }
      /** The account the bot runs on, which hears its person too when it can. */
      let hands = first.provider.id;
      let account = first.provider.name;
      const hearing = yield* makeHearing({
        accounts: Effect.suspend(() =>
          Effect.map(accountsOf(engineState.current), (accounts) =>
            accountsFor(accounts, { chosen: null, own: hands }),
          ),
        ),
        voice,
        send,
      });
      /** What the app was last told could hear the person. */
      let told: ScreenHearing | null = null;
      const ready = Effect.fnUntraced(function* ({ provider }: ScreenAccount) {
        hands = provider.id;
        account = provider.name;
        told = yield* hearing.hears;
        yield* send({ type: "ready", account, hears: told });
      });
      if (!agreed) {
        yield* ready(first);
        yield* readyAhead([first, yield* hearing.live]);
        return;
      }
      yield* hearing.prepare;
      const conversation: EntryTarget = { _tag: "conversation", botId };
      const about = {
        operator: operatorName,
        profile: { name: bot.profile.name, job: bot.profile.job },
        pinned: {
          shared: yield* pinned({ _tag: "shared" }, PINNED_FILE.shared),
          bot: yield* pinned({ _tag: "bot", botId }, PINNED_FILE.bot),
        },
        conversation: conversationDigest(yield* entries.latest(conversation, SNAPSHOT_SIZE))
          .messages,
        system,
        acts,
        draws,
      };
      const run = yield* makeRun({
        accounts: usable,
        accountsNow: usableBy(bot.model.providerId, engineState.current),
        moved: ready,
        instructions: renderScreenInstructions(about),
        briefOf: Effect.fnUntraced(function* (offer) {
          const found = Option.getOrNull(yield* entries.find(offer))?.entry;
          return found?._tag === "message" &&
            found.author._tag === "bot" &&
            found.author.botId === botId
            ? (found.offer?.brief ?? null)
            : null;
        }),
        system,
        color: bot.profile.avatar.color,
        records: yield* store.session(botId),
        send,
      });
      yield* screens.add({
        botId,
        working: run.working,
        provider: run.provider,
        halt: run.stop.pipe(Effect.andThen(send({ type: "halt" }))),
        gone: run.stop.pipe(
          Effect.andThen(send({ type: "refused", reason: "bot" })),
          Effect.andThen(connection.close(SAID_GOODBYE)),
        ),
      });
      // Deleted while this opened, it was not among the screens to take it off.
      if (Option.isNone(yield* bots.find(botId))) {
        return yield* send({ type: "refused", reason: "bot" });
      }
      yield* ready(first);
      // Signed in to an account, or having set up dictation, the person may speak from then on.
      yield* Stream.merge(engineState.changes, voice.transcribesFilesChanges).pipe(
        Stream.runForEach(() =>
          Effect.gen(function* () {
            const hears = yield* hearing.hears;
            if (Equal.equals(hears, told)) return;
            told = hears;
            yield* send({ type: "ready", account, hears });
          }),
        ),
        Effect.forkScoped,
      );
      return { run, hearing };
    });

    const serve = Effect.fn("ScreenRuns.serve")(function* (
      deviceId: DeviceId,
      connection: ScreenConnection,
    ) {
      let greeted = false;
      let at: { readonly run: ScreenRun; readonly hearing: ScreenHears } | null = null;

      const handle = Effect.fnUntraced(function* (frame: ScreenClientFrame) {
        if (frame.type === "bye") return yield* new Ended({ code: SAID_GOODBYE });
        if (!greeted) {
          if (frame.type !== "hello") {
            return yield* new Ended({ code: SCREEN_CLOSE_CODES.invalid });
          }
          if (frame.protocol !== SCREEN_LINK_PROTOCOL_VERSION) {
            return yield* new Ended({ code: SCREEN_CLOSE_CODES.version });
          }
          greeted = true;
          // One before the person agreed has no run, so it takes the place of none.
          if (frame.agreed) {
            const older = links.get(deviceId);
            links.set(deviceId, connection);
            if (older !== undefined) yield* older.close(SCREEN_CLOSE_CODES.replaced);
          }
          at = (yield* open(frame, connection)) ?? null;
          return;
        }
        if (frame.type === "ping") {
          return yield* connection.send({ type: "pong" }).pipe(Effect.ignore);
        }
        if (at === null) return;
        const { run, hearing } = at;
        switch (frame.type) {
          case "hello":
            return;
          case "request":
            return yield* run.request(frame);
          case "looked":
            return yield* run.looked(frame);
          case "glance":
            return yield* run.glance(frame);
          case "hears":
            return yield* run.hears;
          case "heard":
            return yield* run.heard(frame);
          case "answered":
            return yield* run.answered(frame.id, frame.yes);
          case "stop":
            return yield* run.stop;
          case "listen":
            return yield* hearing.listen(frame);
          case "unlisten":
            return yield* hearing.unlisten;
          case "phrase":
            return yield* hearing.phrase(frame);
        }
      });

      const frames = connection.incoming.pipe(
        Stream.timeoutOrElse({
          duration: Duration.seconds(SCREEN_SILENCE_SECONDS),
          orElse: () => Stream.fail(new Ended({ code: SCREEN_CLOSE_CODES.silent })),
        }),
        // A frame that does not decode is passed over.
        Stream.runForEach((text) =>
          Option.match(decodeClientFrame(text), { onNone: () => Effect.void, onSome: handle }),
        ),
      );
      const greetedInTime = Effect.sleep(HELLO_WAIT).pipe(
        Effect.andThen(
          Effect.suspend(() =>
            greeted ? Effect.never : Effect.fail(new Ended({ code: SCREEN_CLOSE_CODES.invalid })),
          ),
        ),
      );
      yield* Effect.raceFirst(frames, greetedInTime).pipe(
        Effect.catchTag("Ended", ({ code }) => connection.close(code)),
        Effect.ensuring(
          Effect.sync(() => {
            if (links.get(deviceId) === connection) links.delete(deviceId);
          }),
        ),
        Effect.scoped,
      );
    });

    return ScreenRuns.of({ serve });
  }),
);
