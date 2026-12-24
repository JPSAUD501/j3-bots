// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { BotId, EntryId } from "@j3-bots/contracts";
import type { DraftMention } from "@j3-bots/client-runtime";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createTestRoot } from "../app/testRoot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fieldSelection, fieldText, selectInField } from "./ChipField";
import { Composer } from "./Composer";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const SUGGESTED = "Yes, @Ada can move it";
const ADA = BotId.make("ada");

let root: Root;
let container: HTMLElement;
let sent: number;
let mentioned: ReadonlyArray<DraftMention>;

function Harness() {
  const [value, setValue] = useState("");
  return (
    <Composer
      draftKey="draft"
      recipient="Wren"
      value={value}
      onValueChange={(text, mentions) => {
        setValue(text);
        mentioned = mentions;
      }}
      mentionable={{
        candidates: [
          {
            _tag: "bot",
            id: ADA,
            name: "Ada",
            title: "",
            avatar: { shape: "round", color: "blue" },
          },
        ],
        everyone: true,
      }}
      onSend={() => {
        sent += 1;
      }}
      suggestion={{ text: SUGGESTED, after: EntryId.make("answer") }}
    />
  );
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
  sent = 0;
  mentioned = [];
  // happy-dom writes nothing by command: the field then draws the text itself.
  Object.assign(document, { execCommand: () => false });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
});

const field = () => {
  const found = container.querySelector<HTMLElement>("[data-composer]");
  if (found === null) throw new Error("No composer field");
  return found;
};

/** The composer, empty and, unless told, in focus, on a device touched (`coarse`) or pointed at. */
const render = (coarse: boolean, focused = true) => {
  const real = window.matchMedia.bind(window);
  vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    real(
      query === "(pointer: coarse)" && coarse
        ? "all"
        : query === "(pointer: coarse)"
          ? "not all"
          : query,
    ),
  );
  act(() => root.render(<Harness />));
  if (focused) act(() => field().focus());
};

/** Touches the key at the end of the suggestion, as a finger does. */
const touchKey = () => {
  const key = container.querySelector<HTMLElement>("[aria-label='Use the suggested reply']");
  if (key === null) throw new Error("No suggestion key");
  act(() => {
    key.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch" }),
    );
    key.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
};

/** Types `text` as the browser does: it is in the field when the field hears of it. */
const type = (text: string) =>
  act(() => {
    field().textContent = text;
    selectInField(field(), text.length);
    field().dispatchEvent(
      new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }),
    );
  });

describe("a suggested reply in the composer", () => {
  it("becomes the draft with one space where the screen is touched, the caret after it", () => {
    render(true);
    type(" ");
    expect(fieldText(field())).toBe(SUGGESTED);
    expect(fieldSelection(field())).toEqual([SUGGESTED.length, SUGGESTED.length]);
    // The name in it is a mention, as if picked, so in a room it asks only that member.
    expect(mentioned).toEqual([{ _tag: "bot", botId: ADA, label: "Ada", position: 5 }]);
    expect(sent).toBe(0);
  });

  it("opens the keyboard with a first touch on its key, and is taken with the next", () => {
    render(true, false);
    touchKey();
    expect(document.activeElement).toBe(field());
    expect(fieldText(field())).toBe("");
    touchKey();
    expect(fieldText(field())).toBe(SUGGESTED);
  });

  it("leaves a space typed on a keyboard as a space, and is taken with Tab", () => {
    render(false);
    type(" ");
    expect(fieldText(field())).toBe(" ");
    type("");
    act(() => {
      field().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
      );
    });
    expect(fieldText(field())).toBe(SUGGESTED);
    expect(sent).toBe(0);
  });
});
