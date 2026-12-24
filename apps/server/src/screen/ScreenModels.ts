// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ProviderStatus } from "@j3-bots/contracts";
import { Engine } from "@j3-bots/engine-t3";
import { type ScreenModel, ScreenModelFailed } from "@j3-bots/screen-models";
import { makeLiveScreenModels } from "@j3-bots/screen-models/live";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Layout } from "../Layout.ts";

/**
 * Which model a bot on a screen runs on with each AI account (decision
 * 0192): the drivers of `@j3-bots/screen-models` in `server.ts`, a scripted
 * one in tests.
 */
export class ScreenModels extends Context.Service<
  ScreenModels,
  {
    /** The account's model for the screen; none when it offers none that can see and answer. */
    readonly of: (provider: ProviderStatus) => Effect.Effect<Option.Option<ScreenModel>>;
  }
>()("@j3-bots/server/screen/ScreenModels") {}

/**
 * The harness of each account, run beside the engine, on what the engine runs
 * it with as each conversation opens. While it runs, it keeps the few files it
 * is started with in the home, and what a server that was killed left there is
 * removed as the next starts.
 */
export const layer = Layer.effect(
  ScreenModels,
  Effect.gen(function* () {
    const engine = yield* Engine;
    const fs = yield* FileSystem.FileSystem;
    const { screenFolder: folder, writable } = yield* Layout;
    yield* writable(folder).pipe(
      Effect.andThen(fs.remove(folder, { recursive: true, force: true })),
      Effect.catch((cause) =>
        Effect.logWarning("What a screen run left could not be removed", { cause }),
      ),
    );
    const live = yield* makeLiveScreenModels(folder);
    return ScreenModels.of({
      of: Effect.fn("ScreenModels.of")(
        function* ({ id, models }) {
          const { harness } = yield* engine.harnessLaunch(id);
          return live({
            harness,
            launch: writable(folder).pipe(
              Effect.andThen(engine.harnessLaunch(id)),
              Effect.mapError(
                ({ message }) => new ScreenModelFailed({ reason: "unavailable", detail: message }),
              ),
            ),
            models: models.map((model) => model.id),
          });
        },
        // An ACP agent has no way to run on the screen, which is no fault of its own.
        Effect.tapErrorTag("HarnessNotLaunchable", (refusal) =>
          refusal.reason === "connection" ? Effect.logWarning(refusal.message) : Effect.void,
        ),
        Effect.orElseSucceed(() => Option.none<ScreenModel>()),
      ),
    });
  }),
);
