// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { WebContents } from "electron";
import type { WritingDirection } from "./contextMenu.ts";
import { ISOLATED_WORLD } from "./worlds.ts";

// The way the text of the field the person is in runs, which a field's menu
// sets on a Mac, as Chrome's Writing Direction does there: by the field's
// `dir`, read and written in a world apart from the page's.

/**
 * The field the person is in, where its text's way is set: a text field
 * itself, or the editable element that holds the selection.
 */
const FIELD = `(() => {
  const focused = document.activeElement;
  if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) return focused;
  return focused instanceof HTMLElement && focused.isContentEditable ? focused : null;
})()`;

const decodeDirection = Schema.decodeUnknownOption(Schema.Literals(["default", "ltr", "rtl"]));

/** The way the text of the field the person is in runs, as its `dir` says; `default` with none. */
export const writingDirectionOf = (contents: WebContents): Effect.Effect<WritingDirection> =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve("default" as const)
      : contents
          .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.writing, [
            {
              code: `(() => {
                const field = ${FIELD};
                const dir = field?.getAttribute("dir");
                return dir === "ltr" || dir === "rtl" ? dir : "default";
              })()`,
            },
          ])
          .then(
            (found: unknown) => Option.getOrElse(decodeDirection(found), () => "default" as const),
            () => "default" as const,
          ),
  );

/**
 * Sets the way the text of the field the person is in runs, as a Mac's
 * Writing Direction does in Chrome: its `dir`, which the default takes away.
 */
export const writeDirection = (contents: WebContents, direction: WritingDirection) =>
  Effect.promise(() =>
    contents.isDestroyed()
      ? Promise.resolve()
      : contents
          .executeJavaScriptInIsolatedWorld(ISOLATED_WORLD.writing, [
            {
              code: `(() => {
                const field = ${FIELD};
                if (field === null) return;
                ${direction === "default" ? `field.removeAttribute("dir");` : `field.setAttribute("dir", "${direction}");`}
              })()`,
            },
          ])
          .then(
            () => undefined,
            () => undefined,
          ),
  );

