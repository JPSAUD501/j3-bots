// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotAppSlug, type BotId } from "@j3-bots/contracts";
import { TurnId } from "@j3-bots/engine-t3";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { BotApps } from "../apps/BotApps.ts";
import { BotStore } from "../bots/BotStore.ts";
import { SessionRowId } from "../turns/model.ts";
import { command } from "./turns.ts";

/** Publishes a small app of the bot's, from no turn of it: the app's id. */
export const botPublishes = (botId: BotId) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { workspacePath } = Option.getOrThrow(yield* (yield* BotStore).find(botId));
    const folder = path.join(workspacePath, "apps", "notes");
    yield* fs.makeDirectory(folder, { recursive: true });
    yield* fs.writeFileString(
      path.join(folder, "app.json"),
      '{"format":1,"name":"Notes","icon":"notebook-pen","collections":{}}',
    );
    yield* fs.writeFileString(path.join(folder, "index.html"), "<!doctype html><html></html>");
    const published = yield* (yield* BotApps).publish({
      commandId: command(),
      botId,
      slug: BotAppSlug.make("notes"),
      appId: null,
      note: null,
      place: {
        sessionId: SessionRowId.make("no-session"),
        turnId: TurnId.make("no-turn"),
        callId: "publish",
      },
    });
    if (published._tag !== "published") {
      return yield* Effect.die(`The app was not published: ${published._tag}`);
    }
    return published.appId;
  });
