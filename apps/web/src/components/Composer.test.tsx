// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { EntryId } from "@j3-bots/contracts";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createTestRoot } from "../app/testRoot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { fieldSelection, fieldText, selectInField } from "./ChipField";
import { Composer } from "./Composer";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const SUGGESTED = "Yes, move it";

let root: Root;
let container: HTMLElement;
let sent: number;

function Harness() {
  const [value, setValue] = useState("");
  return (
    <Composer
      draftKey="draft"
      recipient="Wren"
      value={value}
      onValueChange={setValue}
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

/** The composer, empty and in focus, on a device touched (`coarse`) or pointed at. */
const render = (coarse: boolean) => {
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
  act(() => field().focus());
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
    expect(sent).toBe(0);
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
