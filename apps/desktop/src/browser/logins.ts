// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  asksForPassword,
  fillNewPassword,
  fillSignIn,
  newPasswordLength,
  watchSignIns,
} from "@j3-bots/browser";
import {
  BrowserHostError,
  type BrowserLoginFillResult,
  BrowserLoginOffer,
  BrowserLoginTaken,
  loginMayGoTo,
  MAX_BROWSER_FILL_LENGTH,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { WebContents } from "electron";
import { strongPassword } from "./passwordGenerator.ts";

// The person's logins in one shared tab (decision 0114). An isolated world
// of the page's top frame hears the person send a sign-in and hands what it
// held to this process, over the tab's debugger; the page's own script
// cannot see that world or call into it. Once the page moves on and no
// longer asks for a password, the app offers to save it: the values stay
// here meanwhile, for five minutes at most, and leave only to the server,
// when the person chooses Save and the server takes them. A login the person
// picks is put into the page the same way, from here: the window's page
// never holds a password.

/** The world that watches for a sent sign-in. */
const WATCH_WORLD = "j3-sign-ins";
/** The world each check and fill runs in. */
const CALL_WORLD = "j3-logins";
/** The function the watching world hands a sent sign-in to: in that world alone. */
const BINDING = "j3SignInSent";

/** How long an offer stays, unanswered. */
const OFFER_MS = 5 * 60_000;
/** How long after a sign-in is sent the page may take to move on, for it to count. */
const MOVING_MS = 30_000;
/** How long a page that changed its address in place has to stop asking for a password. */
const SETTLE_MS = 1_500;

const Sent = Schema.Struct({
  /** The origin of the document that sent it, which may since have moved on. */
  origin: Schema.String.check(Schema.isMaxLength(2_048)),
  username: Schema.String.check(Schema.isMaxLength(1_000)),
  password: Schema.String.check(Schema.isMaxLength(MAX_BROWSER_FILL_LENGTH)),
});
const decodeSent = Schema.decodeUnknownOption(Schema.fromJsonString(Sent));
const decodeBinding = Schema.decodeUnknownOption(
  Schema.Struct({ name: Schema.String, payload: Schema.String }),
);
const decodeTaken = Schema.decodeUnknownOption(BrowserLoginTaken);
const decodeFrameTree = Schema.decodeUnknownOption(
  Schema.Struct({ frameTree: Schema.Struct({ frame: Schema.Struct({ id: Schema.String }) }) }),
);
const decodeWorld = Schema.decodeUnknownOption(Schema.Struct({ executionContextId: Schema.Int }));
const decodeAnswer = Schema.decodeUnknownOption(
  Schema.Struct({ result: Schema.Struct({ value: Schema.optionalKey(Schema.Unknown) }) }),
);
const FillAnswer = Schema.Literals([
  "username",
  "password",
  "both",
  "field",
  "navigated",
  "loading",
]);
const isFillAnswer = Schema.is(FillAnswer);
const NewPasswordAnswer = Schema.Literals(["filled", "field", "navigated", "loading"]);
const isNewPasswordAnswer = Schema.is(NewPasswordAnswer);
const decodeNewPasswordLength = Schema.decodeUnknownOption(
  Schema.Union([Schema.NullOr(Schema.Int), Schema.Literals(["field", "navigated", "loading"])]),
);

/** What came of a strong password suggested for the new password field the person is in. */
type SuggestedPassword = typeof NewPasswordAnswer.Type;

/** An offer to save a login, as the app's windows show it: never its password. */
export interface LoginOfferShown {
  readonly id: BrowserLoginOffer;
  readonly origin: string;
  readonly username: string;
}

/** The person's logins in one tab. */
export interface TabLogins {
  /** The offer the tab shows now, if any. */
  readonly offer: () => LoginOfferShown | null;
  /** The offer's login, for the server to save: the offer ends. None for one that is gone. */
  readonly take: (offer: BrowserLoginOffer) => BrowserLoginTaken | null;
  /** The offer's login, for the server to compare with the saved ones: the offer stays. */
  readonly read: (offer: BrowserLoginOffer) => BrowserLoginTaken | null;
  /** The person turned the offer down. */
  readonly dismiss: (offer: BrowserLoginOffer) => void;
  /**
   * A site took a login the person typed where it asked for one over HTTP
   * (decision 0162): offered to save as one sent in a page is.
   */
  readonly signedIn: (
    origin: string,
    login: { readonly username: string; readonly password: string },
  ) => void;
  /**
   * Makes a strong password for the new password field the person is in on
   * the page at `url`, as long as the field takes, and puts it there and in
   * its form's other new password fields (`passwordGenerator.ts`). It is
   * kept nowhere: the person saves it from the offer once they send the form.
   */
  readonly suggest: (url: string) => Effect.Effect<SuggestedPassword, BrowserHostError>;
  /** Puts a login the person picked into the page's sign-in fields (`tab.fillLogin`). */
  readonly fill: (input: {
    readonly url: string;
    readonly username: Redacted.Redacted<string> | null;
    readonly password: Redacted.Redacted<string>;
  }) => Effect.Effect<BrowserLoginFillResult, BrowserHostError>;
}

/** The origin a login of the page at `url` is saved for: none for a page one is not sent on. */
const loginOrigin = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && loginMayGoTo(parsed) ? parsed.origin : null;
};

interface Login {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
}

const failed = (detail: string) => new BrowserHostError({ reason: "page", detail });

/**
 * Watches `contents`, a shared tab whose debugger is attached and whose
 * driver has started, for the person's sign-ins, for as long as the scope
 * lives. `personLatest`: whether the person used the page after a bot last
 * drove it. `changed`: the offer changed.
 */
export const watchLogins = (
  contents: WebContents,
  options: {
    readonly personLatest: () => boolean;
    readonly changed: () => void;
    readonly mintId: () => string;
  },
): Effect.Effect<TabLogins, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { debugger: cdp } = contents;
    const now = () => performance.now();
    // For Electron's callbacks, which run outside any fiber.
    const runFork = Effect.runForkWith(yield* Effect.context<never>());
    /** The wait for an offer to expire, and for a page changed in place to settle. */
    const expiry = yield* FiberHandle.make<void, never>();
    const settle = yield* FiberHandle.make<void, never>();

    /** A sign-in sent and not yet followed by the page moving on. */
    let sent: (Login & { readonly at: number }) | null = null;
    /** A user name sent alone, as a page that asks for it first does: for the password after it. */
    let nameSent: {
      readonly origin: string;
      readonly username: string;
      readonly at: number;
    } | null = null;
    /** The sign-in the page moved on from, until its next page is seen to sign in. */
    let moving: Login | null = null;
    let offered: (Login & { readonly id: BrowserLoginOffer }) | null = null;
    /** The login last put into the page for the person: sent back, it is no new one. */
    let filled: Login | null = null;
    /** Whether the page that moved on in place is waited on to settle. */
    let settling = false;
    /** The wait after which what was sent or filled is forgotten. */
    const forgetting = yield* FiberHandle.make<void, never>();

    /** What was sent or filled stays here for five minutes at most, an offer apart. */
    const forgetLater = () =>
      runFork(
        FiberHandle.run(
          forgetting,
          Effect.andThen(
            Effect.sleep(OFFER_MS),
            Effect.sync(() => {
              sent = null;
              nameSent = null;
              moving = null;
              filled = null;
            }),
          ),
        ),
      );

    const send = (command: string, params?: object) =>
      Effect.tryPromise({
        try: (): Promise<unknown> => cdp.sendCommand(command, params),
        catch: () => failed(`The page did not answer ${command}.`),
      });

    /** Calls `fn` with `args` in a fresh isolated world of the top frame, and what it answers. */
    const inTopFrame = Effect.fn("logins.inTopFrame")(function* (
      fn: string,
      args: ReadonlyArray<string | null>,
    ) {
      const tree = decodeFrameTree(yield* send("Page.getFrameTree"));
      if (Option.isNone(tree)) return yield* failed("The page gave no frames.");
      const world = decodeWorld(
        yield* send("Page.createIsolatedWorld", {
          frameId: tree.value.frameTree.frame.id,
          worldName: CALL_WORLD,
        }),
      );
      if (Option.isNone(world)) return yield* failed("The page gave no isolated world.");
      const answer = decodeAnswer(
        yield* send("Runtime.callFunctionOn", {
          executionContextId: world.value.executionContextId,
          functionDeclaration: fn,
          arguments: args.map((value) => ({ value })),
          returnByValue: true,
        }),
      );
      return Option.isNone(answer) ? undefined : answer.value.result.value;
    });

    /** The login offered as `id`, as the server takes it; none for an offer that is gone. */
    const offeredLogin = (id: BrowserLoginOffer): BrowserLoginTaken | null => {
      if (offered === null || offered.id !== id) return null;
      return Option.getOrNull(
        decodeTaken({
          origin: offered.origin,
          username: Redacted.make(offered.username),
          password: Redacted.make(offered.password),
        }),
      );
    };

    const clearOffer = () => {
      if (offered === null) return;
      offered = null;
      options.changed();
    };

    const offer = (login: Login) => {
      const id = BrowserLoginOffer.make(options.mintId());
      offered = { ...login, id };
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

    /** The page moved on from a sign-in: offered once its page no longer asks for a password. */
    const confirm = Effect.suspend(() => {
      const login = moving;
      moving = null;
      settling = false;
      if (login === null || contents.isDestroyed()) return Effect.void;
      return inTopFrame(asksForPassword.toString(), []).pipe(
        Effect.map((asks) => {
          if (asks === false && loginOrigin(contents.getURL()) !== null) offer(login);
        }),
        Effect.ignore,
      );
    });

    const movedOn = (inPlace: boolean) => {
      const login = sent;
      sent = null;
      if (login === null || now() - login.at > MOVING_MS) return;
      moving = login;
      settling = inPlace;
      runFork(
        inPlace
          ? FiberHandle.run(settle, Effect.andThen(Effect.sleep(SETTLE_MS), confirm))
          : FiberHandle.clear(settle),
      );
    };

    const onMessage = (_event: unknown, method: string, params: unknown) => {
      if (method !== "Runtime.bindingCalled") return;
      const called = decodeBinding(params);
      if (Option.isNone(called) || called.value.name !== BINDING) return;
      // A sign-in the person sent, not a bot: a bot's login is the operator's to save.
      if (!options.personLatest()) return;
      const login = decodeSent(called.value.payload);
      const origin = loginOrigin(contents.getURL());
      // Sent by a document the tab has since left: it is not this page's sign-in.
      if (Option.isNone(login) || origin === null || login.value.origin !== origin) return;
      const { username, password } = login.value;
      const at = now();
      if (password === "") {
        nameSent = { origin, username, at };
        forgetLater();
        return;
      }
      const named =
        username !== ""
          ? username
          : nameSent !== null && nameSent.origin === origin && at - nameSent.at <= OFFER_MS
            ? nameSent.username
            : "";
      const same = (other: Login | null) =>
        other !== null &&
        other.origin === origin &&
        other.username === named &&
        other.password === password;
      if (same(filled) || same(offered)) return;
      sent = { origin, username: named, password, at };
      forgetLater();
    };

    const onStart = (details: {
      readonly isMainFrame: boolean;
      readonly isSameDocument: boolean;
    }) => {
      if (details.isMainFrame && !details.isSameDocument) movedOn(false);
    };
    const onInPage = (_event: unknown, _url: string, isMainFrame: boolean) => {
      if (isMainFrame) movedOn(true);
    };
    const onLoaded = () => {
      if (moving !== null && !settling) runFork(confirm);
    };

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        cdp.on("message", onMessage);
        contents.on("did-start-navigation", onStart);
        contents.on("did-navigate-in-page", onInPage);
        contents.on("did-stop-loading", onLoaded);
      }),
      () =>
        Effect.sync(() => {
          cdp.off("message", onMessage);
          contents.off("did-start-navigation", onStart);
          contents.off("did-navigate-in-page", onInPage);
          contents.off("did-stop-loading", onLoaded);
          offered = null;
          sent = null;
          moving = null;
          nameSent = null;
          filled = null;
        }),
    );
    // In the page now and in every document after it. Not awaited: the tab works without it,
    // and offers nothing then.
    yield* send("Runtime.addBinding", { name: BINDING, executionContextName: WATCH_WORLD }).pipe(
      Effect.andThen(
        send("Page.addScriptToEvaluateOnNewDocument", {
          source: `(${watchSignIns.toString()})("${BINDING}")`,
          worldName: WATCH_WORLD,
          runImmediately: true,
        }),
      ),
      Effect.catch((error) => Effect.logWarning("The tab does not offer to save logins", error)),
      Effect.forkScoped,
    );

    return {
      offer: () =>
        offered === null
          ? null
          : { id: offered.id, origin: offered.origin, username: offered.username },
      take: (id) => {
        const login = offeredLogin(id);
        if (login !== null) clearOffer();
        return login;
      },
      read: offeredLogin,
      dismiss: (id) => {
        if (offered?.id === id) clearOffer();
      },
      signedIn: (url, { username, password }) => {
        const origin = loginOrigin(url);
        if (origin === null) return;
        if (
          offered?.origin === origin &&
          offered.username === username &&
          offered.password === password
        )
          return;
        offer({ origin, username, password });
      },
      suggest: Effect.fn("logins.suggest")(function* (url) {
        const length = decodeNewPasswordLength(
          yield* inTopFrame(newPasswordLength.toString(), [url]),
        );
        if (Option.isNone(length)) return yield* failed("The page gave no answer about its field.");
        if (typeof length.value === "string") return length.value;
        const password = strongPassword(length.value);
        if (password === null) return "field";
        const answer = yield* inTopFrame(fillNewPassword.toString(), [url, password]);
        if (!isNewPasswordAnswer(answer))
          return yield* failed("The page gave no answer about its fields.");
        return answer;
      }),
      fill: Effect.fn("logins.fill")(function* ({ url, username, password }) {
        const answer = yield* inTopFrame(fillSignIn.toString(), [
          url,
          username === null ? null : Redacted.value(username),
          Redacted.value(password),
        ]);
        if (!isFillAnswer(answer))
          return yield* failed("The page gave no answer about its fields.");
        if (answer === "field" || answer === "navigated" || answer === "loading")
          return { _tag: "refused", reason: answer } as const;
        const origin = loginOrigin(url);
        if (origin !== null) {
          filled = {
            origin,
            username: username === null ? "" : Redacted.value(username),
            password: Redacted.value(password),
          };
          forgetLater();
        }
        return { _tag: "filled", fields: answer } as const;
      }),
    };
  });
