// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserSignIns,
  type BrowserSite,
  type IdleCompaction,
  type ModelChoice,
  type NotificationSettingsChange,
  type ProviderId,
  cloudProviderOf,
  type Settings as SettingsValue,
  type SettingsChange as SettingsPatch,
  TimeZone,
  type VoiceSettings,
  type VoiceSettingsChange,
} from "@j3-bots/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Connection, type J3RpcClient, type NotPaired } from "../connection/Connection.ts";
import { DeviceTimeZone } from "../ports.ts";
import { Actions, changeResult, intentResult, type IntentResult } from "../intents/Actions.ts";
import { Cell, type Readable } from "../Store.ts";
import { having } from "./changed.ts";
import { makeKeyed } from "./keyed.ts";
import { makePending } from "./pending.ts";
import { loading, mapReady, markStale, ready, type Synced } from "./synced.ts";

/**
 * The sites the person is signed in to in J3 Bots' browser, as Settings
 * shows them; `unsupported` on a server older than the list, which shows
 * none.
 */
export type SignInsState = Synced<BrowserSignIns> | { readonly _tag: "unsupported" };

/** What the profile in Settings changes. Fields left out keep their value. */
export type ProfileChanges = Partial<Pick<SettingsValue, "operatorName" | "timeZone">>;

/**
 * A change of the settings, with the section of Settings that makes it. Each
 * section saves on its own, so one's save never speaks for another's.
 */
export type SettingsChange =
  | { readonly section: "profile"; readonly changes: ProfileChanges }
  | { readonly section: "notifications"; readonly changes: NotificationSettingsChange }
  | { readonly section: "harnesses"; readonly changes: HarnessSettingsChanges }
  /** Sent only to a server whose settings carry `voice`. */
  | { readonly section: "voice"; readonly changes: VoiceSettingsChange }
  | { readonly section: "usage-data"; readonly changes: UsageDataChanges }
  /** Sent only to a server whose settings carry `favoriteModels`. */
  | { readonly section: "favorites"; readonly changes: FavoriteChanges }
  /** Sent only to a server whose settings carry `automaticUpdates`. */
  | { readonly section: "server-updates"; readonly changes: ServerUpdatesChanges }
  /** Sent only to a server whose settings carry `passwordLeakDetection`. */
  | { readonly section: "leak-detection"; readonly changes: LeakDetectionChanges };

/** The starred models, whole, in the order the operator starred them. */
export interface FavoriteChanges {
  readonly favoriteModels: ReadonlyArray<ModelChoice>;
}

/** The operator's switch for usage data; only for a server whose settings carry `telemetry`. */
export interface UsageDataChanges {
  readonly enabled: boolean;
}

/** Whether the person's passwords are checked for leaks (decision 0176). */
export interface LeakDetectionChanges {
  readonly passwordLeakDetection: boolean;
}

/** Whether the server updates itself once no bot is at work (decision 0158). */
export interface ServerUpdatesChanges {
  readonly automaticUpdates: boolean;
}

/**
 * What the harnesses do on their own: whether the server updates the copies it
 * installed, and whether they guess the operator's next message after a turn.
 * Fields left out keep their value; `suggestReplies` goes only to a server
 * whose settings carry it, and `providerCheckMinutes`, `idleCompaction`,
 * `backgroundCompaction` and `screenProvider` (the account a bot on the screen
 * runs on, null to let the server choose) only to one whose settings carry them.
 */
export interface HarnessSettingsChanges {
  readonly autoUpdateHarnesses?: boolean;
  readonly suggestReplies?: boolean;
  readonly providerCheckMinutes?: number;
  readonly idleCompaction?: IdleCompaction;
  readonly backgroundCompaction?: boolean;
  readonly screenProvider?: ProviderId | null;
}

/**
 * A section's save: under way, or how its last one ended, each with what it
 * sends. A failed one keeps what it sent, so a form that did not see it can
 * offer it again.
 */
export type SettingsSave<Changes> =
  | { readonly _tag: "idle" }
  | {
      readonly _tag: "saving" | "saved" | "failed";
      readonly changes: Changes;
    };

/** The latest save of each section of Settings. */
export interface SettingsSaves {
  readonly profile: SettingsSave<ProfileChanges>;
  readonly notifications: SettingsSave<NotificationSettingsChange>;
  readonly harnesses: SettingsSave<HarnessSettingsChanges>;
  readonly voice: SettingsSave<VoiceSettingsChange>;
  readonly "usage-data": SettingsSave<UsageDataChanges>;
  readonly favorites: SettingsSave<FavoriteChanges>;
  readonly "server-updates": SettingsSave<ServerUpdatesChanges>;
  readonly "leak-detection": SettingsSave<LeakDetectionChanges>;
}

/**
 * The operator's preferences, followed on every socket: the server tells every
 * change, whoever made it, a bot the operator told what to call them included.
 * A server older than that subscription tells none: there they are read as
 * the socket opens, after each change the server takes and on `refresh`.
 *
 * A change shows in `state` at once and goes back if the server refuses it
 * (`pending.ts`). Each section's changes reach the server one at a time, in
 * the order they were made.
 *
 * Each socket first gives the server the device's time zone, which becomes
 * the operator's while they have chosen none, so the first read shows it.
 */
export class Settings extends Context.Service<
  Settings,
  {
    readonly state: Readable<Synced<SettingsValue>>;
    /**
     * Each section's latest save, which outlives any screen that shows it: one
     * that waits through a disconnection is still under way when Settings
     * opens again.
     */
    readonly saves: { readonly [Section in keyof SettingsSaves]: Readable<SettingsSaves[Section]> };
    readonly update: (change: SettingsChange) => Effect.Effect<IntentResult>;
    /** Whether the server has yet to answer a change. */
    readonly saving: Readable<boolean>;
    /** Reads them again, as when Settings opens, for a change another device made meanwhile. */
    readonly refresh: Effect.Effect<void>;
    /**
     * The sites the person is signed in to, followed while held: on every
     * socket, each change as the server tells it.
     */
    readonly openSignIns: Effect.Effect<Readable<SignInsState>, never, Scope.Scope>;
    /** Signs J3 Bots' browser out of one site, everywhere. */
    readonly signOutSite: (site: BrowserSite) => Effect.Effect<IntentResult<void>>;
    /** Signs J3 Bots' browser out of every site, everywhere. */
    readonly signOutBrowser: Effect.Effect<IntentResult<void>>;
  }
>()("@j3-bots/client-runtime/stores/Settings") {}

/** What `settings.update` is sent for `change`. */
const sentFor = (change: SettingsChange): SettingsPatch => {
  switch (change.section) {
    case "notifications":
      return { notifications: change.changes };
    case "voice":
      return { voice: change.changes };
    case "usage-data":
      return { telemetry: change.changes.enabled };
    default:
      return change.changes;
  }
};

/**
 * `voice` with `changes`, as the server makes them: a provider chosen as the
 * place is the provider chosen, and choosing another provider, or none, while
 * the place is one moves the place along.
 */
const voiceWith = (voice: VoiceSettings, changes: VoiceSettingsChange): VoiceSettings => {
  const next = having(voice, changes);
  const placed = cloudProviderOf(next.place);
  if (placed === null) return next;
  if (changes.place !== undefined) return having(next, { provider: placed });
  return changes.provider === undefined
    ? next
    : having(next, { place: changes.provider ?? "automatic" });
};

/** `settings` with `change` made to them; themselves when they hold it already. */
const settingsWith = (settings: SettingsValue, change: SettingsChange): SettingsValue => {
  switch (change.section) {
    case "notifications":
      return having(settings, { notifications: having(settings.notifications, change.changes) });
    case "voice":
      return settings.voice === null
        ? settings
        : having(settings, { voice: voiceWith(settings.voice, change.changes) });
    case "usage-data":
      return settings.telemetry === undefined
        ? settings
        : having(settings, { telemetry: having(settings.telemetry, change.changes) });
    default:
      return having<SettingsValue>(settings, change.changes);
  }
};

export const layer = Layer.effect(
  Settings,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const deviceZone = yield* DeviceTimeZone;
    const scope = yield* Scope.Scope;
    const settings = yield* makePending<Synced<SettingsValue>, J3RpcClient, NotPaired>({
      initial: loading,
      connection,
      commandId: actions.commandId,
    });
    const saves = {
      profile: new Cell<SettingsSaves["profile"]>({ _tag: "idle" }),
      notifications: new Cell<SettingsSaves["notifications"]>({ _tag: "idle" }),
      harnesses: new Cell<SettingsSaves["harnesses"]>({ _tag: "idle" }),
      voice: new Cell<SettingsSaves["voice"]>({ _tag: "idle" }),
      "usage-data": new Cell<SettingsSaves["usage-data"]>({ _tag: "idle" }),
      favorites: new Cell<SettingsSaves["favorites"]>({ _tag: "idle" }),
      "server-updates": new Cell<SettingsSaves["server-updates"]>({ _tag: "idle" }),
      "leak-detection": new Cell<SettingsSaves["leak-detection"]>({ _tag: "idle" }),
    };

    /**
     * Gives the server this device's time zone. Nothing depends on it, so a
     * zone the contract refuses, a failure or a server older than the RPC
     * changes nothing here.
     */
    const giveZone = (client: J3RpcClient) =>
      deviceZone.current.pipe(
        Effect.map(Option.liftPredicate(Schema.is(TimeZone))),
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.void,
            onSome: (timeZone) =>
              client["settings.deviceTimeZone"]({ timeZone }).pipe(Effect.ignoreCause),
          }),
        ),
      );

    /**
     * What the server says of the settings: them now, then each change. A
     * server older than that subscription answers it with a defect, and is
     * read once instead.
     */
    const frames = (client: J3RpcClient) =>
      client["settings.subscribe"]().pipe(
        Stream.catchCause((cause) =>
          Cause.hasDies(cause)
            ? Stream.fromEffect(client["settings.get"]())
            : Stream.failCause(cause),
        ),
      );

    yield* connection
      .eachSession((client) =>
        giveZone(client).pipe(
          Effect.andThen(settings.follow(client, frames(client), ready)),
          Effect.andThen(Effect.never),
          Effect.ensuring(Effect.sync(() => settings.confirm(markStale))),
        ),
      )
      .pipe(Effect.forkScoped);

    /** Sends `change` and follows it in `cell`, its section's save. */
    const save = Effect.fn("Settings.save")(function* <Changes>(
      cell: Cell<SettingsSave<Changes>>,
      changes: Changes,
      change: SettingsChange,
    ) {
      const saving: SettingsSave<Changes> = { _tag: "saving", changes };
      cell.set(saving);
      const result = yield* changeResult(
        settings.run({
          about: [change.section],
          apply: (state) => mapReady(state, (value) => settingsWith(value, change)),
          send: (client, commandId) => client["settings.update"]({ commandId, ...sentFor(change) }),
        }),
      );
      // A failure is said even as a later change of the section waits; that one's end leaves it.
      if (result._tag === "failed") cell.set({ _tag: "failed", changes });
      else if (cell.get() === saving) cell.set({ _tag: "saved", changes });
      return result;
    });

    const update = (change: SettingsChange): Effect.Effect<IntentResult> => {
      switch (change.section) {
        case "profile":
          return save(saves.profile, change.changes, change);
        case "notifications":
          return save(saves.notifications, change.changes, change);
        case "harnesses":
          return save(saves.harnesses, change.changes, change);
        case "voice":
          return save(saves.voice, change.changes, change);
        case "usage-data":
          return save(saves["usage-data"], change.changes, change);
        case "favorites":
          return save(saves.favorites, change.changes, change);
        case "server-updates":
          return save(saves["server-updates"], change.changes, change);
        case "leak-detection":
          return save(saves["leak-detection"], change.changes, change);
      }
    };

    const signIns = makeKeyed(
      scope,
      () => "signIns",
      () =>
        Effect.sync(() => {
          const signedIn = new Cell<SignInsState>(loading);
          const run = connection.eachSession((client) =>
            client["browser.signIns"]().pipe(
              Stream.runForEach((value) => Effect.sync(() => signedIn.set(ready(value)))),
              // The list cannot fail on a server that has it: a defect is a
              // server older than it, which has no list to show.
              Effect.catchDefect(() => Effect.sync(() => signedIn.set({ _tag: "unsupported" }))),
              Effect.ensuring(
                Effect.sync(() =>
                  signedIn.update((current) =>
                    current._tag === "unsupported" ? current : markStale(current),
                  ),
                ),
              ),
            ),
          );
          const value: Readable<SignInsState> = signedIn;
          return { value, run, close: () => {} };
        }),
    );

    const signOutSite = (site: BrowserSite) =>
      connection
        .call((client) => client["browser.signOutSite"]({ site }))
        .pipe(Effect.exit, Effect.map(intentResult));

    const signOutBrowser = connection
      .call((client) => client["browser.signOut"]())
      .pipe(Effect.exit, Effect.map(intentResult));

    return Settings.of({
      state: settings.drawn,
      saves,
      update,
      saving: settings.unsaved,
      refresh: settings.readAgain,
      openSignIns: signIns.acquire(undefined),
      signOutSite,
      signOutBrowser,
    });
  }),
);
