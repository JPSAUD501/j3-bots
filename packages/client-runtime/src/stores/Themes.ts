// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  Appearance,
  type CommandError,
  CommandId,
  DeviceId,
  type SavedTheme,
  type ThemeDefinition,
  ThemeId,
  type ThemeLibrary,
  type ThemePicked,
} from "@j3-bots/contracts";
import { DEFAULT_THEME_ID } from "@j3-bots/design-tokens";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import { Connection, type J3RpcClient, type NotPaired } from "../connection/Connection.ts";
import { Actions, changeResult, type IntentResult, intentResult } from "../intents/Actions.ts";
import { ClientStorage } from "../ports.ts";
import { Cell, type Readable, waitFor } from "../Store.ts";
import { makePending } from "./pending.ts";
import { Roster } from "./Roster.ts";
import { loading, mapReady, markStale, ready, type Synced } from "./synced.ts";

/**
 * The person's look (decision 0149), as the server keeps it, with this
 * device's picks on their way over it.
 */
export interface Look {
  /**
   * Whether the server keeps the person's look, as from 0.23.0: a pick goes
   * to it and every device follows. A device keeps its own picks otherwise.
   */
  readonly kept: boolean;
  /**
   * The person's theme; null while they have picked none, or where the look
   * is not kept: a device shows the theme it picked itself, or the library's
   * `defaultTheme`.
   */
  readonly theme: ThemeId | null;
  /** Light, dark or the system's; null likewise: a device keeps its own. */
  readonly appearance: Appearance | null;
}

/**
 * A pick on its way: shown before the server has it, until the server
 * refuses it, or a library at least as new as the revision that took it
 * arrives.
 */
interface Picking<A> {
  readonly value: A;
  /** The pick's command, sent again under the same id until the server answers it. */
  readonly commandId: CommandId;
  /** The library's revision that took it, once the server answered; null before. */
  readonly took: number | null;
  /** The pick as the device keeps it, to forget only while it is this pick; null when not kept. */
  readonly record: string | null;
}

interface Picks {
  readonly theme: Picking<ThemeId> | null;
  readonly appearance: Picking<Appearance> | null;
}

const NO_PICKS: Picks = { theme: null, appearance: null };

/** A pick as the device keeps it until the server has it, for the pairing that made it. */
interface StoredPick<A> {
  readonly pairing: DeviceId;
  readonly commandId: CommandId;
  readonly value: A;
}

const StoredTheme = Schema.fromJsonString(
  Schema.Struct({ pairing: DeviceId, commandId: CommandId, value: ThemeId }),
);
const StoredAppearance = Schema.fromJsonString(
  Schema.Struct({ pairing: DeviceId, commandId: CommandId, value: Appearance }),
);

/** One part of the look: what a library says of it, its pick, and how both travel. */
interface Part<A> {
  /** Its record in the device's `look` table. */
  readonly key: "theme" | "appearance";
  readonly get: (picks: Picks) => Picking<A> | null;
  readonly set: (picks: Picks, picking: Picking<A> | null) => Picks;
  readonly encode: (stored: StoredPick<A>) => string;
  readonly decode: (record: string) => Option.Option<StoredPick<A>>;
  readonly send: (
    client: J3RpcClient,
    value: A,
    commandId: CommandId,
  ) => Effect.Effect<ThemePicked, CommandError | RpcClientError>;
}

const THEME: Part<ThemeId> = {
  key: "theme",
  get: (picks) => picks.theme,
  set: (picks, theme) => ({ ...picks, theme }),
  encode: Schema.encodeSync(StoredTheme),
  decode: Schema.decodeUnknownOption(StoredTheme),
  send: (client, themeId, commandId) => client["theme.pick"]({ commandId, themeId }),
};

const APPEARANCE: Part<Appearance> = {
  key: "appearance",
  get: (picks) => picks.appearance,
  set: (picks, appearance) => ({ ...picks, appearance }),
  encode: Schema.encodeSync(StoredAppearance),
  decode: Schema.decodeUnknownOption(StoredAppearance),
  send: (client, appearance, commandId) => client["theme.setAppearance"]({ commandId, appearance }),
};

/**
 * The themes the server keeps and the person's look (decisions 0104 and
 * 0149), kept live on every socket of a server whose roster snapshot says it
 * has them, and the person's changes to them. A pick shows at once, on this
 * device, and is kept on it until the server has it: it waits for a socket,
 * through a restart too, and the last pick of each part is the one sent.
 * Every other device shows it once the server has it. A server that keeps no
 * look, or no themes, leaves a pick to the device.
 */
export class Themes extends Context.Service<
  Themes,
  {
    /** Whether the server keeps themes: only then are saved themes and the form offered. */
    readonly supported: Readable<boolean>;
    readonly state: Readable<Synced<ThemeLibrary>>;
    /** The look to show, with the picks on their way; null until the library arrives. */
    readonly look: Readable<Look | null>;
    /** A new theme without `themeId`, or a change to the saved theme `themeId`. */
    readonly save: (
      definition: ThemeDefinition,
      themeId?: ThemeId,
    ) => Effect.Effect<IntentResult<SavedTheme>>;
    /** Deletes the saved theme, which goes at once and comes back if the server refuses. */
    readonly remove: (themeId: ThemeId) => Effect.Effect<IntentResult>;
    /** Whether the server has yet to answer a deletion. */
    readonly saving: Readable<boolean>;
    /**
     * Shows `themeId` on every device of the person's, on a server that keeps
     * the look; done at once on any other. Ends once the server answers.
     */
    readonly pickTheme: (themeId: ThemeId) => Effect.Effect<IntentResult>;
    /** `pickTheme` for light, dark or the system's. */
    readonly pickAppearance: (appearance: Appearance) => Effect.Effect<IntentResult>;
  }
>()("@j3-bots/client-runtime/stores/Themes") {}

/** A library from a server that keeps the person's look. */
type KeptLibrary = ThemeLibrary & {
  readonly theme: ThemeId | null;
  readonly appearance: Appearance | null;
  readonly revision: number;
};

const keepsLook = (library: ThemeLibrary): library is KeptLibrary =>
  library.theme !== undefined && library.appearance !== undefined && library.revision !== undefined;

/** The look `library` gives, with `picks` over it. */
const lookOf = (library: ThemeLibrary, picks: Picks): Look =>
  keepsLook(library)
    ? {
        kept: true,
        theme: picks.theme?.value ?? library.theme,
        appearance: picks.appearance?.value ?? library.appearance,
      }
    : { kept: false, theme: null, appearance: null };

const STOCK_THEME = ThemeId.make(DEFAULT_THEME_ID);

/** `library` without the saved theme, as the server deletes it: what named it goes back to the stock theme. */
const withoutTheme =
  (themeId: ThemeId) =>
  (library: ThemeLibrary): ThemeLibrary =>
    library.themes.some(({ id }) => id === themeId)
      ? {
          ...library,
          themes: library.themes.filter(({ id }) => id !== themeId),
          ...(library.defaultTheme === themeId ? { defaultTheme: STOCK_THEME } : {}),
          ...(library.theme === themeId ? { theme: STOCK_THEME } : {}),
        }
      : library;

/** What became of a pick sent: taken at a revision, left to the device, or replaced by a later one. */
type Delivery =
  | { readonly _tag: "taken"; readonly revision: number }
  | { readonly _tag: "device" }
  | { readonly _tag: "replaced" };

const ON_DEVICE: Delivery = { _tag: "device" };
const REPLACED: Delivery = { _tag: "replaced" };

export const layer = Layer.effect(
  Themes,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const roster = yield* Roster;
    const storage = yield* ClientStorage;
    const library = yield* makePending<Synced<ThemeLibrary>, J3RpcClient, NotPaired>({
      initial: loading,
      connection,
      commandId: actions.commandId,
    });
    // The picks go by what the server said: a deletion on its way settles none of them.
    const { confirmed: state, drawn } = library;
    const picks = new Cell<Picks>(NO_PICKS);
    // One pick of a part goes to the server at a time, so the server takes them in order.
    const sending = { theme: Semaphore.makeUnsafe(1), appearance: Semaphore.makeUnsafe(1) };

    const look = new Cell<Look | null>(null);
    const showLook = () => {
      const current = drawn.get();
      const next = current._tag === "ready" ? lookOf(current.value, picks.get()) : null;
      const shown = look.get();
      if (
        next === null ||
        shown === null ||
        next.kept !== shown.kept ||
        next.theme !== shown.theme ||
        next.appearance !== shown.appearance
      ) {
        look.set(next);
      }
    };
    drawn.subscribe(showLook);
    picks.subscribe(showLook);

    /** Forgets the pick kept as `record` under `key`, unless a later pick took its place there. */
    const forget = (key: Part<unknown>["key"], record: string | null) =>
      record === null
        ? Effect.void
        : storage
            .commit([{ table: "look", key, value: null }], [{ table: "look", key, value: record }])
            .pipe(
              Effect.asVoid,
              Effect.catchTag("LocalStorageError", (error) =>
                Effect.logWarning("A pick the server has stays in local storage", error),
              ),
            );

    /** Puts `next` in the place of `picking`, while it is still `part`'s pick. Answers whether it was. */
    const replace = <A>(part: Part<A>, picking: Picking<A>, next: Picking<A> | null) => {
      if (part.get(picks.get())?.commandId !== picking.commandId) return false;
      picks.update((current) => part.set(current, next));
      return true;
    };

    /** Lets go of `part`'s pick once the server answered it and `library` is at least as new. */
    const settle = Effect.fnUntraced(function* <A>(part: Part<A>, library: ThemeLibrary) {
      const picking = part.get(picks.get());
      if (picking === null || picking.took === null) return;
      if (library.revision === undefined || library.revision < picking.took) return;
      replace(part, picking, null);
      yield* forget(part.key, picking.record);
    });

    /** Lets go of the picks the library as last told holds. */
    const settleAll = Effect.gen(function* () {
      const current = state.get();
      if (current._tag === "loading") return;
      yield* settle(THEME, current.value);
      yield* settle(APPEARANCE, current.value);
      // A pick let go of here must not stay on the device when the library is read again meanwhile.
    }).pipe(Effect.uninterruptible);

    /** The library on `client`'s socket, whole in each frame. */
    const libraries = (client: J3RpcClient) =>
      Stream.unwrap(
        // An older server has no themes: nothing is asked of it.
        Effect.map(roster.themesOn(client), (has) =>
          has ? client["themes.subscribe"]() : Stream.empty,
        ),
      ).pipe(
        // Once the library is taken: a pick it settles shows the same from it, or gives way to a later one.
        Stream.flatMap((next) =>
          Stream.concat(Stream.succeed(next), Stream.drain(Stream.fromEffect(settleAll))),
        ),
      );

    yield* connection
      .eachSession((client) =>
        library
          .follow(client, libraries(client), ready)
          .pipe(Effect.ensuring(Effect.sync(() => library.confirm(markStale)))),
      )
      .pipe(Effect.forkScoped);

    const save = Effect.fn("Themes.save")(function* (
      definition: ThemeDefinition,
      themeId?: ThemeId,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) =>
          client["theme.save"]({
            commandId,
            definition,
            ...(themeId === undefined ? {} : { themeId }),
          }),
        )
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const remove = Effect.fn("Themes.remove")((themeId: ThemeId) =>
      changeResult(
        library.run({
          about: [themeId],
          apply: (current) => mapReady(current, withoutTheme(themeId)),
          send: (client, commandId) =>
            client["theme.delete"]({ commandId, themeId }).pipe(
              // Gone already, as when another device deleted it: that is what was asked.
              Effect.catchTag("NotFound", () => Effect.void),
            ),
        }),
      ),
    );

    /**
     * Has the server keep `picking` as `part` of the look, on the first socket
     * whose server's library says it keeps the look, unless a later pick took
     * its place by then. A refusal shows the server's look again; a server
     * that keeps no look leaves the pick to the device.
     */
    const deliver = Effect.fn("Themes.deliver")(function* <A>(part: Part<A>, picking: Picking<A>) {
      const exit = yield* connection
        .call((client) =>
          Effect.gen(function* () {
            if (!(yield* roster.themesOn(client))) return ON_DEVICE;
            // This socket's library says whether its server keeps the look.
            const current = yield* waitFor(
              state,
              (synced) => synced._tag === "ready" && !synced.stale,
            );
            if (current._tag !== "ready" || !keepsLook(current.value)) return ON_DEVICE;
            if (part.get(picks.get())?.commandId !== picking.commandId) return REPLACED;
            const { revision } = yield* part.send(client, picking.value, picking.commandId);
            return { _tag: "taken", revision } satisfies Delivery;
          }),
        )
        .pipe(sending[part.key].withPermits(1), Effect.exit);
      if (Exit.isSuccess(exit) && exit.value._tag === "taken") {
        if (replace(part, picking, { ...picking, took: exit.value.revision })) {
          const current = state.get();
          if (current._tag === "ready") yield* settle(part, current.value);
        }
      } else if (!Exit.isSuccess(exit) || exit.value._tag === "device") {
        if (replace(part, picking, null)) yield* forget(part.key, picking.record);
      }
      return intentResult(Exit.asVoid(exit));
    });

    /** Shows `value` as `part` of the look at once, keeps it on the device, and delivers it. */
    const picked = Effect.fn("Themes.picked")(function* <A>(part: Part<A>, value: A) {
      const commandId = yield* actions.commandId;
      const pairing = connection.pairing.get();
      const record = pairing === null ? null : part.encode({ pairing, commandId, value });
      const picking: Picking<A> = { value, commandId, took: null, record };
      picks.update((current) => part.set(current, picking));
      if (record !== null) {
        yield* storage
          .write("look", part.key, record)
          .pipe(
            Effect.catchTag("LocalStorageError", (error) =>
              Effect.logWarning("A pick is not kept for the next launch", error),
            ),
          );
      }
      return yield* deliver(part, picking);
    });

    /**
     * Takes up the pick of `part` the device kept for `pairing`, as a launch
     * before this one left it, and delivers it. One this launch already made
     * a later pick over goes, and so does one of another pairing, which ended.
     */
    const resume = Effect.fnUntraced(function* <A>(
      part: Part<A>,
      records: ReadonlyMap<string, string>,
      pairing: DeviceId,
    ) {
      const record = records.get(part.key);
      if (record === undefined) return;
      const made = part.get(picks.get());
      if (made !== null) {
        if (made.record !== record) yield* forget(part.key, record);
        return;
      }
      const stored = part.decode(record);
      if (Option.isNone(stored) || stored.value.pairing !== pairing) {
        return yield* forget(part.key, record);
      }
      const { value, commandId } = stored.value;
      const picking: Picking<A> = { value, commandId, took: null, record };
      picks.update((current) => part.set(current, picking));
      yield* deliver(part, picking);
    });

    yield* Effect.gen(function* () {
      const pairing = yield* waitFor(connection.pairing, (held): held is DeviceId => held !== null);
      const records = yield* storage.readAll("look");
      yield* Effect.all([resume(THEME, records, pairing), resume(APPEARANCE, records, pairing)], {
        concurrency: "unbounded",
        discard: true,
      });
    }).pipe(
      Effect.catchTag("LocalStorageError", (error) =>
        Effect.logWarning("The picks kept on the device could not be read", error),
      ),
      Effect.forkScoped,
    );

    return Themes.of({
      supported: roster.themes,
      state: drawn,
      look,
      save,
      remove,
      saving: library.unsaved,
      pickTheme: Effect.fn("Themes.pickTheme")((themeId: ThemeId) => picked(THEME, themeId)),
      pickAppearance: Effect.fn("Themes.pickAppearance")((appearance: Appearance) =>
        picked(APPEARANCE, appearance),
      ),
    });
  }),
);
