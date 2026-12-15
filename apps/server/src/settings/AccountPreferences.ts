// SPDX-License-Identifier: AGPL-3.0-or-later
import { DEFAULT_PROVIDER_CHECK_MINUTES, type IdleCompaction } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { SettingsStore } from "./SettingsStore.ts";

/**
 * The operator's choices for every AI account at once (decision 0122): how
 * often they are checked (`Settings.providerCheckMinutes`), which the server's
 * own checks follow (`providers/Checks.ts`), and when an idle Claude Code
 * session compacts (`Settings.idleCompaction`) and whether a session compacts
 * in the background as it nears its limit (`Settings.backgroundCompaction`),
 * which the engine is given as streams (`EngineOptions`). Built under the
 * engine, as the switch for suggested replies is.
 */
export class AccountPreferences extends Context.Service<
  AccountPreferences,
  {
    /** Minutes between two checks, 0 for none, now and then each change. */
    readonly checkMinutes: Stream.Stream<number>;
    /** When an idle session compacts, now and then each change. */
    readonly idleCompaction: Stream.Stream<IdleCompaction>;
    /** Whether a session compacts in the background, now and then each change. */
    readonly backgroundCompaction: Stream.Stream<boolean>;
    /** Reads them again from the saved settings, after the operator changed one. */
    readonly refresh: Effect.Effect<void>;
  }
>()("@j3-bots/server/settings/AccountPreferences") {}

export const layer = Layer.effect(
  AccountPreferences,
  Effect.gen(function* () {
    const store = yield* SettingsStore;
    const read = store.get.pipe(
      Effect.map((settings) => ({
        checkMinutes: settings.providerCheckMinutes ?? DEFAULT_PROVIDER_CHECK_MINUTES,
        idleCompaction: settings.idleCompaction ?? ("before-cache-expires" as const),
        backgroundCompaction: settings.backgroundCompaction ?? true,
      })),
    );
    const current = yield* SubscriptionRef.make(yield* read);
    const changes = SubscriptionRef.changes(current);
    return AccountPreferences.of({
      checkMinutes: changes.pipe(
        Stream.map((now) => now.checkMinutes),
        Stream.changes,
      ),
      idleCompaction: changes.pipe(
        Stream.map((now) => now.idleCompaction),
        Stream.changes,
      ),
      backgroundCompaction: changes.pipe(
        Stream.map((now) => now.backgroundCompaction),
        Stream.changes,
      ),
      refresh: SubscriptionRef.updateEffect(current, () => read),
    });
  }),
);
