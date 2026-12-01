// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserFormFillResult,
  BrowserHostError,
  type BrowserFormValues,
  PositiveInt,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { CDPSession } from "playwright-core";
import { fillFormDeclaration } from "./formScripts.ts";

// A bot's fill of a form with a saved address or card
// (`docs/architecture/server.md`, "Filling a form"). The server has checked
// the values and the page, and holds the tab; this checks the page itself,
// right before it fills: still at the address the server checked, loaded, and
// its focus on a field of the top frame that the values fill. A card's frames
// of another site are the desktop's own fill's alone (decision 0146). The checks and the fill are one call into an
// isolated world of the top frame, which the page's script can neither see
// nor fool. The values are that call's argument alone, and never go into an
// error, a log or a result.

/** What a form's fill asks of the tab. */
export interface FormFillRequest {
  /** The page's address, as the server checked it. */
  readonly url: string;
  readonly values: BrowserFormValues;
}

/** How long a fill may take. */
const FILL_MS = 10_000;

const WORLD = "j3-forms";

const FrameTree = Schema.Struct({
  frameTree: Schema.Struct({ frame: Schema.Struct({ id: Schema.String }) }),
});
const decodeFrameTree = Schema.decodeUnknownOption(FrameTree);
const decodeIsolatedWorld = Schema.decodeUnknownOption(
  Schema.Struct({ executionContextId: Schema.Int }),
);
const decodeAnswer = Schema.decodeUnknownOption(
  Schema.Struct({
    result: Schema.Struct({
      value: Schema.Union([PositiveInt, Schema.Literals(["field", "navigated", "loading"])]),
    }),
  }),
);

/**
 * `values` opened, as the page's fills take them (`fillFormDeclaration`):
 * in a call's argument alone.
 */
export const pageValues = (values: BrowserFormValues) =>
  values._tag === "address"
    ? { _tag: "address", address: Redacted.value(values.address) }
    : { _tag: "card", card: Redacted.value(values.card) };

/**
 * What `Runtime.callFunctionOn` of `fillFormDeclaration` answered, as a
 * fill's result; none for an answer in another shape.
 */
export const formFillResultOf = (raw: unknown): Option.Option<BrowserFormFillResult> =>
  Option.map(decodeAnswer(raw), ({ result: { value } }) =>
    typeof value === "number"
      ? { _tag: "filled", fields: value }
      : { _tag: "refused", reason: value },
  );

const failed = (detail: string) => new BrowserHostError({ reason: "page", detail });

/** The fill of one tab's forms, driven over `cdp`, the page's own session. */
export const makeFormFill = (options: {
  readonly cdp: CDPSession;
  readonly noDialog: Effect.Effect<void, BrowserHostError>;
}) => {
  const { cdp, noDialog } = options;

  const send = <A>(step: string, run: () => Promise<A>) =>
    Effect.tryPromise({ try: run, catch: () => failed(`The page did not answer ${step}.`) });

  const fill = Effect.fn("formFill")(function* (request: FormFillRequest) {
    yield* noDialog;
    const tree = decodeFrameTree(
      yield* send("for its frames", () => cdp.send("Page.getFrameTree")),
    );
    if (Option.isNone(tree)) return yield* failed("The page gave no frames.");
    const world = decodeIsolatedWorld(
      yield* send("for an isolated world", () =>
        cdp.send("Page.createIsolatedWorld", {
          frameId: tree.value.frameTree.frame.id,
          worldName: WORLD,
        }),
      ),
    );
    if (Option.isNone(world)) return yield* failed("The page gave no isolated world.");
    const answer = formFillResultOf(
      yield* send("to the fill", () =>
        cdp.send("Runtime.callFunctionOn", {
          executionContextId: world.value.executionContextId,
          functionDeclaration: fillFormDeclaration,
          arguments: [{ value: request.url }, { value: pageValues(request.values) }],
          returnByValue: true,
        }),
      ),
    );
    if (Option.isNone(answer)) return yield* failed("The page gave no answer about its fields.");
    return answer.value;
  });

  return (request: FormFillRequest): Effect.Effect<BrowserFormFillResult, BrowserHostError> =>
    fill(request).pipe(
      Effect.timeoutOption(FILL_MS),
      Effect.flatMap(
        Option.match({
          onNone: () =>
            Effect.fail(
              new BrowserHostError({
                reason: "timeout",
                detail: "The fill did not finish in time; it may have filled. Look at the page.",
              }),
            ),
          onSome: Effect.succeed,
        }),
      ),
    );
};
