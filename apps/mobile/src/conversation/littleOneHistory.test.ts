// SPDX-License-Identifier: AGPL-3.0-or-later
import { type LittleOne, LittleOneId } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { assert, describe, it } from "vite-plus/test";
import { foundLine, stillWorking, taskText } from "./littleOneHistory.ts";

const one = (status: LittleOne["status"]): LittleOne => ({
  id: LittleOneId.make("one"),
  label: "Read the docs",
  status,
  startedAt: DateTime.makeUnsafe("2026-11-30T14:00:00Z"),
  finishedAt: status === "working" ? null : DateTime.makeUnsafe("2026-11-30T14:05:00Z"),
  opens: true,
});

describe("whether a little one's open history still works", () => {
  it("works while its status says so and its history goes on", () => {
    assert.isTrue(stillWorking("live", one("working")));
    assert.isTrue(stillWorking("loading", one("working")));
  });

  it("has ended once its history ended, even with a status that still said working", () => {
    assert.isFalse(stillWorking("ended", one("working")));
  });

  it("has ended once its status says so, a status this build does not know included", () => {
    assert.isFalse(stillWorking("live", one("done")));
    assert.isFalse(stillWorking("live", one("failed")));
    assert.isFalse(stillWorking("live", one("unknown")));
  });
});

describe("what a little one found", () => {
  it("is what it last said", () => {
    assert.deepStrictEqual(foundLine("Three files use it.", true), {
      _tag: "said",
      text: "Three files use it.",
    });
    assert.deepStrictEqual(foundLine("Three files use it.", false), {
      _tag: "said",
      text: "Three files use it.",
    });
  });

  it("is nothing yet while it works and has said nothing, blank text included", () => {
    assert.deepStrictEqual(foundLine(null, true), { _tag: "nothingYet" });
    assert.deepStrictEqual(foundLine("  \n", true), { _tag: "nothingYet" });
  });

  it("is that it said nothing once it ended without a word", () => {
    assert.deepStrictEqual(foundLine(null, false), { _tag: "saidNothing" });
    assert.deepStrictEqual(foundLine(" ", false), { _tag: "saidNothing" });
  });
});

describe("a little one's task", () => {
  it("is not kept when the engine gave none or only blank text", () => {
    assert.isNull(taskText(""));
    assert.isNull(taskText(" \n"));
    assert.strictEqual(taskText("Find where the cache is read."), "Find where the cache is read.");
  });
});
