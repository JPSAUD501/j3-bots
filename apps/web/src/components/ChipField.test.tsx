// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { FILE_MARK, QUOTE_MARK } from "@j3-bots/client-runtime/presentation";
import { act, createRef, StrictMode } from "react";
import type { Root } from "react-dom/client";
import { createTestRoot } from "../app/testRoot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ChipField, type FieldChange, fieldText, selectInField } from "./ChipField";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let root: Root;
let container: HTMLElement;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
});

const Q = QUOTE_MARK;
const M = FILE_MARK;

/** A field holding a passage's chip and a file's, as a composer draws a draft's. */
const draw = (value: string, onChange: (change: FieldChange) => void) => {
  const ref = createRef<HTMLDivElement>();
  act(() =>
    root.render(
      // As the app renders: its effects run twice on mount.
      <StrictMode>
        <ChipField
          ref={ref}
          draftKey="draft"
          value={value}
          chips={[
            { key: "quote:a", mark: Q, content: <b>voltarem</b>, copy: "“voltarem”" },
            { key: "file:b", content: <i>notes.txt</i> },
          ]}
          readOnly={false}
          placeholder=""
          onChange={onChange}
        />
      </StrictMode>,
    ),
  );
  const field = ref.current;
  if (field === null) throw new Error("No field");
  return field;
};

describe("a field's chips (decision 0118)", () => {
  it("draws each mark as its own chip, in order, and reads the text back with its marks", () => {
    const value = `vou fazer isso ${Q} com ${M}`;
    const field = draw(value, () => {});
    const chips = [...field.querySelectorAll("[data-chip]")];
    expect(chips.map((chip) => chip.getAttribute("data-chip"))).toEqual(["quote:a", "file:b"]);
    // Drawn with their content from the start, as a restored draft's are.
    expect(chips.map((chip) => chip.textContent)).toEqual(["voltarem", "notes.txt"]);
    expect(fieldText(field)).toBe(value);
  });

  it("tells an edit that deleted a passage's chip whole, by the chips that still stand", () => {
    const onChange = vi.fn<(change: FieldChange) => void>();
    const field = draw(`isso ${Q} e ${M}`, onChange);
    act(() => {
      field.querySelector('[data-chip="quote:a"]')?.remove();
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0]?.[0]).toMatchObject({ text: `isso  e ${M}`, order: ["file:b"] });
  });

  it("copies a passage's chip as its words, and a file's as nothing", () => {
    const field = draw(`isso ${Q} e ${M}`, () => {});
    field.focus();
    selectInField(field, 0, fieldText(field).length);
    const clipboardData = new DataTransfer();
    act(() => {
      field.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData }));
    });
    expect(clipboardData.getData("text/plain")).toBe("isso “voltarem” e ");
  });
});
