// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { Dialog } from "@base-ui/react/dialog";
import { BotId, EntryId, EntryOrder, type EntryTarget } from "@j3-bots/contracts";
import { act, type ReactNode, useState } from "react";
import type { Root } from "react-dom/client";
import { createTestRoot } from "../app/testRoot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ids } from "../gallery/sample";
import { Toast } from "../components/Toast";
import { sampleCardIntents, useSampleSource } from "../gallery/sampleSource";
import { listedBots } from "./bots";
import { QuickAccess } from "./QuickAccess";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// The stored preferences follow the system's theme, which a page reads off `window` as it loads.
vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));
// Nothing travels: it is in place at once, and its way out ends with the fade the test ends.
vi.mock("../lib/motion", () => ({ reducedMotion: () => true, play: () => null }));

interface Told {
  readonly closed: Array<true>;
  readonly left: Array<true>;
  /** What it said is on screen, each time it said so. */
  readonly onScreen: Array<EntryTarget | null>;
  readonly attached: Array<{ readonly target: EntryTarget; readonly names: ReadonlyArray<string> }>;
}

/**
 * Quick access on the sample team, first on one bot of it, telling `told` what it asks for.
 * `suggesting`: at rest, its last message suggests a reply. `over`:
 * what the page shows over the card, with its toast in the card as the live page has it.
 */
function Harness({
  shown,
  asked,
  told,
  suggesting = false,
  over = null,
  many = false,
}: {
  shown: boolean;
  asked: number;
  told: Told;
  suggesting?: boolean;
  over?: ReactNode;
  /** More bots than the strip has room for. */
  many?: boolean;
}) {
  const source = useSampleSource();
  const [chosenId, setChosen] = useState<BotId>(ids.wren);
  const team = listedBots(source.data.roster ?? [], null, null);
  const listed = many
    ? [
        ...team,
        ...team.map((item) => ({
          ...item,
          bot: { ...item.bot, id: BotId.make(`${item.bot.id}-more`) },
        })),
      ]
    : team;
  const row = listed.find((item) => item.bot.id === chosenId);
  if (row === undefined) return null;
  const view = source.data.conversation({ _tag: "conversation", botId: row.bot.id });
  const said = view.items.findLast((item) => item._tag === "message" && item.author._tag === "bot");
  const suggests =
    suggesting && said?._tag === "message"
      ? [
          {
            ...said,
            id: EntryId.make("suggesting"),
            order: EntryOrder.make((row.lastEntry?.order ?? said.order) + 1),
            suggestedReply: "Sounds good",
          },
        ]
      : [];
  const bot = suggesting ? { ...row.bot, state: { _tag: "idle" } as const } : row.bot;
  const data = {
    ...source.data,
    connectionLine: null,
    conversation: () => ({ ...view, items: [...view.items, ...suggests] }),
  };
  return (
    <>
      <QuickAccess
        overlay={<Toast notice={null} onDone={() => {}} />}
        bots={listed}
        chosen={{ ...row, bot }}
        onChoose={setChosen}
        data={data}
        intents={{
          ...source.intents,
          botApps: { ...source.intents.botApps, show: () => {} },
          openBotSettings: () => {},
          attachFiles: (target, files) =>
            told.attached.push({ target, names: files.map((file) => file.name) }),
          setShown: (target) => told.onScreen.push(target),
        }}
        card={sampleCardIntents(source)}
        solid={false}
        shown={shown}
        asked={asked}
        onOpenConversation={() => {}}
        onOpenPair={() => {}}
        onOpenRoom={() => {}}
        onClose={() => told.closed.push(true)}
        onLeft={() => told.left.push(true)}
      />
      {over}
    </>
  );
}

let root: Root;
let container: HTMLElement;
let told: Told;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
  told = { closed: [], left: [], attached: [], onScreen: [] };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
});

const show = (shown: boolean, asked: number) =>
  act(() => root.render(<Harness shown={shown} asked={asked} told={told} />));
const region = () => {
  const found = container.querySelector<HTMLElement>("[role=region]");
  if (found === null) throw new Error("No quick access on the page");
  return found;
};
const composer = () => container.querySelector<HTMLElement>("[data-composer]");
const note = () => new File(["note"], "note.txt", { type: "text/plain" });
/** A drop or a paste of `files`, as the browser hands one over. */
const carrying = (type: "drop" | "paste", files: ReadonlyArray<File>) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const carried = { files, types: ["Files"] };
  Object.defineProperty(event, type === "drop" ? "dataTransfer" : "clipboardData", {
    value: carried,
  });
  return event;
};

describe("quick access", () => {
  it("has the cursor in the composer as it opens, and again each time it is asked for", () => {
    show(true, 1);
    expect(composer()).not.toBeNull();
    expect(document.activeElement).toBe(composer());

    container.querySelector<HTMLElement>("button[aria-keyshortcuts=Escape]")?.focus();
    expect(document.activeElement).not.toBe(composer());
    show(true, 2);
    expect(document.activeElement).toBe(composer());
  });

  it("talks to the bot chosen by its face or the keys, in place, with the cursor in the composer", () => {
    show(true, 1);
    const tab = () => container.querySelector<HTMLElement>("[role=tab][aria-selected=true]");
    const others = [...container.querySelectorAll<HTMLElement>("[role=tab][aria-selected=false]")];
    const card = region();
    const other = others[0];
    act(() => {
      other?.focus();
      other?.click();
    });
    expect(tab()).toBe(other);
    expect(told.onScreen.at(-1)).not.toEqual({ _tag: "conversation", botId: ids.wren });
    expect(document.activeElement).toBe(composer());
    // The card itself is the one that came in: only what it holds is another bot's.
    expect(region()).toBe(card);

    const press = (key: string) =>
      act(() => {
        composer()?.dispatchEvent(
          new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true }),
        );
      });
    press("ArrowUp");
    expect(tab()).not.toBe(other);
    press("ArrowDown");
    expect(tab()).toBe(other);
    expect(document.activeElement).toBe(composer());
  });

  it("leaves the cursor where the person put it while the list of every bot was closing", async () => {
    act(() => root.render(<Harness shown asked={1} told={told} many />));
    const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    const list = () => document.querySelector<HTMLElement>("input[type=search]");
    const button = container.querySelector<HTMLElement>('button[aria-label="All bots"]');
    act(() => button?.click());
    await settled();
    expect(document.activeElement).toBe(list());

    act(() => {
      list()?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      composer()?.focus();
    });
    await settled();
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(composer());
  });

  it("takes no keys and no focus while it does not show", () => {
    show(false, 0);
    expect(region().inert).toBe(true);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(told.closed).toHaveLength(0);
  });

  it("closes on Escape, unless something on it took the key", () => {
    show(true, 1);
    const taken = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    taken.preventDefault();
    act(() => {
      window.dispatchEvent(taken);
    });
    expect(told.closed).toHaveLength(0);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(told.closed).toHaveLength(1);
  });

  it("has the conversation on screen only while it shows with nothing over it", async () => {
    const withOver = (over: ReactNode) =>
      act(async () => {
        root.render(<Harness shown asked={1} told={told} over={over} />);
        // The dialog marks what it covers once it has opened.
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    await withOver(null);
    expect(told.onScreen.at(-1)).toEqual({ _tag: "conversation", botId: ids.wren });
    // A dialog over the card, as the image opened from it is, with the page's toast in the card.
    await withOver(
      <Dialog.Root open>
        <Dialog.Portal>
          <Dialog.Popup>
            <Dialog.Title>An image</Dialog.Title>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>,
    );
    expect(told.onScreen.at(-1)).toBeNull();
    await withOver(null);
    expect(told.onScreen.at(-1)).toEqual({ _tag: "conversation", botId: ids.wren });
    show(false, 1);
    expect(told.onScreen.at(-1)).toBeNull();
  });

  it("closes on one Escape in the composer though a suggested reply is on offer, which stays", () => {
    act(() => root.render(<Harness shown asked={1} told={told} suggesting />));
    const use = () => container.querySelector('button[aria-label="Use the suggested reply"]');
    expect(use()).not.toBeNull();
    act(() => {
      composer()?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(told.closed).toHaveLength(1);
    expect(use()).not.toBeNull();
  });

  it("says it has left only once it is out of sight", () => {
    show(true, 1);
    show(false, 1);
    expect(told.left).toHaveLength(0);
    act(() => {
      region().dispatchEvent(new Event("animationend", { bubbles: true }));
    });
    expect(told.left).toHaveLength(1);
  });

  it.each(["before", "after"])(
    "has left at once where the window goes out of sight %s the page hears it is to leave",
    (order) => {
      let hidden = false;
      const visibility = vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
      const hide = () =>
        act(() => {
          hidden = true;
          document.dispatchEvent(new Event("visibilitychange"));
        });
      show(true, 1);
      if (order === "before") hide();
      expect(told.left).toHaveLength(0);
      show(false, 1);
      if (order === "after") hide();
      expect(told.left).toHaveLength(1);
      visibility.mockRestore();
    },
  );

  it("attaches a file dropped on the card or pasted on it, to the bot's conversation", () => {
    show(true, 1);
    const card = container.querySelector("header");
    act(() => {
      card?.dispatchEvent(carrying("drop", [note()]));
    });
    act(() => {
      window.dispatchEvent(carrying("paste", [note()]));
    });
    expect(told.attached).toEqual([
      { target: { _tag: "conversation", botId: ids.wren }, names: ["note.txt"] },
      { target: { _tag: "conversation", botId: ids.wren }, names: ["note.txt"] },
    ]);
  });

  it("takes a file dropped beside the card nowhere", () => {
    show(true, 1);
    const drop = carrying("drop", [note()]);
    act(() => {
      region().dispatchEvent(drop);
    });
    expect(drop.defaultPrevented).toBe(true);
    expect(told.attached).toHaveLength(0);
  });
});
