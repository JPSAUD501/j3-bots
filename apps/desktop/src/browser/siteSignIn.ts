// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopSiteSignIn } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type {
  AuthInfo,
  AuthenticationResponseDetails,
  Event as ElectronEvent,
  WebContents,
} from "electron";

// A site, or the proxy, that asks for a user name and password over HTTP
// (Basic or Digest) in one of the browser's tabs, which Chrome asks for in
// its "Sign in" dialog (decision 0162). Electron tells it to the app, and
// cancels it when the app does not answer. The window asks the person under
// the toolbar; they type a login, or pick one of theirs for the site, which
// the server has this process answer with, so the window's page never holds
// a saved password. What the person typed is offered to save once the site
// took it.
//
// A bot never meets the dialog: a request the person did not lead is
// cancelled at once, and the bot sees the site's refusal (401), as a person
// who cancels does. A login the person gave is the partition's, as Chromium
// keeps it for the site until the app quits, so a bot's next request there
// is signed in, as with the site's cookies.

/** What this needs of one of the browser's tabs. */
export interface SignInTab {
  readonly contents: WebContents;
  /** Whether the person used the page after a bot last drove it. */
  readonly personLatest: () => boolean;
  /** A bot is on the tab (decision 0112). */
  readonly automated: () => boolean;
}

/** A user name and password, as the person typed them or saved them. */
export interface SignInLogin {
  readonly username: string;
  readonly password: string;
}

/** What one tab is asked for a sign-in. */
export interface TabSignIn {
  /** The sign-in the window shows now, if any. */
  readonly shown: () => DesktopSiteSignIn | null;
  /** The origin of the site the shown sign-in is for, which a saved login is checked against: none for a proxy's. */
  readonly siteOrigin: () => string | null;
  /** The person answered sign-in `id` with what they typed. Whether it was still asked. */
  readonly answer: (id: string, login: SignInLogin) => boolean;
  /** Answers the shown sign-in with a login saved for `origin`, if it still asks for that site. */
  readonly answerSaved: (origin: string, login: SignInLogin) => boolean;
  /** The person cancelled sign-in `id`: the site gets no login, and shows its refusal. */
  readonly cancel: (id: string) => void;
}

type Answer = (username?: string, password?: string) => void;

/** One request asking, with the others that ask the same while it waits. */
interface Asked {
  readonly shown: DesktopSiteSignIn;
  /** The same site's (or proxy's) realm: requests that ask for the same are answered together. */
  readonly key: string;
  /** For a navigation: it goes when the tab starts another one, or stops. */
  readonly navigation: boolean;
  readonly answers: Array<Answer>;
}

/** The origin of `url`, for an `http:` or `https:` address alone. */
const webOrigin = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:")
    ? parsed.origin
    : null;
};

/**
 * Watches `tab` for sites that ask for a sign-in over HTTP, for as long as
 * the scope lives. `changed`: what it shows changed. `signedIn`: a site took
 * a login the person typed, for them to save.
 */
export const watchSiteSignIn = (
  tab: SignInTab,
  options: {
    readonly changed: () => void;
    readonly signedIn: (origin: string, login: SignInLogin) => void;
    readonly mintId: () => string;
  },
): Effect.Effect<TabSignIn, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { contents } = tab;
    /** What asks, the first shown. */
    let asked: Array<Asked> = [];
    /** A login the person typed for a site's page, until its next page shows whether the site took it. */
    let tried: (SignInLogin & { readonly origin: string }) | null = null;

    const end = (gone: ReadonlyArray<Asked>, login?: SignInLogin) => {
      if (gone.length === 0) return;
      asked = asked.filter((entry) => !gone.includes(entry));
      for (const entry of gone)
        for (const answer of entry.answers)
          if (login === undefined) answer();
          else answer(login.username, login.password);
      options.changed();
    };

    const onLogin = (
      event: ElectronEvent,
      details: AuthenticationResponseDetails,
      info: AuthInfo,
      answer: Answer,
    ) => {
      event.preventDefault();
      // Asked by what a bot led: never shown, the bot sees the refusal.
      if (tab.automated() && !tab.personLatest()) return answer();
      const origin = webOrigin(details.url);
      if (!info.isProxy) {
        if (origin === null) return answer();
        // Another site's request in the page, as an image of it: Chrome asks nothing for it.
        if (!details.isRequestForNavigation && origin !== webOrigin(contents.getURL()))
          return answer();
      }
      // A login that did not do: the site asks again, and nothing of it is offered to save.
      if (!details.firstAuthAttempt && tried !== null && tried.origin === origin) tried = null;
      const key = `${info.isProxy ? "proxy" : "site"} ${info.isProxy ? `${info.host}:${info.port}` : origin} ${info.realm}`;
      const same = asked.find((entry) => entry.key === key);
      if (same !== undefined) {
        same.answers.push(answer);
        return;
      }
      asked.push({
        shown:
          info.isProxy || origin === null
            ? { _tag: "proxy", id: options.mintId(), host: `${info.host}:${info.port}` }
            : { _tag: "site", id: options.mintId(), origin },
        key,
        navigation: details.isRequestForNavigation,
        answers: [answer],
      });
      options.changed();
    };

    /** Another page starts, or the tab stops: a navigation that asked is gone. */
    const onStart = (details: {
      readonly isMainFrame: boolean;
      readonly isSameDocument: boolean;
    }) => {
      if (details.isMainFrame && !details.isSameDocument)
        end(asked.filter((entry) => entry.navigation));
    };
    const onStop = () => end(asked.filter((entry) => entry.navigation));
    /** A new page: what the last one asked is gone, and a login typed for it worked if the site let it in. */
    const onNavigate = (_event: unknown, url: string, code: number) => {
      end(asked);
      const login = tried;
      tried = null;
      if (login !== null && webOrigin(url) === login.origin && code !== 401 && code !== 407)
        options.signedIn(login.origin, login);
    };

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        contents.on("login", onLogin);
        contents.on("did-start-navigation", onStart);
        contents.on("did-stop-loading", onStop);
        contents.on("did-navigate", onNavigate);
      }),
      () =>
        Effect.sync(() => {
          contents.off("login", onLogin);
          contents.off("did-start-navigation", onStart);
          contents.off("did-stop-loading", onStop);
          contents.off("did-navigate", onNavigate);
          for (const entry of asked) for (const answer of entry.answers) answer();
          asked = [];
          tried = null;
        }),
    );

    const first = () => asked[0] ?? null;
    return {
      shown: () => first()?.shown ?? null,
      siteOrigin: () => {
        const shown = first()?.shown;
        return shown?._tag === "site" ? shown.origin : null;
      },
      answer: (id, login) => {
        const entry = first();
        if (entry === null || entry.shown.id !== id) return false;
        if (entry.shown._tag === "site" && entry.navigation)
          tried = { origin: entry.shown.origin, ...login };
        end([entry], login);
        return true;
      },
      answerSaved: (origin, login) => {
        const entry = first();
        if (entry === null || entry.shown._tag !== "site" || entry.shown.origin !== origin)
          return false;
        tried = null;
        end([entry], login);
        return true;
      },
      cancel: (id) => {
        const entry = first();
        if (entry !== null && entry.shown.id === id) end([entry]);
      },
    };
  });
