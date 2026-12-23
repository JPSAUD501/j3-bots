// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { claudeModel, codexModels } from "./choice.ts";
import { claudeScreenModel } from "./claude.ts";
import { codexScreenModel } from "./codex.ts";
import type { HarnessLaunch, ScreenModel, ScreenModelFailed } from "./model.ts";

/**
 * The model an AI account runs a bot on the screen with, or none when it
 * offers none that can. It starts nothing until a conversation opens.
 */
export const liveScreenModel = (input: {
  readonly harness: HarnessLaunch["harness"];
  /**
   * How the account's harness is run (`Engine.harnessLaunch`), asked for as
   * each conversation opens: an update or another key may have changed it.
   */
  readonly launch: Effect.Effect<HarnessLaunch, ScreenModelFailed>;
  /** The ids of the models the account offers, as the engine lists them. */
  readonly models: ReadonlyArray<string>;
  /**
   * A private folder, made when missing, where each conversation keeps a
   * folder of its own while it is open. A bot's instructions are in it, with
   * its latest messages and pinned notes; never a request, a picture or a
   * sound.
   */
  readonly folder: string;
}): Option.Option<ScreenModel> => {
  const { launch, folder } = input;
  switch (input.harness) {
    case "claude-code":
      return Option.map(Option.fromNullishOr(claudeModel(input.models)), (model) =>
        claudeScreenModel({ launch, model, folder }),
      );
    case "codex":
      return Option.map(Option.fromNullishOr(codexModels(input.models)), (models) =>
        codexScreenModel({ launch, models, folder }),
      );
  }
};
