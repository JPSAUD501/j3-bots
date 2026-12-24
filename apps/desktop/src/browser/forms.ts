// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  cardFrameDeclaration,
  fillCardFrameDeclaration,
  fillFormDeclaration,
  formFillResultOf,
  type PageCard,
  pageValues,
  watchFormsSource,
} from "@j3-bots/browser";
import {
  AddressFields,
  addressLabel,
  type BrowserCardConfirmResult,
  BrowserFormOffer,
  type BrowserFormFillResult,
  BrowserFormTaken,
  type BrowserFormValues,
  BrowserHostError,
  CardFields,
  cardDigits,
  cardLabel,
  type FormKind,
  isAddress,
  isCard,
  loginMayGoTo,
} from "@j3-bots/contracts";
import { AutofillKind } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { WebContents } from "electron";
import { paramsAsSent } from "./relay.ts";

// The person's addresses and cards in one shared tab (decisions 0144 and
// 0146). An isolated world of each of the page's frames tells this process,
// over the tab's debugger, when the person is in a field an address fills
// (the top frame's alone) or a card does (any frame's), where the app lists
// the saved ones, and the top frame's hands it the address or card a form
// held when the person sent it; the page's own script cannot see that world
// or call into it. Once the page moves on, the app offers to save it: the
// values stay here meanwhile, for five minutes at most, and leave only to the
// server, when the person chooses Save and the server takes them. An address
// or a card the person picks is put into the page the same way, from here:
// the window's page never holds one.
//
// A card goes into the frames of the page as Chromium's own autofill puts
// one (`cardShareOf`): a frame of the origin the person asked from takes all
// of it, and a frame of the top page's origin its name and expiry. Only
// frames shown, of a secure origin, in this tab.

/** The world that watches the page's fields. */
const WATCH_WORLD = "j3-addresses";
/** The world each fill runs in. */
const CALL_WORLD = "j3-forms";
/** The function the watching world hands what it saw to: in that world alone. */
const BINDING = "j3AddressSeen";

/** How long an offer stays, unanswered. */
const OFFER_MS = 5 * 60_000;
/** How long after a form is sent the page may take to move on, for it to count. */
const MOVING_MS = 30_000;
/** How deep frames of other sites nest before a field in them is no longer listed under. */
const MAX_NESTING = 8;

const Box = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
const Seen = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("focus"),
    kind: AutofillKind,
    rect: Box,
    origin: Schema.String.check(Schema.isMaxLength(2_048)),
  }),
  Schema.Struct({ type: Schema.Literal("blur") }),
  Schema.Struct({
    type: Schema.Literal("sent"),
    origin: Schema.String.check(Schema.isMaxLength(2_048)),
    address: Schema.NullOr(AddressFields),
    card: Schema.NullOr(CardFields),
  }),
]);
const decodeSeen = Schema.decodeUnknownOption(Schema.fromJsonString(Seen));
const decodeBinding = Schema.decodeUnknownOption(
  Schema.Struct({ name: Schema.String, payload: Schema.String, executionContextId: Schema.Int }),
);
const decodeTaken = Schema.decodeUnknownOption(BrowserFormTaken);
const decodeAttached = Schema.decodeUnknownOption(
  Schema.Struct({
    sessionId: Schema.String,
    targetInfo: Schema.Struct({ type: Schema.String, targetId: Schema.String }),
  }),
);
const decodeDetached = Schema.decodeUnknownOption(Schema.Struct({ sessionId: Schema.String }));
const decodeContext = Schema.decodeUnknownOption(
  Schema.Struct({
    context: Schema.Struct({
      id: Schema.Int,
      name: Schema.String,
      auxData: Schema.Struct({ frameId: Schema.String }),
    }),
  }),
);
const decodeContextGone = Schema.decodeUnknownOption(
  Schema.Struct({ executionContextId: Schema.Int }),
);
const decodeWorld = Schema.decodeUnknownOption(Schema.Struct({ executionContextId: Schema.Int }));
const decodeOwner = Schema.decodeUnknownOption(Schema.Struct({ backendNodeId: Schema.Int }));
const decodeBoxModel = Schema.decodeUnknownOption(
  Schema.Struct({ model: Schema.Struct({ content: Schema.Array(Schema.Finite) }) }),
);
const decodeProbe = Schema.decodeUnknownOption(
  Schema.Struct({
    result: Schema.Struct({
      value: Schema.Struct({ policy: Schema.Boolean, shown: Schema.Boolean }),
    }),
  }),
);

/** A frame of a page's tree, as `Page.getFrameTree` gives it. */
interface FrameNode {
  readonly frame: { readonly id: string; readonly securityOrigin: string };
  readonly childFrames?: ReadonlyArray<FrameNode>;
}
const FrameNode: Schema.Codec<FrameNode> = Schema.Struct({
  frame: Schema.Struct({ id: Schema.String, securityOrigin: Schema.String }),
  childFrames: Schema.optionalKey(Schema.Array(Schema.suspend(() => FrameNode))),
});
const decodeFrameTree = Schema.decodeUnknownOption(Schema.Struct({ frameTree: FrameNode }));

/** A field's box in its page's viewport, in the page's CSS pixels. */
export type FieldBox = typeof Box.Type;

/** A field the person is in that saved values fill: their kind, and the field's box in the tab's viewport. */
export interface FieldAsked {
  readonly kind: AutofillKind;
  readonly box: FieldBox;
}

/** An offer to save an address or a card, as the app's windows show it: the line that names it. */
export interface FormOfferShown {
  readonly id: BrowserFormOffer;
  readonly kind: FormKind;
  readonly origin: string;
  readonly label: string;
}

/** The person's addresses and cards in one tab. */
export interface TabForms {
  /** The offer the tab shows now, if any. */
  readonly offer: () => FormOfferShown | null;
  /** The offer's values, for the server to save: the offer ends. None for one that is gone. */
  readonly take: (offer: BrowserFormOffer) => BrowserFormTaken | null;
  /** The offer's values, for the server to compare with the saved ones: the offer stays. */
  readonly read: (offer: BrowserFormOffer) => BrowserFormTaken | null;
  /** The person turned the offer down. */
  readonly dismiss: (offer: BrowserFormOffer) => void;
  /**
   * Asks the person whether the card `label` names may be filled into the
   * card field they asked from (`tab.confirmCard`). A yes is good for one
   * fill of that card there, while the field's frame keeps the origin it had
   * when they clicked into it.
   */
  readonly confirmCard: (
    label: string,
  ) => Effect.Effect<BrowserCardConfirmResult, BrowserHostError>;
  /**
   * Fills the form of the focused field with an address or a card the
   * person picked (`tab.autofill`), a card only once they confirmed it.
   */
  readonly fill: (input: {
    readonly url: string;
    readonly values: BrowserFormValues;
  }) => Effect.Effect<BrowserFormFillResult, BrowserHostError>;
}

/** The origin an address or card of the page at `url` is offered on: none for a page one is not filled on. */
const formOrigin = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && loginMayGoTo(parsed) ? parsed.origin : null;
};

/** Whether a frame of `origin` may take a card at all: `https:`, or plain `http:` on this computer. */
const secureOrigin = (origin: string): boolean => {
  const parsed = URL.parse(origin);
  return parsed !== null && loginMayGoTo(parsed);
};

/** A frame of a tab: the debugger session it runs in, its id, and its origin. */
export interface TabFrame {
  readonly session: string;
  readonly frame: string;
  readonly origin: string;
}

/**
 * The frame the person asked from, `asked`, among the tab's `frames` now:
 * only while it shows the secure origin it had when they clicked into its
 * field. A frame the page sent elsewhere since, in the same process or not,
 * is no ask of theirs, and takes no card they confirmed for that field.
 */
export const frameAsked = <Frame extends TabFrame>(
  frames: ReadonlyArray<Frame>,
  asked: TabFrame,
): Frame | undefined =>
  frames.find(
    (each) =>
      each.session === asked.session &&
      each.frame === asked.frame &&
      each.origin === asked.origin &&
      secureOrigin(each.origin),
  );

/**
 * How much of a card a frame of the page takes, as Chromium's autofill
 * decides it (`AutofillDriverRouter::IsSafeToFill` and
 * `ContentAutofillDriver::IsPolicyControlledFeatureAutofillEnabled`,
 * decision 0146). A frame's `autofill` policy is on in every frame of the
 * top page's origin (`main`), and elsewhere only where the frame's document
 * says so (`policy`): Chromium leaves that feature out unless an embedder
 * turns it on, which Chrome does not by default, so today an `allow="autofill"`
 * changes nothing. Then: all of the card in a frame of the origin the person
 * asked from (`triggered`); all of it in any frame whose policy is on, when the
 * person asked from the top page's origin; the name and expiry in a frame of
 * the top page's origin otherwise. Nothing anywhere else.
 */
export const cardShareOf = (
  frame: { readonly origin: string; readonly policy: boolean },
  triggered: string,
  main: string,
): "all" | "plain" | "none" => {
  if (frame.origin === triggered) return "all";
  const policy = frame.origin === main || frame.policy;
  if (triggered === main && policy) return "all";
  if (frame.origin === main) return "plain";
  return "none";
};

/** The parts of `card` a frame takes, by its share: its number only with all of it. */
const cardShare = (card: CardFields, share: "all" | "plain"): PageCard =>
  share === "all" ? card : { ...card, number: "" };

const failed = (detail: string) => new BrowserHostError({ reason: "page", detail });

const refused = (reason: "field" | "declined"): BrowserFormFillResult => ({
  _tag: "refused",
  reason,
});

/** A point in a viewport, in CSS pixels. */
interface Point {
  readonly x: number;
  readonly y: number;
}
const plus = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });

/**
 * Watches `contents`, a shared tab whose debugger is attached and whose
 * driver has started, for the person's address and card fields and the forms
 * they send, for as long as the scope lives. `personLatest`: whether the
 * person used the page after a bot last drove it. `changed`: the offer
 * changed. `field`: the person is in a field saved values fill, or left it.
 * `confirmCard`: whether the person, asked on this computer, lets the card
 * the line names be filled.
 */
export const watchForms = (
  contents: WebContents,
  options: {
    readonly personLatest: () => boolean;
    readonly changed: () => void;
    readonly field: (asked: FieldAsked | null) => void;
    readonly confirmCard: (label: string) => Effect.Effect<boolean>;
    readonly mintId: () => string;
  },
): Effect.Effect<TabForms, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { debugger: cdp } = contents;
    const now = () => performance.now();
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    const expiry = yield* FiberHandle.make<void, never>();
    const forgetting = yield* FiberHandle.make<void, never>();

    type SentValues =
      | { readonly _tag: "address"; readonly address: AddressFields }
      | { readonly _tag: "card"; readonly card: CardFields };
    interface Sent {
      readonly origin: string;
      readonly values: SentValues;
    }
    /** A form sent and not yet followed by the page moving on: its address, then its card. */
    let sent: {
      readonly origin: string;
      readonly forms: ReadonlyArray<SentValues>;
      readonly at: number;
    } | null = null;
    /**
     * What the strip offers now, and what it offers once the person answers:
     * a form that held an address and a card is offered one after the other,
     * the address first, so a window's page that shows no card's offer never
     * waits on one. Both go when the first offer's five minutes are up.
     */
    let offered:
      | (Sent & { readonly id: BrowserFormOffer; readonly next: SentValues | null })
      | null = null;

    /** The frames of other sites, each a session of its own: the session it joined from, and its frame. */
    const sessions = new Map<string, { readonly parent: string; readonly frame: string }>();
    /** The watching world's contexts in each session ("" the page's own), each with its frame. */
    const worlds = new Map<string, Map<number, string>>();
    /**
     * The field the person asked from last: its session, frame and kind, the
     * frame's origin when they clicked, and the card they confirmed for it,
     * which one fill uses up.
     */
    let asked: {
      readonly session: string;
      readonly frame: string;
      readonly kind: AutofillKind;
      readonly origin: string;
      readonly confirmed: string | null;
    } | null = null;
    /** Counts the focus's moves, so a box worked out late is not shown for a field left. */
    let moves = 0;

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

    const send = (command: string, params?: object, session = "") =>
      Effect.tryPromise({
        try: (): Promise<unknown> =>
          cdp.sendCommand(command, params, session === "" ? undefined : session),
        catch: () => failed(`The page did not answer ${command}.`),
      });

    const offeredForm = (id: BrowserFormOffer): BrowserFormTaken | null => {
      if (offered === null || offered.id !== id) return null;
      const { values } = offered;
      return Option.getOrNull(
        decodeTaken({
          origin: offered.origin,
          values:
            values._tag === "address"
              ? { _tag: "address", address: Redacted.make(values.address) }
              : { _tag: "card", card: Redacted.make(values.card) },
        }),
      );
    };

    /** The person answered the offer: the form's card follows its address, if it held one. */
    const clearOffer = () => {
      if (offered === null) return;
      const { origin, next } = offered;
      offered =
        next === null
          ? null
          : { origin, values: next, next: null, id: BrowserFormOffer.make(options.mintId()) };
      options.changed();
    };

    const offer = (origin: string, values: SentValues, next: SentValues | null) => {
      offered = { origin, values, next, id: BrowserFormOffer.make(options.mintId()) };
      options.changed();
      runFork(
        FiberHandle.run(
          expiry,
          Effect.andThen(
            Effect.sleep(OFFER_MS),
            Effect.sync(() => {
              if (offered === null) return;
              offered = null;
              options.changed();
            }),
          ),
        ),
      );
    };

    /** The page moved on from a form it was sent: offered, if it was sent a moment ago. */
    const movedOn = () => {
      const form = sent;
      sent = null;
      asked = null;
      if (form === null || now() - form.at > MOVING_MS) return;
      if (formOrigin(contents.getURL()) === null) return;
      const [first, second] = form.forms;
      if (first !== undefined) offer(form.origin, first, second ?? null);
    };

    /** Every frame `session` runs, from its own frame down. */
    const treeOf = (session: string) =>
      Effect.map(send("Page.getFrameTree", undefined, session), (raw) =>
        Option.map(decodeFrameTree(raw), (tree) => tree.frameTree),
      );

    /** Where the content of the element holding `frame` starts, in its session's viewport. */
    const ownerAt = Effect.fn("forms.ownerAt")(function* (session: string, frame: string) {
      const owner = decodeOwner(yield* send("DOM.getFrameOwner", { frameId: frame }, session));
      if (Option.isNone(owner)) return Option.none<Point>();
      const box = decodeBoxModel(
        yield* send("DOM.getBoxModel", { backendNodeId: owner.value.backendNodeId }, session),
      );
      if (Option.isNone(box)) return Option.none<Point>();
      const [x, y] = box.value.model.content;
      return x === undefined || y === undefined ? Option.none<Point>() : Option.some({ x, y });
    });

    /** Where the viewport of `session`'s own frame starts in the tab's viewport. */
    const sessionAt = (
      session: string,
      depth: number,
    ): Effect.Effect<Option.Option<Point>, BrowserHostError> =>
      Effect.gen(function* () {
        if (session === "") return Option.some({ x: 0, y: 0 });
        const known = sessions.get(session);
        if (known === undefined || depth > MAX_NESTING) return Option.none<Point>();
        const parent = yield* sessionAt(known.parent, depth + 1);
        const owner = yield* ownerAt(known.parent, known.frame);
        return Option.zipWith(parent, owner, plus);
      });

    /** Where the viewport of `frame`, of `session`, starts in the tab's viewport. */
    const frameAt = Effect.fn("forms.frameAt")(function* (session: string, frame: string) {
      const root = Option.map(yield* treeOf(session), (tree) => tree.frame.id);
      if (Option.isNone(root)) return Option.none<Point>();
      const at = yield* sessionAt(session, 0);
      if (root.value === frame) return at;
      // A frame in the session's own process: its element's box is in the session's viewport.
      return Option.zipWith(at, yield* ownerAt(session, frame), plus);
    });

    /** The person is in a field of `frame`: listed under it, once its box in the tab is known. */
    const focused = (
      session: string,
      frame: string,
      field: { readonly kind: AutofillKind; readonly rect: FieldBox; readonly origin: string },
    ) => {
      const { kind, rect, origin } = field;
      moves += 1;
      const move = moves;
      asked = { session, frame, kind, origin, confirmed: null };
      runFork(
        frameAt(session, frame).pipe(
          Effect.map((at) => {
            if (move !== moves || Option.isNone(at)) return;
            const { x, y } = plus(at.value, rect);
            options.field({ kind, box: { ...rect, x, y } });
          }),
          Effect.ignore,
        ),
      );
    };

    const onSeen = (session: string, frame: string, payload: string) => {
      const seen = decodeSeen(payload);
      if (Option.isNone(seen)) return;
      // The person's alone: a bot's focus or form is no ask of theirs.
      if (!options.personLatest()) return;
      switch (seen.value.type) {
        case "focus": {
          focused(session, frame, seen.value);
          return;
        }
        case "blur": {
          moves += 1;
          options.field(null);
          return;
        }
        case "sent": {
          // The page's own process alone: a frame of another site sends nothing the person is offered.
          if (session !== "") return;
          const origin = formOrigin(contents.getURL());
          // Sent by a document the tab has since left.
          if (origin === null || seen.value.origin !== origin) return;
          const { address, card } = seen.value;
          const number = card === null ? null : cardDigits(card.number);
          const forms: Array<SentValues> = [];
          if (address !== null && isAddress(address)) forms.push({ _tag: "address", address });
          if (card !== null && number !== null && isCard({ ...card, number }))
            forms.push({ _tag: "card", card: { ...card, number } });
          if (forms.length === 0) return;
          sent = { origin, forms, at: now() };
          forgetLater();
          return;
        }
      }
    };

    /** Watches a session's frames: the page's own (""), or a frame of another site's. */
    const install = (session: string) =>
      send("Page.enable", paramsAsSent("Page.enable", {}), session).pipe(
        Effect.andThen(send("Runtime.enable", undefined, session)),
        Effect.andThen(
          send("Runtime.addBinding", { name: BINDING, executionContextName: WATCH_WORLD }, session),
        ),
        Effect.andThen(
          send(
            "Page.addScriptToEvaluateOnNewDocument",
            { source: watchFormsSource(BINDING), worldName: WATCH_WORLD, runImmediately: true },
            session,
          ),
        ),
      );

    const onMessage = (_event: unknown, method: string, params: unknown, sessionId?: string) => {
      const session = sessionId ?? "";
      switch (method) {
        case "Target.attachedToTarget": {
          const attached = decodeAttached(params);
          if (Option.isNone(attached) || attached.value.targetInfo.type !== "iframe") return;
          const child = attached.value.sessionId;
          sessions.set(child, { parent: session, frame: attached.value.targetInfo.targetId });
          runFork(Effect.ignore(install(child)));
          return;
        }
        case "Target.detachedFromTarget": {
          const detached = decodeDetached(params);
          if (Option.isNone(detached)) return;
          sessions.delete(detached.value.sessionId);
          worlds.delete(detached.value.sessionId);
          if (asked?.session === detached.value.sessionId) asked = null;
          return;
        }
        case "Runtime.executionContextCreated": {
          const created = decodeContext(params);
          if (Option.isNone(created) || created.value.context.name !== WATCH_WORLD) return;
          const known = worlds.get(session) ?? new Map<number, string>();
          known.set(created.value.context.id, created.value.context.auxData.frameId);
          worlds.set(session, known);
          return;
        }
        case "Runtime.executionContextDestroyed": {
          const gone = decodeContextGone(params);
          if (Option.isSome(gone)) worlds.get(session)?.delete(gone.value.executionContextId);
          return;
        }
        case "Runtime.executionContextsCleared": {
          worlds.delete(session);
          return;
        }
        case "Runtime.bindingCalled": {
          const called = decodeBinding(params);
          if (Option.isNone(called) || called.value.name !== BINDING) return;
          const frame = worlds.get(session)?.get(called.value.executionContextId);
          if (frame !== undefined) onSeen(session, frame, called.value.payload);
          return;
        }
      }
    };

    const onStart = (details: {
      readonly isMainFrame: boolean;
      readonly isSameDocument: boolean;
    }) => {
      if (!details.isMainFrame) return;
      moves += 1;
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
          asked = null;
          sessions.clear();
          worlds.clear();
        }),
    );
    // In the page now and in every document after it. Not awaited: the tab works without it,
    // and lists and offers nothing then.
    yield* install("").pipe(
      Effect.catch((error) => Effect.logWarning("The tab does not fill forms", error)),
      Effect.forkScoped,
    );

    /** Calls `declaration` with `args`, in a world of its own in `frame` of `session`. */
    const callIn = Effect.fn("forms.callIn")(function* (
      session: string,
      frame: string,
      declaration: string,
      args: ReadonlyArray<unknown>,
    ) {
      const world = decodeWorld(
        yield* send("Page.createIsolatedWorld", { frameId: frame, worldName: CALL_WORLD }, session),
      );
      if (Option.isNone(world)) return yield* failed("The page gave no isolated world.");
      return yield* send(
        "Runtime.callFunctionOn",
        {
          executionContextId: world.value.executionContextId,
          functionDeclaration: declaration,
          arguments: args.map((value) => ({ value })),
          returnByValue: true,
        },
        session,
      );
    });

    /** Every frame of the tab, the page's own first, each with the session it runs in and its origin. */
    const framesOfTab = Effect.gen(function* () {
      const found: Array<{ session: string; frame: string; origin: string }> = [];
      const roots = new Set([...sessions.values()].map(({ frame }) => frame));
      for (const session of ["", ...sessions.keys()]) {
        const tree = yield* treeOf(session).pipe(Effect.orElseSucceed(() => Option.none()));
        if (Option.isNone(tree)) continue;
        const walk = (node: FrameNode, root: boolean) => {
          // A frame of another site is its own session's, which lists it as its root.
          if (root || !roots.has(node.frame.id))
            found.push({ session, frame: node.frame.id, origin: node.frame.securityOrigin });
          for (const child of node.childFrames ?? []) walk(child, false);
        };
        walk(tree.value, true);
      }
      return found;
    });

    /** The tab's frames, and the one the person asked from (`frameAsked`). */
    const framesAsked = (at: TabFrame) =>
      Effect.map(framesOfTab, (frames) => ({ frames, from: frameAsked(frames, at) }));

    const confirmCard = Effect.fn("forms.confirmCard")(function* (label: string) {
      const at = asked;
      const field = { _tag: "refused", reason: "field" } satisfies BrowserCardConfirmResult;
      if (at === null || at.kind !== "card") return field;
      if ((yield* framesAsked(at)).from === undefined) return field;
      if (!(yield* options.confirmCard(label)))
        return { _tag: "refused", reason: "declined" } satisfies BrowserCardConfirmResult;
      // For this field alone: one the person moved to while asked asks again.
      if (asked !== at) return field;
      asked = { ...at, confirmed: label };
      return { _tag: "confirmed" } satisfies BrowserCardConfirmResult;
    });

    /** Fills a card into the frames of the tab that may take it, the one the person asked from first. */
    const fillCard = Effect.fn("forms.fillCard")(function* (
      url: string,
      card: CardFields,
      at: TabFrame,
    ) {
      const { frames, from } = yield* framesAsked(at);
      const [top] = frames;
      if (top === undefined) return yield* failed("The page gave no frames.");
      if (from === undefined) return refused("field");
      // The frame the person asked from first: its focused field's form, at the page checked.
      const first = formFillResultOf(
        from === top
          ? yield* callIn(top.session, top.frame, fillFormDeclaration, [
              url,
              { _tag: "card", card },
            ])
          : yield* callIn(from.session, from.frame, fillCardFrameDeclaration, [card, true]),
      );
      if (Option.isNone(first)) return yield* failed("The page gave no answer about its fields.");
      if (first.value._tag === "refused") return first.value;
      let fields = first.value.fields;
      for (const each of frames) {
        if (each === from || !secureOrigin(each.origin)) continue;
        const probe = decodeProbe(
          yield* callIn(each.session, each.frame, cardFrameDeclaration, []),
        );
        if (Option.isNone(probe) || !probe.value.result.value.shown) continue;
        const share = cardShareOf(
          { origin: each.origin, policy: probe.value.result.value.policy },
          from.origin,
          top.origin,
        );
        if (share === "none") continue;
        const filled = formFillResultOf(
          yield* callIn(each.session, each.frame, fillCardFrameDeclaration, [
            cardShare(card, share),
            false,
          ]),
        );
        if (Option.isSome(filled) && filled.value._tag === "filled") fields += filled.value.fields;
      }
      return { _tag: "filled", fields } satisfies BrowserFormFillResult;
    });

    return {
      offer: () =>
        offered === null
          ? null
          : {
              id: offered.id,
              kind: offered.values._tag,
              origin: offered.origin,
              label:
                offered.values._tag === "address"
                  ? addressLabel(offered.values.address)
                  : cardLabel(offered.values.card),
            },
      take: (id) => {
        const form = offeredForm(id);
        if (form !== null) clearOffer();
        return form;
      },
      read: offeredForm,
      dismiss: (id) => {
        if (offered?.id === id) clearOffer();
      },
      confirmCard,
      fill: Effect.fn("forms.fill")(function* ({ url, values }) {
        if (values._tag === "card") {
          const card = Redacted.value(values.card);
          // Only the card the person said yes to for this field (`confirmCard`), once.
          const at = asked;
          if (at === null || at.kind !== "card" || at.confirmed !== cardLabel(card))
            return refused("declined");
          asked = { ...at, confirmed: null };
          return yield* fillCard(url, card, at);
        }
        const top = yield* treeOf("");
        if (Option.isNone(top)) return yield* failed("The page gave no frames.");
        const answer = formFillResultOf(
          yield* callIn("", top.value.frame.id, fillFormDeclaration, [url, pageValues(values)]),
        );
        if (Option.isNone(answer))
          return yield* failed("The page gave no answer about its fields.");
        return answer.value;
      }),
    };
  });
