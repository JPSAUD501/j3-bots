// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import type { QuickSend, QuickSendResult } from "@j3-bots/client-runtime/react";
import { type BotId, EntryId, NotFound } from "@j3-bots/contracts";
import { cardTiming } from "@j3-bots/design-tokens";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createTestRoot } from "../app/testRoot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { RosterProvider } from "../app/context";
import { ids, SAMPLE_NOW, sampleTeam } from "../gallery/sample";
import { type BotCardIntents, BotCardProvider, cardFace, useBotCard } from "./BotCard";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// The stored preferences follow the system's theme, which a page reads off `window` as it loads.
vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));

const team = sampleTeam(SAMPLE_NOW);

interface Told {
  readonly talk: Array<BotId>;
  readonly sent: Array<Parameters<QuickSend>[0]>;
}

/**
 * Wren's and Atlas's rows, as the roster has them: the row takes focus, its
 * face opens the card under the pointer; and a field and a button elsewhere.
 */
function Page({ intents }: { intents: BotCardIntents }) {
  return (
    <RosterProvider roster={team.roster} engine={team.engine}>
      <BotCardProvider intents={intents}>
        <Name botId={ids.wren} name="Wren" />
        <Name botId={ids.atlas} name="Atlas" />
        <input aria-label="Elsewhere" />
        <button type="button">After</button>
      </BotCardProvider>
    </RosterProvider>
  );
}

function Name({ botId, name }: { botId: BotId; name: string }) {
  const card = useBotCard(botId);
  return (
    <button type="button" {...card.focus}>
      <span {...card.hover} {...cardFace}>
        {name}
      </span>
    </button>
  );
}

let root: Root;
let container: HTMLElement;
let told: Told;
let answer: (input: Parameters<QuickSend>[0]) => Promise<QuickSendResult>;

beforeEach(() => {
  vi.useFakeTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
  told = { talk: [], sent: [] };
  answer = () => Promise.resolve({ _tag: "done", value: EntryId.make("quick") });
  const intents: BotCardIntents = {
    talk: (botId) => told.talk.push(botId),
    startRoom: () => {},
    openRoutines: () => {},
    openDetails: () => {},
    send: (input) => {
      told.sent.push(input);
      return answer(input);
    },
    routines: () => [],
    showing: () => {},
  };
  act(() => root.render(<Page intents={intents} />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
  vi.useRealTimers();
});

const named = (name: string) => {
  const found = [...container.querySelectorAll("button")].find((b) => b.textContent === name);
  if (found === undefined) throw new Error(`No ${name} on the page`);
  return found;
};
const wren = () => named("Wren");
/** The face in a bot's row, which the pointer opens its card from. */
const faceIn = (row: HTMLElement) => {
  const found = row.querySelector("[data-card-face]");
  if (found === null) throw new Error("No face in the row");
  return found;
};
const elsewhere = () => {
  const found = container.querySelector<HTMLInputElement>("input[aria-label=Elsewhere]");
  if (found === null) throw new Error("No field elsewhere on the page");
  return found;
};
const popup = () => document.querySelector<HTMLElement>("[data-bot-card]");
const isOpen = () => popup()?.hasAttribute("data-open") === true;
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const pointer = (
  type: "pointerover" | "pointerout" | "pointermove" | "pointerdown",
  target: Element,
  at: { readonly clientX: number; readonly clientY: number } = { clientX: 0, clientY: 0 },
  buttons = 0,
) =>
  act(() => {
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, pointerType: "mouse", buttons, ...at }),
    );
  });
const key = (target: Element, init: KeyboardEventInit) =>
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );
  });
const openByHover = () => {
  pointer("pointerover", faceIn(wren()));
  wait(cardTiming.rest);
};

describe("a bot's card", () => {
  it("opens once the pointer rests on the bot, and goes once it has left both", () => {
    pointer("pointerover", faceIn(wren()));
    wait(cardTiming.rest - 1);
    expect(isOpen()).toBe(false);
    wait(1);
    expect(isOpen()).toBe(true);
    expect(popup()?.textContent).toContain("Writing");

    // From the bot onto the card, it stays.
    pointer("pointerout", faceIn(wren()));
    const card = popup();
    if (card === null) throw new Error("No card");
    pointer("pointerover", card);
    wait(cardTiming.close);
    expect(isOpen()).toBe(true);

    pointer("pointerout", card);
    wait(cardTiming.close - 1);
    expect(isOpen()).toBe(true);
    wait(1);
    expect(isOpen()).toBe(false);
  });

  it("counts the rest from when the pointer stops, not from when it came", () => {
    pointer("pointerover", faceIn(wren()));
    wait(cardTiming.rest - 100);
    // Still moving: the rest starts again.
    pointer("pointermove", faceIn(wren()), { clientX: 20, clientY: 0 });
    wait(cardTiming.rest - 100);
    expect(isOpen()).toBe(false);
    // A hand's drift is no move.
    pointer("pointermove", faceIn(wren()), { clientX: 22, clientY: 1 });
    wait(100);
    expect(isOpen()).toBe(true);
  });

  it("opens nothing as the pointer sweeps across faces; with a card open, a neighbour's comes sooner", () => {
    pointer("pointerover", faceIn(wren()));
    wait(cardTiming.rest / 2);
    pointer("pointerout", faceIn(wren()));
    pointer("pointerover", faceIn(named("Atlas")));
    wait(cardTiming.rest / 2);
    pointer("pointerout", faceIn(named("Atlas")));
    wait(cardTiming.rest);
    expect(isOpen()).toBe(false);

    openByHover();
    expect(popup()?.textContent).toContain("Wren");
    pointer("pointerout", faceIn(wren()));
    pointer("pointerover", faceIn(named("Atlas")));
    wait(cardTiming.switch);
    expect(isOpen()).toBe(true);
    expect(popup()?.textContent).toContain("Atlas");
  });

  it("keeps out of the way of a held button: a press, or a drag passing over faces", () => {
    pointer("pointerover", faceIn(wren()));
    wait(cardTiming.rest / 2);
    pointer("pointerdown", faceIn(wren()), { clientX: 0, clientY: 0 }, 1);
    wait(cardTiming.rest);
    expect(isOpen()).toBe(false);

    // Dragged across another bot, the pointer resting on it while held.
    pointer("pointerout", faceIn(wren()));
    pointer("pointerover", faceIn(named("Atlas")), { clientX: 0, clientY: 0 }, 1);
    wait(cardTiming.rest);
    expect(isOpen()).toBe(false);

    // A card already open goes as the held pointer moves on its face.
    pointer("pointerout", faceIn(named("Atlas")));
    openByHover();
    expect(isOpen()).toBe(true);
    pointer("pointermove", faceIn(wren()), { clientX: 30, clientY: 0 }, 1);
    expect(isOpen()).toBe(false);
  });

  it("opens on keyboard focus without taking it; Tab enters it, Escape closes it and gives focus back", () => {
    act(() => wren().focus());
    wait(cardTiming.focus);
    expect(isOpen()).toBe(true);
    expect(document.activeElement).toBe(wren());

    key(wren(), { key: "Tab" });
    const card = popup();
    expect(card?.contains(document.activeElement)).toBe(true);

    if (document.activeElement === null) throw new Error("Nothing has focus");
    key(document.activeElement, { key: "Escape" });
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(wren());
    // Focus that came back from the card opens it no more.
    wait(cardTiming.focus * 2);
    expect(isOpen()).toBe(false);
  });

  it("gives focus back to the bot's row on Escape, though the pointer opened it from the face", () => {
    openByHover();
    const field = document.querySelector<HTMLInputElement>("[data-bot-card] input");
    if (field === null) throw new Error("No quick message field");
    act(() => field.focus());
    key(field, { key: "Escape" });
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(wren());
  });

  it("makes way for typing elsewhere: a card on its way does not come, one the pointer opened goes", () => {
    pointer("pointerover", faceIn(wren()));
    wait(cardTiming.rest / 2);
    key(elsewhere(), { key: "a" });
    wait(cardTiming.rest);
    expect(isOpen()).toBe(false);

    pointer("pointerout", faceIn(wren()));
    openByHover();
    expect(isOpen()).toBe(true);
    // A modifier alone is not typing.
    key(elsewhere(), { key: "Shift" });
    expect(isOpen()).toBe(true);
    key(elsewhere(), { key: "a" });
    expect(isOpen()).toBe(false);

    // The mouse nudged as the operator types brings it back no more; leaving and coming back does.
    pointer("pointermove", faceIn(wren()), { clientX: 20, clientY: 20 });
    wait(cardTiming.rest);
    expect(isOpen()).toBe(false);
    pointer("pointerout", faceIn(wren()));
    openByHover();
    expect(isOpen()).toBe(true);
  });

  it("sends a quick message to the bot's conversation without opening it, and says so", async () => {
    openByHover();
    const field = document.querySelector<HTMLInputElement>(
      "[data-bot-card] input[aria-label='Quick message to Wren']",
    );
    if (field === null) throw new Error("No quick message field");
    act(() => {
      // As typing does: React hears the value through the input event.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        "  Can you send the draft?  ",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      field.form?.requestSubmit();
    });

    expect(told.sent).toEqual([
      { target: { _tag: "conversation", botId: ids.wren }, text: "Can you send the draft?" },
    ]);
    expect(told.talk).toEqual([]);
    expect(field.value).toBe("");
    expect(popup()?.textContent).toContain("Sent to Wren.");
  });

  it("stays on its bot while the operator works in it, the pointer resting on another bot", () => {
    openByHover();
    const field = document.querySelector<HTMLInputElement>("[data-bot-card] input");
    if (field === null) throw new Error("No quick message field");
    act(() => field.focus());
    pointer("pointerout", faceIn(wren()));
    pointer("pointerover", faceIn(named("Atlas")));
    wait(cardTiming.rest);
    expect(popup()?.textContent).toContain("Wren");
    expect(popup()?.textContent).not.toContain("Atlas");
    expect(document.activeElement).toBe(field);
  });

  it("says when the bot is gone and what was typed broke a limit, giving the text back", async () => {
    openByHover();
    const field = document.querySelector<HTMLInputElement>("[data-bot-card] input");
    if (field === null) throw new Error("No quick message field");
    const type = (text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          field,
          text,
        );
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });

    answer = () =>
      Promise.resolve({
        _tag: "failed",
        failure: { _tag: "refused", error: new NotFound({ resource: "bot" }) },
      });
    type("Still there?");
    await act(async () => field.form?.requestSubmit());
    expect(popup()?.textContent).toContain("Wren is no longer here.");

    answer = () => Promise.resolve({ _tag: "invalid", problem: "too-long" });
    type("A very long message");
    await act(async () => field.form?.requestSubmit());
    expect(field.value).toBe("A very long message");
  });
});
