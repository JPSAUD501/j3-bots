// SPDX-License-Identifier: AGPL-3.0-or-later
import { MAX_SCREEN_TEXT_LENGTH, type ScreenCommand } from "@j3-bots/contracts";
import { renderScreenInstructions } from "@j3-bots/prompts";
import { assert, describe, it } from "@effect/vitest";
import { lineCutter, type ReadOn, readLine, soFar } from "./commands.ts";

const screen: ReadOn = { system: "linux", picture: { width: 1280, height: 720 } };

const commandsIn = (line: string, on: ReadOn = screen): ReadonlyArray<ScreenCommand> | string => {
  const read = readLine(line, on);
  return read._tag === "commands" ? read.commands : read._tag;
};

const click = {
  _tag: "click",
  at: { x: 10, y: 20 },
  button: "left",
  times: 1,
  held: [],
  target: null,
} as const;

describe("a line of a screen reply", () => {
  it("reads every command the instructions teach, as they write it", () => {
    const taught = renderScreenInstructions({
      operator: null,
      profile: { name: "Scout", job: "" },
      pinned: { shared: "", bot: "" },
      conversation: [],
      system: "linux",
      acts: true,
      draws: true,
    });
    const lines = (/```\n([\s\S]*?)\n```/.exec(taught)?.[1] ?? "").split("\n");
    assert.isAbove(lines.length, 15);
    for (const line of lines) {
      const [written = ""] = line.split(/\s{2,}/);
      const example = written.replaceAll("X,Y", "10,20");
      assert.include(["commands", "listen"], readLine(example, screen)._tag, example);
    }
  });

  it("reads a click's button, count, held keys and name in any order", () => {
    assert.deepStrictEqual(commandsIn("click 10,20 : Save: all"), [
      { ...click, target: "Save: all" },
    ]);
    assert.deepStrictEqual(commandsIn("  click double ctrl+shift 10, 20"), [
      { ...click, times: 2, held: ["ctrl", "shift"] },
    ]);
    assert.deepStrictEqual(commandsIn("click cmd right 10,20\r"), [
      { ...click, button: "right", held: ["meta"] },
    ]);
  });

  it("takes the picture's far edge as its last pixel, and refuses a point beyond it", () => {
    assert.deepStrictEqual(commandsIn("move 1280,720"), [
      { _tag: "move", at: { x: 1279, y: 719 } },
    ]);
    assert.strictEqual(commandsIn("move 1281,10"), "unread");
    assert.strictEqual(commandsIn("box 1,1 10,721"), "unread");
  });

  it("reads a box's area from either pair of corners, with its words or without", () => {
    const area = { from: { x: 10, y: 20 }, to: { x: 90, y: 60 } };
    assert.deepStrictEqual(commandsIn("box 90,60 10, 20 : Total: R$ 48"), [
      { _tag: "box", area, text: "Total: R$ 48" },
    ]);
    assert.deepStrictEqual(commandsIn("box 10,20 90,60"), [{ _tag: "box", area, text: null }]);
    // One point is no area: the model is told, rather than a guess drawn over what it meant.
    assert.strictEqual(commandsIn("box 10,20 : Here"), "unread");
  });

  it("reads what to draw, with its look before or after its places, and draws nothing half understood", () => {
    const area = { from: { x: 10, y: 20 }, to: { x: 90, y: 60 } };
    assert.deepStrictEqual(commandsIn("draw circle filled red thick 90,60 10,20"), [
      {
        _tag: "draw",
        shape: { _tag: "oval", area, filled: true },
        pen: { color: "#e03131", weight: "thick" },
      },
    ]);
    assert.deepStrictEqual(commandsIn("draw arrow 10,20 40, 40 90,60 #1F6FEB"), [
      {
        _tag: "draw",
        shape: {
          _tag: "path",
          points: [area.from, { x: 40, y: 40 }, area.to],
          smooth: true,
          arrow: true,
          filled: false,
        },
        pen: { color: "#1f6feb", weight: "normal" },
      },
    ]);
    for (const line of [
      "draw line 10,20",
      "draw line 10,20 1300,60",
      "draw circle mauve 10,20 90,60",
      "draw text 10,20",
      "draw a house",
    ]) {
      assert.strictEqual(commandsIn(line), "unread");
    }
  });

  it("asks all the same when a question names a place", () => {
    for (const line of ["ask : Send it?", "ask 10,20 : Send it?", "ask 10,20 90,60 : Send it?"]) {
      assert.deepStrictEqual(commandsIn(line), [{ _tag: "ask", text: "Send it?" }]);
    }
  });

  it("types what follows the colon as it is, and cuts no character of a long text", () => {
    assert.deepStrictEqual(commandsIn("type :  two spaces: kept "), [
      { _tag: "type", text: " two spaces: kept " },
    ]);
    assert.deepStrictEqual(commandsIn("erase :  kept"), [{ _tag: "erase", text: " kept" }]);
    assert.deepStrictEqual(commandsIn("type : Ana\t\u0007Rio"), [
      { _tag: "type", text: "Ana" },
      { _tag: "key", held: [], key: "tab" },
      { _tag: "type", text: "Rio" },
    ]);
    const long = "😀".repeat(MAX_SCREEN_TEXT_LENGTH);
    const typed = readLine(`type : ${long}`, screen);
    const texts = (typed._tag === "commands" ? typed.commands : []).flatMap((command) =>
      command._tag === "type" ? [command.text] : [],
    );
    assert.strictEqual(texts.join(""), long);
    assert.isTrue(texts.every((text) => text.isWellFormed()));
  });

  it("replaces a field with the system's own shortcut, and empties one given no text", () => {
    const field = { ...click };
    assert.deepStrictEqual(commandsIn("fill 10,20 : Ana"), [
      field,
      { _tag: "key", held: ["ctrl"], key: "a" },
      { _tag: "type", text: "Ana" },
    ]);
    assert.deepStrictEqual(commandsIn("fill 10,20 :", { ...screen, system: "macos" }), [
      field,
      { _tag: "key", held: ["meta"], key: "a" },
      { _tag: "key", held: [], key: "delete" },
    ]);
  });

  it("reads keys by name, by sign and by the other names models give them", () => {
    assert.deepStrictEqual(commandsIn("key Control+Return"), [
      { _tag: "key", held: ["ctrl"], key: "enter" },
    ]);
    assert.deepStrictEqual(commandsIn("key /"), [{ _tag: "key", held: [], key: "/" }]);
    // Named after a colon, as a click is.
    assert.deepStrictEqual(commandsIn("key ctrl+s : Save"), [
      { _tag: "key", held: ["ctrl"], key: "s" },
    ]);
    assert.strictEqual(commandsIn("key hyper+x"), "unread");
  });

  it("tells a command it cannot read from words that are none", () => {
    assert.strictEqual(commandsIn("click the button"), "unread");
    assert.strictEqual(commandsIn("scroll down 99 10,20"), "unread");
    assert.strictEqual(commandsIn("I will open the menu."), "nothing");
    assert.strictEqual(commandsIn("```"), "nothing");
    assert.strictEqual(commandsIn(""), "nothing");
  });
});

describe("a reply still being written", () => {
  it("cuts its lines wherever its pieces break", () => {
    const cutter = lineCutter();
    assert.deepStrictEqual(cutter.take("doing : Op"), []);
    assert.strictEqual(cutter.unfinished(), "doing : Op");
    assert.deepStrictEqual(cutter.take("ening\nclick 1,2\nsa"), ["doing : Opening", "click 1,2"]);
    assert.deepStrictEqual(cutter.take("y : hi"), []);
    assert.strictEqual(cutter.end(), "say : hi");
    assert.strictEqual(cutter.end(), "");
  });

  it("shows the words so far of what speaks, a box's frame, and nothing else", () => {
    assert.deepStrictEqual(soFar("say : It is he", screen), { _tag: "words", text: "It is he" });
    assert.deepStrictEqual(soFar("box 10, 20 90,60 : He", screen), {
      _tag: "frame",
      area: { from: { x: 10, y: 20 }, to: { x: 90, y: 60 } },
    });
    for (const line of ["say :", "type : secret", "box 10,20 90,6", "box 9999,1 9,9 : He"]) {
      assert.isNull(soFar(line, screen), line);
    }
  });
});
