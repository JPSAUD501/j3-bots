// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- a certificate is read with node:crypto, which Effect has no API for.
import { X509Certificate } from "node:crypto";
import type { BrowserTabRef } from "@j3-bots/contracts";
import type { CertificateProceed } from "@j3-bots/desktop-bridge";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { net, type Session, type WebContents } from "electron";
import type { PageDialogs } from "./pageDialogs.ts";

// A site whose certificate the browser cannot trust (decision 0160). Its page
// fails, as Chromium's does, and the person may go on to it anyway, as
// Chrome's "Proceed to the site (unsafe)" lets them: the certificate is let
// through for that site, in that tab's partition, until the app quits. Never
// for a site that asks to be reached securely alone (HSTS), and never while a
// bot is on the tab: a bot never goes past a certificate error, and a page
// that came past one loads again as a bot comes on, failing for it.

/** What this needs of one of the browser's tabs. */
interface CertificateTab {
  readonly ref: BrowserTabRef;
  readonly contents: WebContents;
  readonly dialogs: Pick<PageDialogs, "reload">;
  /** A bot is on the tab (decision 0112). */
  readonly automated: () => boolean;
}

export interface PageCertificates {
  /** Answers the certificate errors of `tab`'s page and its frames. */
  readonly watch: (tab: CertificateTab) => void;
  /** What the page of `tab` that failed at `url` offers for going on, if it failed on a certificate. */
  readonly proceedOf: (tab: CertificateTab, url: string) => CertificateProceed | null;
  /**
   * The person goes on to the site of `tab`'s certificate error: lets its
   * certificate through, and answers the address to load; `null` when it may not.
   */
  readonly proceed: (tab: CertificateTab) => string | null;
  /** Whether `tab` shows a page of a site the person let a certificate through for. */
  readonly unsafe: (tab: CertificateTab) => boolean;
  /** Forgets the certificates let through for the site of `tab`'s page: whether there were any. */
  readonly warnAgain: (tab: CertificateTab) => boolean;
  /**
   * A bot came on `tab`, or left it: a page that came past a certificate
   * error loads again, and fails, which this waits for.
   */
  readonly automation: (tab: CertificateTab, automated: boolean) => Effect.Effect<void>;
  readonly closed: (ref: BrowserTabRef) => void;
}

/** A tab's page that failed on a certificate, which the person may go on to. */
interface Refused {
  readonly url: string;
  readonly hostname: string;
  readonly pass: string;
  /** Whether its site uses HSTS: `null` until known. */
  hsts: boolean | null;
}

/** How long a bot's work waits for a page that came past a certificate error to load again. */
const RELOAD_WAIT = "15 seconds";

/** The host name of an `https:` or `wss:` address: what a certificate is let through for, as in Chromium. */
const secureHostOf = (url: string): string | null => {
  const parsed = URL.parse(url);
  return parsed !== null && (parsed.protocol === "https:" || parsed.protocol === "wss:")
    ? parsed.hostname
    : null;
};

/** One certificate let through: Chromium keys the person's decision by the certificate and its error. */
const passKey = (fingerprint: string, error: string) => `${fingerprint} ${error}`;

/**
 * Whether `hostname` is one `session` reaches over HTTPS alone: a site that
 * sent HTTP Strict Transport Security, or one on Chromium's preload list.
 * Chromium sends a plain `http:` request for such a host on to `https:`
 * before it looks in its cache, by a redirect of its own that says why
 * (`Non-Authoritative-Reason: HSTS`; **Read** in Chromium's
 * `net/url_request/url_request_http_job.cc`, `URLRequestHttpJob::Create`).
 * Asked of the cache alone, any other request ends in the cache, so nothing
 * goes on the network.
 */
export const usesHsts = (session: Session, hostname: string): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    const literal = hostname.includes(":") ? `[${hostname}]` : hostname;
    const request = net.request({
      url: `http://${literal}/`,
      session,
      redirect: "manual",
      cache: "only-if-cached",
      credentials: "omit",
      useSessionCookies: false,
    });
    let settled = false;
    const settle = (hsts: boolean) => {
      if (settled) return;
      settled = true;
      resume(Effect.succeed(hsts));
      request.abort();
    };
    request.on("redirect", (_status, _method, _to, headers) =>
      settle(
        Object.entries(headers).some(
          ([name, values]) =>
            name.toLowerCase() === "non-authoritative-reason" &&
            values.some((value) => value.trim().toUpperCase() === "HSTS"),
        ),
      ),
    );
    request.on("response", () => settle(false));
    request.on("error", () => settle(false));
    request.end();
    return Effect.sync(() => {
      settled = true;
      request.abort();
    });
  });

const decodeChain = Schema.decodeUnknownOption(
  Schema.Struct({ tableNames: Schema.NonEmptyArray(Schema.String) }),
);

/** The part of a certificate's name that tells most of whom it names: a site's name, an issuer's. */
const partOf = (name: string, parts: ReadonlyArray<string>) => {
  const lines = name.split("\n");
  const found = parts
    .map((part) => lines.find((line) => line.startsWith(`${part}=`))?.slice(part.length + 1))
    .find((value) => value !== undefined && value !== "");
  return (found ?? "").slice(0, 256);
};

/**
 * The certificate the page `contents` shows came with, `null` for a page that
 * came with none. The debugger gives it, DER in base64, the site's own first,
 * while its Network domain is on, which the tab's driver turns on
 * (**verified** on Linux, Electron 44).
 */
export const certificateOf = async (contents: WebContents) => {
  const url = URL.parse(contents.getURL());
  if (url?.protocol !== "https:" || !contents.debugger.isAttached()) return null;
  const chain = await contents.debugger
    .sendCommand("Network.getCertificate", { origin: url.origin })
    .then(decodeChain, () => Option.none());
  if (Option.isNone(chain)) return null;
  try {
    const { subject, issuer, validFromDate, validToDate } = new X509Certificate(
      Buffer.from(chain.value.tableNames[0], "base64"),
    );
    return {
      name: partOf(subject, ["CN", "O"]) || url.hostname.slice(0, 256),
      issuer: partOf(issuer, ["O", "CN"]),
      from: validFromDate.getTime(),
      to: validToDate.getTime(),
    };
  } catch {
    return null;
  }
};

export const makePageCertificates = (options: {
  readonly changed: () => void;
  readonly runFork: (effect: Effect.Effect<void>) => void;
}): PageCertificates => {
  /** The certificates the person let through, by partition, then by host. */
  const passed = new WeakMap<Session, Map<string, Set<string>>>();
  /** Each tab's last page that failed on a certificate, which the person may go on to. */
  const refused = new Map<BrowserTabRef, Refused>();

  const passedFor = (session: Session, hostname: string) => passed.get(session)?.get(hostname);

  const unsafe = (tab: CertificateTab) => {
    const hostname = secureHostOf(tab.contents.getURL());
    return hostname !== null && (passedFor(tab.contents.session, hostname)?.size ?? 0) > 0;
  };

  const loadedAgain = ({ contents, dialogs }: CertificateTab) =>
    Effect.callback<void>((resume) => {
      const done = () => resume(Effect.void);
      // -3: the load the reload cuts short, whose end is not the reload's.
      const failed = (
        _event: Electron.Event,
        code: number,
        _error: string,
        _url: string,
        isMainFrame: boolean,
      ) => {
        if (isMainFrame && code !== -3) done();
      };
      contents.once("did-navigate", done);
      contents.on("did-fail-load", failed);
      contents.once("destroyed", done);
      dialogs.reload();
      return Effect.sync(() => {
        contents.off("did-navigate", done);
        contents.off("did-fail-load", failed);
        contents.off("destroyed", done);
      });
    }).pipe(Effect.timeoutOption(RELOAD_WAIT), Effect.asVoid);

  return {
    watch: (tab) => {
      const { contents } = tab;
      contents.on("certificate-error", (event, url, error, certificate, callback, isMainFrame) => {
        const hostname = secureHostOf(url);
        if (hostname === null) return;
        const pass = passKey(certificate.fingerprint, error);
        if (!tab.automated() && passedFor(contents.session, hostname)?.has(pass) === true) {
          event.preventDefault();
          callback(true);
          return;
        }
        // Left to Electron, which refuses it: the page or the frame fails.
        if (!isMainFrame) return;
        const entry: Refused = { url, hostname, pass, hsts: null };
        refused.set(tab.ref, entry);
        options.runFork(
          Effect.map(usesHsts(contents.session, hostname), (hsts) => {
            if (refused.get(tab.ref) !== entry) return;
            entry.hsts = hsts;
            options.changed();
          }),
        );
      });
    },
    proceedOf: (tab, url) => {
      const entry = refused.get(tab.ref);
      if (entry === undefined || entry.url !== url) return null;
      if (tab.automated()) return "botOn";
      if (entry.hsts === null) return "checking";
      return entry.hsts ? "hsts" : "offered";
    },
    proceed: (tab) => {
      const entry = refused.get(tab.ref);
      if (entry === undefined || entry.hsts !== false || tab.automated()) return null;
      const { session } = tab.contents;
      const byHost = passed.get(session) ?? new Map<string, Set<string>>();
      passed.set(session, byHost);
      const passes = byHost.get(entry.hostname) ?? new Set<string>();
      byHost.set(entry.hostname, passes.add(entry.pass));
      refused.delete(tab.ref);
      return entry.url;
    },
    unsafe,
    warnAgain: (tab) => {
      const hostname = secureHostOf(tab.contents.getURL());
      return hostname !== null && passed.get(tab.contents.session)?.delete(hostname) === true;
    },
    automation: (tab, automated) => (automated && unsafe(tab) ? loadedAgain(tab) : Effect.void),
    closed: (ref) => {
      refused.delete(ref);
    },
  };
};
