// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { FIRST_MESSAGE_WAIT_MS } from "@j3-bots/client-runtime/presentation";
import type { Bot, EngineStatus, Entry } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { Composer } from "../components/Composer";
import { SAMPLE_NOW, sampleTeam } from "../gallery/sample";
import type { ConversationView } from "./data";
import { useFirstMessage } from "./firstMessage";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const team = sampleTeam(SAMPLE_NOW);
const engine: EngineStatus = team.engine;
/** A new bot, its hello still to come. */
const fresh: Bot = { ...team.bots.moss, opening: true, state: { _tag: "idle" } };
const writing = (since: DateTime.Utc): Bot => ({
  ...fresh,
  state: { _tag: "thinking", since, stalled: false, typing: true, retrying: false },
});
const hello = ((): Entry => {
  const found = Object.values(team.entries)
    .flat()
    .find((entry) => entry._tag === "message");
  if (found === undefined) throw new Error("The sample has no message");
  return found;
})();
const view = (items: ReadonlyArray<Entry>): ConversationView => ({
  phase: "ready",
  items,
  hasOlder: false,
  loadingOlder: false,
});

/** The composer of a bot's conversation, as the shell gives it the bot's first message. */
function Harness({ bot, shown }: { bot: Bot; shown: ConversationView }) {
  const [value, setValue] = useState(told.initial);
  const { paused } = useFirstMessage(bot, shown, engine);
  return (
    <Composer
      draftKey="draft"
      recipient={bot.profile.name}
      value={value}
      onValueChange={setValue}
      onSend={() => told.sent.push(value)}
      paused={paused}
    />
  );
}

let told: { initial: string; sent: Array<string> };
let root: Root;
let container: HTMLElement;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
  told = { initial: "", sent: [] };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
});

const show = (bot: Bot, items: ReadonlyArray<Entry> = []) =>
  act(() => root.render(<Harness bot={bot} shown={view(items)} />));
const field = () => {
  const found = container.querySelector<HTMLElement>("[data-composer]");
  if (found === null) throw new Error("No composer field");
  return found;
};
const paused = () => container.querySelector("[data-paused]") !== null;
const shownText = () => container.textContent ?? "";
const pressEnter = () =>
  act(() => {
    field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });

describe("the composer while a new bot writes its first message", () => {
  it("is muted and takes nothing, saying the bot is writing, from the moment it gets ready", () => {
    show(fresh);

    expect(paused()).toBe(true);
    expect(field().getAttribute("aria-readonly")).toBe("true");
    expect(shownText()).toContain("Moss is writing…");
    expect(shownText()).not.toContain("Message Moss");
  });

  it("takes messages again the moment the first message lands, with the draft written before", () => {
    told.initial = "Can you check my calendar?";
    show(writing(SAMPLE_NOW));
    expect(paused()).toBe(true);
    pressEnter();
    expect(told.sent).toEqual([]);
    // The draft stays, and the composer still says why it waits, over it.
    expect(shownText()).toContain("Can you check my calendar?");
    expect(shownText()).toContain("Moss is writing…");

    show(writing(SAMPLE_NOW), [hello]);

    expect(paused()).toBe(false);
    expect(field().hasAttribute("aria-readonly")).toBe(false);
    expect(shownText()).not.toContain("Moss is writing…");
    pressEnter();
    expect(told.sent).toEqual(["Can you check my calendar?"]);
  });

  it("takes messages again at once when the first turn fails", () => {
    show(writing(SAMPLE_NOW));
    expect(paused()).toBe(true);

    show({ ...fresh, state: { _tag: "blocked", failure: "provider-error", retryAt: null } });

    expect(paused()).toBe(false);
  });

  it("takes messages again when the first turn stops without a word", () => {
    show(writing(SAMPLE_NOW));
    expect(paused()).toBe(true);

    show({ ...fresh, opening: false });

    expect(paused()).toBe(false);
  });

  it("never waits longer than a turn takes to show as stalled", () => {
    vi.useFakeTimers({ now: DateTime.toEpochMillis(SAMPLE_NOW) });
    show(writing(SAMPLE_NOW));
    act(() => vi.advanceTimersByTime(FIRST_MESSAGE_WAIT_MS - 1_000));
    expect(paused()).toBe(true);

    act(() => vi.advanceTimersByTime(1_000));

    expect(paused()).toBe(false);
    expect(field().hasAttribute("aria-readonly")).toBe(false);
  });

  it("waits for nothing while the bot's hello waits for its AI: what the operator writes goes after it", () => {
    act(() =>
      root.render(
        <HeldHarness
          bot={fresh}
          held={{
            ...engine,
            providers: engine.providers.map((provider) => ({
              ...provider,
              status: { _tag: "sign-in-required", command: "j3-bots provider connect" },
            })),
          }}
        />,
      ),
    );

    expect(paused()).toBe(false);
  });
});

/** The composer of a conversation whose engine reports `held`. */
function HeldHarness({ bot, held }: { bot: Bot; held: EngineStatus }) {
  const { paused } = useFirstMessage(bot, view([]), held);
  return (
    <Composer
      draftKey="draft"
      recipient={bot.profile.name}
      value=""
      onValueChange={() => {}}
      onSend={() => {}}
      paused={paused}
    />
  );
}
