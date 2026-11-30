// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { BotId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { makeChannelTokens } from "./ChannelTokens.ts";

// The channels' tokens: sealed under their key, so a reader of the disk
// takes none, and opened under that key alone; a file that does not open
// leaves the tokens unreadable, never the server stopped, until turning the
// channel off starts it again.

const HUB_TOKEN = "123456:the-hub-token-AAH4c9";
const BOT_TOKEN = "654321:the-bot-token-AAF7d2";
const ana = BotId.make("bot-ana");
const hub = { _tag: "channel" } as const;
const anaOn = { _tag: "bot", botId: ana } as const;

const newKey = () => globalThis.crypto.getRandomValues(new Uint8Array(32));

const openAt = (location: string, key: Uint8Array) =>
  makeChannelTokens({ location, key }).pipe(Effect.provide(SecureRandom.layerWebCrypto));

const tokenText = Option.map(Redacted.value<string>);

/** Every byte of the folder's files: the database, and its log beside it. */
const bytesIn = Effect.fn(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = yield* fs.readDirectory(folder);
  const files = yield* Effect.forEach(names, (name) => fs.readFile(path.join(folder, name)));
  return Buffer.concat(files.map((bytes) => Buffer.from(bytes))).toString("latin1");
});

it.layer(NodeServices.layer)("the channels' tokens", (it) => {
  it.effect("holds no token in the clear, and reads them again under its key", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-tokens-" });
      const location = path.join(folder, "tokens.sqlite");
      const key = newKey();

      yield* Effect.gen(function* () {
        const tokens = yield* openAt(location, key);
        yield* tokens.put("telegram", hub, Redacted.make(HUB_TOKEN));
        yield* tokens.put("telegram", anaOn, Redacted.make(BOT_TOKEN));
        const held = yield* bytesIn(folder);
        assert.notInclude(held, HUB_TOKEN);
        assert.notInclude(held, BOT_TOKEN);
      }).pipe(Effect.scoped);

      const tokens = yield* openAt(location, key);
      assert.deepStrictEqual(tokenText(yield* tokens.get("telegram", hub)), Option.some(HUB_TOKEN));
      assert.deepStrictEqual(
        tokenText(yield* tokens.get("telegram", anaOn)),
        Option.some(BOT_TOKEN),
      );
      assert.deepStrictEqual(yield* tokens.holders("telegram"), [hub, anaOn]);
    }).pipe(Effect.scoped),
  );

  it.effect("makes its file with the first token saved, and finds none before", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-tokens-" });
      const location = path.join(folder, "tokens.sqlite");
      const tokens = yield* openAt(location, newKey());
      yield* tokens.forgetBot(ana);
      yield* tokens.removeChannel("telegram");
      assert.isTrue(Option.isNone(yield* tokens.get("telegram", hub)));
      assert.deepStrictEqual(yield* tokens.holders("telegram"), []);
      assert.isFalse(yield* fs.exists(location));

      yield* tokens.put("telegram", hub, Redacted.make(HUB_TOKEN));
      assert.isTrue(yield* fs.exists(location));
      assert.deepStrictEqual(tokenText(yield* tokens.get("telegram", hub)), Option.some(HUB_TOKEN));
    }).pipe(Effect.scoped),
  );

  it.effect("forgets a bot's tokens as it goes, and keeps the channel's own", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-tokens-" });
      const tokens = yield* openAt(path.join(folder, "tokens.sqlite"), newKey());
      yield* tokens.put("telegram", hub, Redacted.make(HUB_TOKEN));
      yield* tokens.put("telegram", anaOn, Redacted.make(BOT_TOKEN));

      yield* tokens.forgetBot(ana);

      assert.isTrue(Option.isNone(yield* tokens.get("telegram", anaOn)));
      assert.deepStrictEqual(yield* tokens.holders("telegram"), [hub]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a file that does not open under the key reads as none of its tokens, until the channel is turned off",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* fs.makeTempDirectoryScoped({ prefix: "j3-tokens-" });
        const location = path.join(folder, "tokens.sqlite");
        yield* openAt(location, newKey()).pipe(
          Effect.flatMap((tokens) => tokens.put("telegram", hub, Redacted.make(HUB_TOKEN))),
          Effect.scoped,
        );

        const tokens = yield* openAt(location, newKey());
        assert.strictEqual(
          (yield* Effect.flip(tokens.get("telegram", hub))).reason,
          "secrets-damaged",
        );
        const kept = yield* Effect.flip(tokens.put("telegram", hub, Redacted.make(BOT_TOKEN)));
        assert.strictEqual(kept.reason, "secrets-damaged");

        yield* tokens.removeChannel("telegram");

        assert.deepStrictEqual(yield* tokens.holders("telegram"), []);
        yield* tokens.put("telegram", hub, Redacted.make(BOT_TOKEN));
        assert.deepStrictEqual(
          tokenText(yield* tokens.get("telegram", hub)),
          Option.some(BOT_TOKEN),
        );
      }).pipe(Effect.scoped),
  );
});
