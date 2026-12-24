// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotId } from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { SAMPLE_NOW, sampleTeam } from "../gallery/sample";
import { foundBots, inHeldOrder, listedBots, stripFaces } from "./bots";

const [sample] = listedBots(sampleTeam(SAMPLE_NOW).roster, null, null);
const botsNamed = (...names: ReadonlyArray<string>) =>
  sample === undefined
    ? []
    : names.map((name) => ({ ...sample, bot: { ...sample.bot, id: BotId.make(name) } }));
const idsOf = (bots: ReturnType<typeof listedBots>) => bots.map(({ bot }) => String(bot.id));

describe("the strip of bots", () => {
  it("keeps its order while the list's changes, without those gone and with the new ones last", () => {
    const held = botsNamed("a", "b", "c").map(({ bot }) => bot.id);
    expect(idsOf(inHeldOrder(held, botsNamed("d", "c", "a")))).toEqual(["a", "c", "d"]);
  });

  it("keeps what a search finds in that order too, hidden ones last, whoever wrote last", () => {
    const opened = botsNamed("a", "b", "hidden", "hidden-too");
    const now = opened.map((item) =>
      ["b", "hidden-too"].includes(item.bot.id) ? { ...item, lastActivityAt: SAMPLE_NOW } : item,
    );
    const found = foundBots(now, sample?.bot.profile.name ?? "", opened.slice(0, 2), opened);
    expect(idsOf(found)).toEqual(["a", "b", "hidden", "hidden-too"]);
  });

  it("always shows the bot talked to, also where not every face fits", () => {
    const seven = botsNamed("a", "b", "c", "d", "e", "f", "g");
    expect(stripFaces(seven, BotId.make("g"), 7)).toEqual({ faces: seven, more: false });
    const nine = botsNamed("a", "b", "c", "d", "e", "f", "g", "h", "i");
    const { faces, more } = stripFaces(nine, BotId.make("h"), 7);
    expect(idsOf(faces)).toEqual(["a", "b", "c", "d", "e", "h"]);
    expect(more).toBe(true);
    const first = stripFaces(nine, BotId.make("b"), 7);
    expect(idsOf(first.faces)).toEqual(["a", "b", "c", "d", "e", "f"]);
    // Room for one face and the button: that one is the bot talked to.
    expect(idsOf(stripFaces(nine, BotId.make("h"), 2).faces)).toEqual(["h"]);
  });
});
