// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { SessionId } from "@j3-bots/engine-t3";
import { specTypeSchemas } from "@modelcontextprotocol/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Bots } from "../bots/Bots.ts";
import { fakeConnector, reachFakes } from "../testing/connectors.ts";
import * as TestDomain from "../testing/domain.ts";
import { command, createBot, engineSession } from "../testing/turns.ts";
import { ToolLists } from "./ToolLists.ts";

const domain = TestDomain.layer.pipe(Layer.provide(reachFakes));

/** The test talks to a fake connector's server over a socket. */
const SLOW = 20_000;

const notes = fakeConnector({
  name: "Notes",
  tools: [
    {
      name: "search",
      description: "Search the notes.",
      inputSchema: { type: "object", properties: { query: { type: "string" } } },
    },
  ],
  skills: {
    listed: [
      {
        path: "notes/file",
        files: { "SKILL.md": "---\nname: file\ndescription: Files a note.\n---\nSteps.\n" },
      },
    ],
  },
});

/**
 * Where a harness checks `tools/list` against the spec, one tool that does
 * not fit drops every tool of the server, and a bot can no longer speak.
 */
it.effect(
  "serves every list as a valid MCP tools/list result",
  () =>
    Effect.gen(function* () {
      const lists = yield* ToolLists;
      const connector = yield* notes;
      // A bot whose browser is on, offered a connector's tools and skills.
      const browsing = yield* createBot("Ana");
      yield* connector.grant([browsing.id]);
      // A bot whose browser is off, offered nothing.
      const plain = yield* createBot("Ben");
      yield* (yield* Bots).update({
        commandId: command(),
        botId: plain.id,
        changes: { browser: false },
      });
      const sessions = [
        yield* engineSession(browsing.id),
        yield* engineSession(plain.id),
        // A session that is no bot's.
        SessionId.make("no-bots-session"),
      ];

      const served: Array<string> = [];
      for (const session of sessions) {
        const { tools } = yield* lists.list(session);
        served.push(...tools.map((tool) => tool.name));
        const checked = specTypeSchemas.ListToolsResult["~standard"].validate({ tools });
        assert.deepStrictEqual(checked.issues, undefined, JSON.stringify(checked.issues));
      }
      // The lists held the browser's tools and the connector's.
      assert.includeMembers(served, ["browser_tabs", "notes__search"]);
    }).pipe(Effect.scoped, Effect.provide(domain)),
  SLOW,
);
