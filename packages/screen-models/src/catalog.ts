// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { codexFailed } from "./appServer.ts";
import { startChild } from "./child.ts";
import type { HarnessLaunch } from "./model.ts";

/**
 * Codex has no switch for "no tools": its models are said, by the model
 * catalog, to write programs that call them, and some tools follow from that
 * alone. So its app server is given the catalog Codex itself ships, with the
 * tools of the models it is to run taken out ({@link toolless}).
 */

/** How long Codex gets to print its model catalog. */
const CATALOG_BUDGET = "20 seconds";

/** Codex's model catalog: the settings of each model, of which only these are read here. */
const Catalog = Schema.Struct({
  models: Schema.Array(
    Schema.StructWithRest(Schema.Struct({ slug: Schema.String }), [
      Schema.Record(Schema.String, Schema.Unknown),
    ]),
  ),
});
const decodeCatalog = Schema.decodeUnknownOption(Catalog);

/** The entry of a model that is offered no tool, whatever its own says of them. */
const toolless = (model: (typeof Catalog.Type)["models"][number]) => ({
  ...model,
  tool_mode: "direct",
  multi_agent_version: "disabled",
  experimental_supported_tools: [],
  apply_patch_tool_type: null,
  shell_type: "disabled",
  supports_search_tool: false,
});

/**
 * What `codex debug models` prints: one line, from the catalog it ships or the
 * account's own. Null when none came in time.
 */
const printedCatalog = Effect.fn("CodexCatalog.printed")(function* (
  launch: HarnessLaunch,
  cwd: string,
  args: ReadonlyArray<string>,
) {
  const printed = yield* Deferred.make<unknown>();
  yield* startChild({
    launch,
    args: ["debug", "models", ...args],
    environment: {},
    cwd,
    onMessage: (message) => void Deferred.doneUnsafe(printed, Effect.succeed(message)),
    onEnded: () => void Deferred.doneUnsafe(printed, Effect.succeed(null)),
  });
  const catalog = yield* Deferred.await(printed).pipe(Effect.timeoutOption(CATALOG_BUDGET));
  return Option.getOrNull(Option.flatMap(catalog, decodeCatalog));
}, Effect.scoped);

/** The catalog of `wanted` alone, without tools: from what Codex ships, else as the account has it. */
export const toollessCatalog = Effect.fn("CodexCatalog.toolless")(function* (
  launch: HarnessLaunch,
  cwd: string,
  wanted: ReadonlyArray<string>,
) {
  let read = false;
  for (const args of [["--bundled"], []]) {
    const catalog = yield* printedCatalog(launch, cwd, args);
    read = catalog !== null;
    const models = (catalog?.models ?? []).filter(({ slug }) => wanted.includes(slug));
    if (wanted.every((id) => models.some(({ slug }) => slug === id))) {
      return { models: models.map(toolless) };
    }
  }
  // The account's own, read last, is the one that says what it offers.
  return read
    ? yield* codexFailed("model", "Codex does not know the model it offers")
    : yield* codexFailed("unavailable", "Codex did not say what models it has");
});
