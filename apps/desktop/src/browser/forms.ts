// SPDX-License-Identifier: AGPL-3.0-or-later
import { fillAddressDeclaration, formFillResultOf, watchAddressesSource } from "@j3-bots/browser";
import {
  AddressFields,
  addressLabel,
  BrowserFormOffer,
  type BrowserFormFillResult,
  BrowserFormTaken,
  type BrowserFormValues,
  BrowserHostError,
  isAddress,
  loginMayGoTo,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { WebContents } from "electron";

// The person's addresses in one shared tab (decision 0144). An isolated world
// of the page's top frame tells this process, over the tab's debugger, when
// the person is in a field an address fills, where the app lists the saved
// ones, and hands it the address a form held when the person sent it; the
// page's own script cannot see that world or call into it. Once the page
// moves on, the app offers to save it: the values stay here meanwhile, for
// five minutes at most, and leave only to the server, when the person chooses
// Save and the server takes them. An address the person picks is put into the
// page the same way, from here: the window's page never holds one.

/** The world that watches the page's address fields. */
const WATCH_WORLD = "j3-addresses";
/** The world each fill runs in. */
const CALL_WORLD = "j3-forms";
/** The function the watching world hands what it saw to: in that world alone. */
const BINDING = "j3AddressSeen";

/** How long an offer stays, unanswered. */
const OFFER_MS = 5 * 60_000;
/** How long after a form is sent the page may take to move on, for it to count. */
const MOVING_MS = 30_000;

const Box = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
const Seen = Schema.Union([
  Schema.Struct({ type: Schema.Literal("focus"), rect: Box }),
  Schema.Struct({ type: Schema.Literal("blur") }),
  Schema.Struct({
    type: Schema.Literal("sent"),
    origin: Schema.String.check(Schema.isMaxLength(2_048)),
    address: AddressFields,
  }),
]);
const decodeSeen = Schema.decodeUnknownOption(Schema.fromJsonString(Seen));
const decodeBinding = Schema.decodeUnknownOption(
  Schema.Struct({ name: Schema.String, payload: Schema.String }),
);
const decodeTaken = Schema.decodeUnknownOption(BrowserFormTaken);
const decodeFrameTree = Schema.decodeUnknownOption(
  Schema.Struct({ frameTree: Schema.Struct({ frame: Schema.Struct({ id: Schema.String }) }) }),
);
const decodeWorld = Schema.decodeUnknownOption(Schema.Struct({ executionContextId: Schema.Int }));

/** A field's box in its page's viewport, in the page's CSS pixels. */
export type FieldBox = typeof Box.Type;

/** An offer to save an address, as the app's windows show it: the line that names it. */
export interface FormOfferShown {
  readonly id: BrowserFormOffer;
  readonly origin: string;
  readonly label: string;
}

/** The person's addresses in one tab. */
export interface TabForms {
  /** The offer the tab shows now, if any. */
  readonly offer: () => FormOfferShown | null;
  /** The offer's address, for the server to save: the offer ends. None for one that is gone. */
  readonly take: (offer: BrowserFormOffer) => BrowserFormTaken | null;
  /** The offer's address, for the server to compare with the saved ones: the offer stays. */
  readonly read: (offer: BrowserFormOffer) => BrowserFormTaken | null;
  /** The person turned the offer down. */
  readonly dismiss: (offer: BrowserFormOffer) => void;
  /** Fills the form of the focused field with an address the person picked (`tab.autofill`). */
  readonly fill: (input: {
    readonly url: string;
    readonly values: BrowserFormValues;
  }) => Effect.Effect<BrowserFormFillResult, BrowserHostError>;
}

/** The origin an address of the page at `url` is offered on: none for a page one is not filled on. */
const formOrigin = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && loginMayGoTo(parsed) ? parsed.origin : null;
};

const failed = (detail: string) => new BrowserHostError({ reason: "page", detail });

/**
 * Watches `contents`, a shared tab whose debugger is attached and whose
 * driver has started, for the person's address fields and the forms they
 * send, for as long as the scope lives. `personLatest`: whether the person
 * used the page after a bot last drove it. `changed`: the offer changed.
 * `field`: the person is in a field an address fills, at its box, or left it.
 */
export const watchForms = (
  contents: WebContents,
  options: {
    readonly personLatest: () => boolean;
    readonly changed: () => void;
    readonly field: (box: FieldBox | null) => void;
    readonly mintId: () => string;
  },
): Effect.Effect<TabForms, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { debugger: cdp } = contents;
    const now = () => performance.now();
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const expiry = yield* FiberHandle.make<void, never>();
    const forgetting = yield* FiberHandle.make<void, never>();

    interface Sent {
      readonly origin: string;
      readonly address: AddressFields;
    }
    /** A form sent and not yet followed by the page moving on. */
    let sent: (Sent & { readonly at: number }) | null = null;
    let offered: (Sent & { readonly id: BrowserFormOffer }) | null = null;

    /** What was sent stays here for five minutes at most, an offer apart. */
    const forgetLater = () =>
      runFork(
        FiberHandle.run(
          forgetting,
          Effect.andThen(
            Effect.sleep(OFFER_MS),
            Effect.sync(() => {
              sent = null;
            }),
          ),
        ),
      );

    const send = (command: string, params?: object) =>
      Effect.tryPromise({
        try: (): Promise<unknown> => cdp.sendCommand(command, params),
        catch: () => failed(`The page did not answer ${command}.`),
      });

    const offeredForm = (id: BrowserFormOffer): BrowserFormTaken | null => {
      if (offered === null || offered.id !== id) return null;
      return Option.getOrNull(
        decodeTaken({
          origin: offered.origin,
          values: { _tag: "address", address: Redacted.make(offered.address) },
        }),
      );
    };

    const clearOffer = () => {
      if (offered === null) return;
      offered = null;
      options.changed();
    };

    const offer = (form: Sent) => {
      const id = BrowserFormOffer.make(options.mintId());
      offered = { ...form, id };
      options.changed();
      runFork(
        FiberHandle.run(
          expiry,
          Effect.andThen(
            Effect.sleep(OFFER_MS),
            Effect.sync(() => {
              if (offered?.id === id) clearOffer();
            }),
          ),
        ),
      );
    };

    /** The page moved on from a form it was sent: offered, if it was sent a moment ago. */
    const movedOn = () => {
      const form = sent;
      sent = null;
      if (form === null || now() - form.at > MOVING_MS) return;
      if (formOrigin(contents.getURL()) === null) return;
      offer({ origin: form.origin, address: form.address });
    };

    const onMessage = (_event: unknown, method: string, params: unknown) => {
      if (method !== "Runtime.bindingCalled") return;
      const called = decodeBinding(params);
      if (Option.isNone(called) || called.value.name !== BINDING) return;
      const seen = decodeSeen(called.value.payload);
      if (Option.isNone(seen)) return;
      // The person's alone: a bot's focus or form is no ask of theirs.
      if (!options.personLatest()) return;
      switch (seen.value.type) {
        case "focus": {
          options.field(seen.value.rect);
          return;
        }
        case "blur": {
          options.field(null);
          return;
        }
        case "sent": {
          const origin = formOrigin(contents.getURL());
          const { address } = seen.value;
          // Sent by a document the tab has since left, or holding no address a secret keeps.
          if (origin === null || seen.value.origin !== origin || !isAddress(address)) return;
          sent = { origin, address, at: now() };
          forgetLater();
          return;
        }
      }
    };

    const onStart = (details: {
      readonly isMainFrame: boolean;
      readonly isSameDocument: boolean;
    }) => {
      if (!details.isMainFrame) return;
      options.field(null);
      if (!details.isSameDocument) movedOn();
    };
    const onInPage = (_event: unknown, _url: string, isMainFrame: boolean) => {
      if (isMainFrame) movedOn();
    };

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        cdp.on("message", onMessage);
        contents.on("did-start-navigation", onStart);
        contents.on("did-navigate-in-page", onInPage);
      }),
      () =>
        Effect.sync(() => {
          cdp.off("message", onMessage);
          contents.off("did-start-navigation", onStart);
          contents.off("did-navigate-in-page", onInPage);
          offered = null;
          sent = null;
        }),
    );
    // In the page now and in every document after it. Not awaited: the tab works without it,
    // and lists and offers nothing then.
    yield* send("Runtime.addBinding", { name: BINDING, executionContextName: WATCH_WORLD }).pipe(
      Effect.andThen(
        send("Page.addScriptToEvaluateOnNewDocument", {
          source: watchAddressesSource(BINDING),
          worldName: WATCH_WORLD,
          runImmediately: true,
        }),
      ),
      Effect.catch((error) => Effect.logWarning("The tab does not fill addresses", error)),
      Effect.forkScoped,
    );

    return {
      offer: () =>
        offered === null
          ? null
          : { id: offered.id, origin: offered.origin, label: addressLabel(offered.address) },
      take: (id) => {
        const form = offeredForm(id);
        if (form !== null) clearOffer();
        return form;
      },
      read: offeredForm,
      dismiss: (id) => {
        if (offered?.id === id) clearOffer();
      },
      fill: Effect.fn("forms.fill")(function* ({ url, values }) {
        const tree = decodeFrameTree(yield* send("Page.getFrameTree"));
        if (Option.isNone(tree)) return yield* failed("The page gave no frames.");
        const world = decodeWorld(
          yield* send("Page.createIsolatedWorld", {
            frameId: tree.value.frameTree.frame.id,
            worldName: CALL_WORLD,
          }),
        );
        if (Option.isNone(world)) return yield* failed("The page gave no isolated world.");
        const answer = formFillResultOf(
          yield* send("Runtime.callFunctionOn", {
            executionContextId: world.value.executionContextId,
            functionDeclaration: fillAddressDeclaration,
            arguments: [{ value: url }, { value: Redacted.value(values.address) }],
            returnByValue: true,
          }),
        );
        if (Option.isNone(answer))
          return yield* failed("The page gave no answer about its fields.");
        return answer.value;
      }),
    };
  });
