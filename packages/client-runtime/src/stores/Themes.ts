// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  Appearance,
  CommandId,
  SavedTheme,
  ThemeDefinition,
  ThemeId,
  ThemeLibrary,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Connection } from "../connection/Connection.ts";
import { Actions, type IntentResult, intentResult } from "../intents/Actions.ts";
import { Cell, type Readable } from "../Store.ts";
import { Roster } from "./Roster.ts";
import { loading, markStale, ready, type Synced } from "./synced.ts";

/**
 * The person's look (decision 0149): the theme every device of theirs shows,
 * and light, dark or the system's, null from a server before 0.23.0, which
 * keeps none, so each device keeps its own.
 */
export interface Look {
  readonly theme: ThemeId;
  readonly appearance: Appearance | null;
}

/**
 * A pick on its way: shown before the server has it, until the call fails,
 * or the library shows what the server made of it.
 */
interface Picking<A> {
  readonly value: A;
  /** Tells this pick from a later one of the same part. */
  readonly pick: number;
  /** How many libraries had arrived when it was made. */
  readonly after: number;
  /** The server took it: the next library shows it, or what came after it. */
  readonly taken: boolean;
}

interface Picks {
  readonly theme: Picking<ThemeId> | null;
  readonly appearance: Picking<Appearance> | null;
}

const NO_PICKS: Picks = { theme: null, appearance: null };

/** One part of the look, as the picks hold it. */
interface Part<A> {
  readonly get: (picks: Picks) => Picking<A> | null;
  readonly set: (picks: Picks, picking: Picking<A> | null) => Picks;
}

const THEME: Part<ThemeId> = {
  get: (picks) => picks.theme,
  set: (picks, theme) => ({ ...picks, theme }),
};

const APPEARANCE: Part<Appearance> = {
  get: (picks) => picks.appearance,
  set: (picks, appearance) => ({ ...picks, appearance }),
};

/**
 * The themes the server keeps and the person's look (decisions 0104 and
 * 0149), kept live on every socket of a server whose roster snapshot says it
 * has them, and the person's changes to them. A pick shows at once, on this
 * device, while it goes to the server, and waits for a socket if there is
 * none; every other device shows it once the server has it.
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
    readonly remove: (themeId: ThemeId) => Effect.Effect<IntentResult>;
    /** Shows `themeId` on every device of the person's. */
    readonly pickTheme: (themeId: ThemeId) => Effect.Effect<IntentResult>;
    /** Shows `appearance` on every device, on a server whose look has one. */
    readonly pickAppearance: (appearance: Appearance) => Effect.Effect<IntentResult>;
  }
>()("@j3-bots/client-runtime/stores/Themes") {}

/** The look `library` gives, with `picks` over it. */
const lookOf = (library: ThemeLibrary, picks: Picks): Look => ({
  theme: picks.theme?.value ?? library.defaultTheme,
  appearance:
    library.appearance === undefined ? null : (picks.appearance?.value ?? library.appearance),
});

/** `picking` once a library arrived: gone if the server had taken it, kept if not yet. */
const settled = <A>(picking: Picking<A> | null): Picking<A> | null =>
  picking?.taken === true ? null : picking;

export const layer = Layer.effect(
  Themes,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const roster = yield* Roster;
    const state = new Cell<Synced<ThemeLibrary>>(loading);
    const picks = new Cell<Picks>(NO_PICKS);
    let libraries = 0;
    let lastPick = 0;

    const look = new Cell<Look | null>(null);
    const showLook = () => {
      const current = state.get();
      const next = current._tag === "ready" ? lookOf(current.value, picks.get()) : null;
      const shown = look.get();
      if (
        next === null ||
        shown === null ||
        next.theme !== shown.theme ||
        next.appearance !== shown.appearance
      ) {
        look.set(next);
      }
    };
    state.subscribe(showLook);
    picks.subscribe(showLook);

    const arrived = (library: ThemeLibrary) =>
      Effect.sync(() => {
        libraries += 1;
        // The library first: a pick it settles shows the same from it.
        state.set(ready(library));
        const { theme, appearance } = picks.get();
        picks.set({ theme: settled(theme), appearance: settled(appearance) });
      });

    yield* connection
      .eachSession((client) =>
        // An older server has no themes: nothing is asked of it.
        roster.themesOn(client).pipe(
          Effect.andThen((has) =>
            has ? client["themes.subscribe"]().pipe(Stream.runForEach(arrived)) : Effect.void,
          ),
          Effect.ensuring(Effect.sync(() => state.update(markStale))),
        ),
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

    const remove = Effect.fn("Themes.remove")(function* (themeId: ThemeId) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["theme.delete"]({ commandId, themeId }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    /**
     * Shows `value` as `part` of the look at once, and has the server keep
     * it with `send`. A failure shows the server's again; a later pick of the
     * same part takes this one's place.
     */
    const picked = Effect.fn("Themes.picked")(function* <A>(
      part: Part<A>,
      value: A,
      send: (commandId: CommandId) => Effect.Effect<IntentResult>,
    ) {
      lastPick += 1;
      const pick = lastPick;
      const after = libraries;
      picks.update((current) => part.set(current, { value, pick, after, taken: false }));
      const result = yield* send(yield* actions.commandId);
      picks.update((current) => {
        const picking = part.get(current);
        if (picking === null || picking.pick !== pick) return current;
        // The server tells every socket before it answers: a library that
        // arrived since the pick shows it, or what came after it.
        const done = result._tag === "failed" || libraries > picking.after;
        return part.set(current, done ? null : { ...picking, taken: true });
      });
      return result;
    });

    const pickTheme = Effect.fn("Themes.pickTheme")(function* (themeId: ThemeId) {
      return yield* picked(THEME, themeId, (commandId) =>
        connection
          .call((client) => client["theme.setDefault"]({ commandId, themeId }))
          .pipe(Effect.exit, Effect.map(intentResult)),
      );
    });

    const pickAppearance = Effect.fn("Themes.pickAppearance")(function* (appearance: Appearance) {
      return yield* picked(APPEARANCE, appearance, (commandId) =>
        connection
          .call((client) => client["theme.setAppearance"]({ commandId, appearance }))
          .pipe(Effect.exit, Effect.map(intentResult)),
      );
    });

    return Themes.of({
      supported: roster.themes,
      state,
      look,
      save,
      remove,
      pickTheme,
      pickAppearance,
    });
  }),
);
