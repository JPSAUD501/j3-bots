// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import { claudeModel, codexModels } from "./choice.ts";
import { claudeScreenModel } from "./claude.ts";
import { codexScreenModel } from "./codex.ts";
import { makeCodexServers } from "./codexServers.ts";
import type { HarnessLaunch, ScreenModel, ScreenModelFailed } from "./model.ts";

/**
 * The model an AI account runs a bot on the screen with, or none when it
 * offers none that can. It starts nothing until it is readied or a
 * conversation opens.
 */
export type LiveScreenModel = (input: {
  readonly harness: HarnessLaunch["harness"];
  /**
   * How the account's harness is run (`Engine.harnessLaunch`), asked for as
   * each conversation opens: an update or another key may have changed it.
   */
  readonly launch: Effect.Effect<HarnessLaunch, ScreenModelFailed>;
  /** The ids of the models the account offers, as the engine lists them. */
  readonly models: ReadonlyArray<string>;
}) => Option.Option<ScreenModel>;

/**
 * Makes them, with the processes Codex's conversations share, which end with
 * the scope. `folder` is a private one, made when missing, where each
 * conversation with Claude Code, and each process of Codex, keeps a folder of
 * its own while it is there. A bot's instructions are in Claude Code's, with
 * its latest messages and pinned notes; never a request, a picture or a sound.
 */
export const makeLiveScreenModels = (
  folder: string,
): Effect.Effect<LiveScreenModel, never, Scope.Scope> =>
  Effect.map(makeCodexServers(folder), (servers) => ({ harness, launch, models }) => {
    switch (harness) {
      case "claude-code":
        return Option.map(Option.fromNullishOr(claudeModel(models)), (model) =>
          claudeScreenModel({ launch, model, folder }),
        );
      case "codex":
        return Option.map(Option.fromNullishOr(codexModels(models)), (its) =>
          codexScreenModel({ launch, models: its, servers }),
        );
    }
  });
