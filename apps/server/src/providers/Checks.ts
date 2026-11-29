// SPDX-License-Identifier: AGPL-3.0-or-later
import { Engine } from "@j3-bots/engine-t3";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { AccountPreferences } from "../settings/AccountPreferences.ts";
import { ProviderAccounts } from "./Accounts.ts";

/**
 * The server's own check of every AI account that is on, every
 * `Settings.providerCheckMinutes` minutes, so a sign-in made elsewhere, a
 * limit that reset or a harness that broke shows without the operator asking.
 * The engine has a periodic check of its own, but runs it only while one of
 * its clients reports being in front of someone, which J3 Bots never does
 * (**Read** at `bc0f04d`, `shouldRefreshOnInterval` in
 * `provider-core/src/server/managedProvider.ts` and `shouldRunScopeWork` in
 * `background/BackgroundPolicy.ts`). A check the engine cannot take now is
 * skipped: the next one comes as scheduled, and the engine checks each
 * account as it starts anyway.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const engine = yield* Engine;
    const preferences = yield* AccountPreferences;
    const accounts = yield* ProviderAccounts;
    const checkAll = Effect.gen(function* () {
      const on = Option.match(yield* Stream.runHead(accounts.changes), {
        onNone: () => [],
        onSome: (all) => all.filter((account) => account.enabled),
      });
      yield* Effect.forEach(on, (account) => Effect.ignore(engine.recheckProvider(account.id)), {
        discard: true,
      });
    });
    yield* preferences.checkMinutes.pipe(
      Stream.switchMap((minutes) =>
        minutes === 0
          ? Stream.empty
          : Stream.fromEffect(
              Effect.forever(
                Effect.sleep(Duration.minutes(minutes)).pipe(Effect.andThen(checkAll)),
              ),
            ),
      ),
      Stream.runDrain,
      Effect.forkScoped,
    );
  }),
);
