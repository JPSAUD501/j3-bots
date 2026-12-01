// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId } from "@j3-bots/contracts";
import type { SessionId } from "@j3-bots/engine-t3";
import {
  browserToolList,
  computerToolList,
  connectorSkillsDescription,
  phoneToolList,
  toolList,
} from "@j3-bots/prompts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { BotStore } from "../bots/BotStore.ts";
import { EngineSessions } from "../bots/EngineSessions.ts";
import { browserSwitches } from "../browser/switches.ts";
import { Connectors } from "../connectors/Connectors.ts";
import { Ids } from "../Ids.ts";
import { PhoneAbilities } from "../phone/PhoneAbilities.ts";
import { ComputerAccess } from "../computer/ComputerAccess.ts";
import type {
  ListedTool,
  ToolChangesRequest,
  ToolChangesResponse,
  ToolListResponse,
} from "./protocol.ts";

/**
 * How long one wait for a change lasts before it answers with no change, so
 * a bridge whose harness is gone stops holding a request open.
 */
const CHANGE_WAIT = Duration.minutes(4);

const decodeJson = Schema.decodeUnknownOption(Schema.Json);

const listed = (tool: (typeof toolList)[number]): ListedTool => ({
  name: tool.name,
  description: tool.description,
  inputSchema: decodeJson(tool.inputSchema).pipe(
    Option.getOrElse((): Schema.Json => ({ type: "object" })),
  ),
  _meta: { ...tool._meta },
});

/** J3 Bots' own tools, as every bridge lists them first. */
const ownTools: ReadonlyArray<ListedTool> = toolList.map(listed);

/** The browser's tools, listed after J3 Bots' own to a bot whose browser is on (decision 0110). */
const browserTools: ReadonlyArray<ListedTool> = browserToolList.map(listed);

/** The phone's tools, each listed to a bot that may use its ability on some phone (decision 0130). */
const phoneTools = phoneToolList.map(({ ability, tool }) => ({ ability, tool: listed(tool) }));

/** The computer's tools, listed to a bot that some computer lets use it (decision 0143). */
const computerTools: ReadonlyArray<ListedTool> = computerToolList.map(listed);

/**
 * J3 Bots' own tools for a bot: `use_connector_skill` lists the skills its
 * connectors serve in its description (decision 0089).
 */
const ownToolsWith = (skills: Parameters<typeof connectorSkillsDescription>[1]) =>
  skills.length === 0
    ? ownTools
    : ownTools.map((tool) =>
        tool.name === "use_connector_skill"
          ? { ...tool, description: connectorSkillsDescription(tool.description, skills) }
          : tool,
      );

/** A change to every bot's tools, as a computer's link comes or goes. */
const EVERY_BOT = Symbol("every bot");

interface Changes {
  readonly each: ReadonlyMap<BotId, number>;
  readonly all: number;
}

/**
 * The tools each `j3` bridge lists for its session: J3 Bots' own, the
 * browser's while the bot's browser is on, the phone's for each ability a
 * phone lets the bot use, the computer's while some computer's link is on,
 * then the connector tools its bot is offered (`docs/architecture/server.md`,
 * Bot tools). Each bot's list has a version, which changes whenever its
 * offered tools may have, and which no other server process gives, so a
 * bridge that outlives a restart of the server also learns its list may have
 * changed.
 */
export class ToolLists extends Context.Service<
  ToolLists,
  {
    readonly list: (sessionId: SessionId) => Effect.Effect<ToolListResponse>;
    /**
     * Answers once the session's list has a version other than `since`, or
     * with `since` itself after a wait of a few minutes with no change. A
     * session that is no bot's gets `None` at once: only a session's own
     * bridge, which knows its id, can hold a wait open.
     */
    readonly changes: (
      request: ToolChangesRequest,
    ) => Effect.Effect<Option.Option<ToolChangesResponse>>;
  }
>()("@j3-bots/server/tools/ToolLists") {}

export const layer = Layer.effect(
  ToolLists,
  Effect.gen(function* () {
    const sessions = yield* EngineSessions;
    const connectors = yield* Connectors;
    const bots = yield* BotStore;
    const phones = yield* PhoneAbilities;
    const computers = yield* ComputerAccess;
    const process = yield* (yield* Ids).make("tools");
    // How often each bot's tools may have changed, and every bot's at once (`all`).
    const changes = yield* SubscriptionRef.make<Changes>({ each: new Map(), all: 0 });
    const changed: ReadonlyArray<Stream.Stream<BotId | typeof EVERY_BOT>> = [
      connectors.toolsChanged,
      (yield* browserSwitches).pipe(Stream.map(({ botId }) => botId)),
      phones.changed,
      computers.changed.pipe(Stream.as(EVERY_BOT)),
    ];
    yield* Stream.mergeAll(changed, { concurrency: "unbounded" }).pipe(
      Stream.runForEach((changed) =>
        SubscriptionRef.update(changes, ({ each, all }) =>
          changed === EVERY_BOT
            ? { each, all: all + 1 }
            : { each: new Map(each).set(changed, (each.get(changed) ?? 0) + 1), all },
        ),
      ),
      Effect.forkScoped,
    );

    const versionOf = ({ each, all }: Changes, botId: BotId) =>
      `${process}.${each.get(botId) ?? 0}.${all}`;

    const list = Effect.fn("ToolLists.list")(function* (sessionId: SessionId) {
      const caller = yield* sessions.ofEngineSession(sessionId);
      // Not a session of a bot: every call it makes is refused anyway.
      if (Option.isNone(caller)) return { version: process, tools: ownTools };
      // Read before the tools, so a change made while they are read gives a
      // later version, and the bridge lists again.
      const version = versionOf(yield* SubscriptionRef.get(changes), caller.value.botId);
      const offered = yield* connectors.toolsFor(caller.value.botId);
      const skills = yield* connectors.skillsFor(caller.value.botId);
      // Only once the session's instructions carry the browser's rules, and
      // never after the switch is off, even before the session is reloaded.
      const browsing =
        caller.value.browser &&
        Option.exists(yield* bots.find(caller.value.botId), (stored) => stored.bot.browser);
      const abilities = yield* phones.abilitiesOf(caller.value.botId);
      const usesComputer = (yield* computers.computers).length > 0;
      return {
        version,
        tools: [
          ...ownToolsWith(skills),
          ...(browsing ? browserTools : []),
          ...phoneTools.flatMap(({ ability, tool }) => (abilities.has(ability) ? [tool] : [])),
          ...(usesComputer ? computerTools : []),
          ...offered.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        ],
      };
    });

    const waitForChange = Effect.fn("ToolLists.changes")(function* (request: ToolChangesRequest) {
      const caller = yield* sessions.ofEngineSession(request.sessionId);
      if (Option.isNone(caller)) return Option.none();
      const botId = caller.value.botId;
      const changed = yield* SubscriptionRef.changes(changes).pipe(
        Stream.map((counts) => versionOf(counts, botId)),
        Stream.filter((version) => version !== request.since),
        Stream.runHead,
        Effect.timeoutOption(CHANGE_WAIT),
      );
      return Option.some({
        version: Option.getOrElse(Option.flatten(changed), () => request.since),
      });
    });

    return ToolLists.of({ list, changes: waitForChange });
  }),
);
