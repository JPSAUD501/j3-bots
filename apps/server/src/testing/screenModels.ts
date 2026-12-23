// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ProviderId } from "@j3-bots/contracts";
import type { ScreenModel } from "@j3-bots/screen-models";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ScreenModels } from "../screen/ScreenModels.ts";

/** The model each AI account runs a bot on the screen with, as a test sets it; none until then. */
export class TestScreenModels extends Context.Service<
  TestScreenModels,
  { readonly set: (providerId: ProviderId, model: ScreenModel) => Effect.Effect<void> }
>()("@j3-bots/server/testing/screenModels/TestScreenModels") {}

export const layer = Layer.effectContext(
  Effect.sync(() => {
    const models = new Map<ProviderId, ScreenModel>();
    return Context.make(
      ScreenModels,
      ScreenModels.of({
        of: ({ id }) => Effect.sync(() => Option.fromUndefinedOr(models.get(id))),
      }),
    ).pipe(
      Context.add(
        TestScreenModels,
        TestScreenModels.of({
          set: (providerId, model) => Effect.sync(() => void models.set(providerId, model)),
        }),
      ),
    );
  }),
);
