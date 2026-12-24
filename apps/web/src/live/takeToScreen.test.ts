// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Draft, targetKey } from "@j3-bots/client-runtime";
import type { AppTarget } from "@j3-bots/contracts";
import type { ScreenAsks } from "@j3-bots/desktop-bridge/screen";
import { expect, it } from "vite-plus/test";
import { ids } from "../gallery/sample";
import { takeToScreen } from "./takeToScreen";

const target = { _tag: "conversation", botId: ids.wren } as const;
const blank: Draft = { text: "", mentions: [], quotes: [], pages: [], files: [], sending: false };

/** A draft of `text`, and a screen that answers when the test does. */
function composing(text: string) {
  let draft: Draft = { ...blank, text };
  const asked: Array<ScreenAsks | null> = [];
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const setDraftText = (_target: AppTarget, next: string) => {
    draft = { ...draft, text: next };
  };
  const drafts = {
    get: () => new Map([[targetKey(target), draft]]),
    subscribe: () => () => {},
  };
  takeToScreen({ drafts, setDraftText }, (_botId, asks) => {
    asked.push(asks);
    return promise;
  })(ids.wren);
  return {
    asked,
    write: (next: string) => setDraftText(target, next),
    text: () => draft.text,
    answer: async (taken: boolean) => {
      resolve(taken);
      await promise;
    },
  };
}

it("hands over what is written, which goes only once the bot began on it", async () => {
  const taken = composing(" Open the orders ");
  expect(taken.asked).toEqual([{ text: "Open the orders", offer: null }]);
  expect(taken.text()).toBe(" Open the orders ");
  await taken.answer(true);
  expect(taken.text()).toBe("");

  const refused = composing("Open the orders");
  await refused.answer(false);
  expect(refused.text()).toBe("Open the orders");
});

it("keeps what was written since, and what is too long to be a request", async () => {
  const edited = composing("Open the orders");
  edited.write("Open the orders of May");
  await edited.answer(true);
  expect(edited.text()).toBe("Open the orders of May");

  const long = composing("word ".repeat(1_000));
  expect(long.asked).toEqual([null]);
});
