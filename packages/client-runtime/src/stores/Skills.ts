// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Skill, SkillName, SkillScope, SkillText } from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Connection, type J3RpcClient, type NotPaired } from "../connection/Connection.ts";
import { Actions, changeResult, type IntentResult, intentResult } from "../intents/Actions.ts";
import { sameScope } from "../presentation/skills.ts";
import type { Readable } from "../Store.ts";
import { makePending } from "./pending.ts";
import { loading, mapReady, markStale, ready, type Synced } from "./synced.ts";

/**
 * The skills every bot and each bot has, kept live on every socket, and the
 * operator's changes to them, which the server records as the operator's.
 * Each change carries a command id, so one that runs again on a new socket
 * changes nothing twice.
 */
export class Skills extends Context.Service<
  Skills,
  {
    readonly state: Readable<Synced<ReadonlyArray<Skill>>>;
    /** A skill's `SKILL.md`, to edit. */
    readonly read: (scope: SkillScope, name: SkillName) => Effect.Effect<IntentResult<SkillText>>;
    /** Creates the skill, or replaces its `SKILL.md`. */
    readonly save: (
      scope: SkillScope,
      name: SkillName,
      text: SkillText,
    ) => Effect.Effect<IntentResult<Skill>>;
    /** Removes the skill, which leaves the list at once and comes back if the server refuses. */
    readonly remove: (scope: SkillScope, name: SkillName) => Effect.Effect<IntentResult>;
    /** Whether the server has yet to answer a removal. */
    readonly saving: Readable<boolean>;
  }
>()("@j3-bots/client-runtime/stores/Skills") {}

export const layer = Layer.effect(
  Skills,
  Effect.gen(function* () {
    const connection = yield* Connection;
    const actions = yield* Actions;
    const skills = yield* makePending<Synced<ReadonlyArray<Skill>>, J3RpcClient, NotPaired>({
      initial: loading,
      connection,
      commandId: actions.commandId,
    });

    yield* connection
      .eachSession((client) =>
        // Each frame is the whole list.
        skills
          .follow(client, client["skills.subscribe"](), ready)
          .pipe(Effect.ensuring(Effect.sync(() => skills.confirm(markStale)))),
      )
      .pipe(Effect.forkScoped);

    const read = Effect.fn("Skills.read")(function* (scope: SkillScope, name: SkillName) {
      return yield* connection
        .call((client) => client["skill.read"]({ scope, name }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const save = Effect.fn("Skills.save")(function* (
      scope: SkillScope,
      name: SkillName,
      text: SkillText,
    ) {
      const commandId = yield* actions.commandId;
      return yield* connection
        .call((client) => client["skill.save"]({ commandId, scope, name, text }))
        .pipe(Effect.exit, Effect.map(intentResult));
    });

    const remove = Effect.fn("Skills.remove")((scope: SkillScope, name: SkillName) => {
      const isIt = (skill: Skill) => skill.name === name && sameScope(skill.scope, scope);
      return changeResult(
        skills.run({
          about: [`${scope._tag === "bot" ? scope.botId : scope._tag} ${name}`],
          apply: (state) =>
            mapReady(state, (list) =>
              list.some(isIt) ? list.filter((skill) => !isIt(skill)) : list,
            ),
          send: (client, commandId) => client["skill.remove"]({ commandId, scope, name }),
        }),
      );
    });

    return Skills.of({ state: skills.drawn, read, save, remove, saving: skills.unsaved });
  }),
);
