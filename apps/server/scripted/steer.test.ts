// SPDX-License-Identifier: AGPL-3.0-or-later
import { CommandId } from "@j3-bots/contracts";
import { assert, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { botMessages, services, startServer } from "./harness.ts";

// A message the operator sends just as a bot's turn ends still gets its
// answer, end to end (docs/architecture/engine.md, "A steer can start an ended
// run again"). The scripted agent's provider carries a steer by restarting
// the turn, and its `speak` script lingers a moment after its answer, so a
// message sent on that answer reaches the turn as it ends: into the running
// turn, into one whose end the engine is committing just then, or after it.
// Where that window falls depends on the machine, so the rounds linger from
// none to a little longer than the message takes to arrive.

/** How long each round's first turn lingers after its answer, in ms. */
const LINGERS = [0, 20, 40, 40, 60, 80, 120];

it.layer(services, { excludeTestServices: true })("a message sent as a turn ends", (it) => {
  it.effect(
    "is answered, whether it joined the ending turn or opened one of its own",
    () =>
      Effect.gen(function* () {
        const { client, entriesWhen, idle } = yield* startServer("Steer test");
        const scout = yield* client["bot.create"]({
          commandId: CommandId.make("steer-primary"),
          name: "Scout",
          primary: true,
        });
        const chat = { _tag: "conversation", botId: scout.id } as const;
        const said = (text: string) => (entries: Parameters<typeof botMessages>[0]) =>
          botMessages(entries).some(([, message]) => message === text);
        yield* entriesWhen(chat, said("Scripted reply."));

        for (const [round, linger] of LINGERS.entries()) {
          yield* idle(scout.id);
          yield* client["message.send"]({
            commandId: CommandId.make(`steer-first-${round}`),
            target: chat,
            text: `[[script:speak text=First${round} linger=${linger}]]`,
            attachments: [],
          });
          yield* entriesWhen(chat, said(`First${round}`));
          yield* client["message.send"]({
            commandId: CommandId.make(`steer-second-${round}`),
            target: chat,
            text: `[[script:speak text=Second${round}]]`,
            attachments: [],
          });
          yield* entriesWhen(chat, said(`Second${round}`));
        }

        const answered = yield* entriesWhen(chat, () => true);
        assert.deepStrictEqual(
          botMessages(answered).map(([, text]) => text),
          [
            "Scripted reply.",
            ...LINGERS.flatMap((_, round) => [`First${round}`, `Second${round}`]),
          ],
          JSON.stringify(answered),
        );
      }).pipe(Effect.scoped),
    Duration.toMillis(Duration.minutes(15)),
  );
});
