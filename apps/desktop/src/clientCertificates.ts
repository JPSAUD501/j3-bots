// SPDX-License-Identifier: AGPL-3.0-or-later
import { app, type Certificate, session, type WebContents } from "electron";

// A site that asks for a certificate of the person's, in the TLS handshake.
// Electron sends the first one that fits where nothing answers its event, so
// everything does: a tab's requests in the tab, and here those Electron ties
// to no page, by who began them, and last whatever is left.

/**
 * What a site is sent. Sent `"none"`, Chromium keeps that for the site in the
 * request's partition until the app quits, and asks no more there. `"cancel"`
 * ends the request and keeps nothing.
 */
export type CertificateReply = Certificate | "none" | "cancel";

type Send = (certificate: Certificate) => void;

/** Answers a request for a certificate by `send`, which Electron's typings give a certificate alone. */
export const replyWith = (send: Send, reply: CertificateReply) => {
  // Called with none, it sends none (**Read** in Electron 44's `electron_api_app.cc`,
  // `OnClientCertificateSelected`).
  if (reply === "none") Reflect.apply(send, undefined, []);
  // Electron has no call to cancel: it lets the request go once called with a certificate it
  // cannot read (**Verified** on Linux, Electron 44.11.6).
  else if (reply === "cancel") Reflect.apply(send, undefined, [{}]);
  else send(reply);
};

/**
 * The address of a site that asks for a certificate of the person's. Electron
 * names it by its host and port alone, `site.example:443`, though its typings
 * say a URL (**verified** on Linux, Electron 44.11.6): parsed as it comes, a
 * host is taken for a scheme, and every site for the same one, of no host.
 * Only a secure connection asks for a certificate.
 */
export const certificateAsker = (hostAndPort: string) => `https://${hostAndPort}`;

/**
 * Has `take` answer the requests Electron ties to no page, until the answer is
 * called: `false` leaves one to whoever else may know it. The event tells the
 * site alone, neither the request nor its partition.
 */
export const answerPageless = (
  take: (
    site: string,
    offered: ReadonlyArray<Certificate>,
    reply: (reply: CertificateReply) => void,
  ) => boolean,
) => {
  const onAsked = (
    asked: Electron.Event,
    contents: WebContents | null,
    hostAndPort: string,
    offered: Array<Certificate>,
    send: Send,
  ) => {
    if (contents !== null || asked.defaultPrevented) return;
    if (take(certificateAsker(hostAndPort), offered, (reply) => replyWith(send, reply)))
      asked.preventDefault();
  };
  // Before `answerTheRest`, which is there from the app's start.
  app.prependListener("select-client-certificate", onAsked);
  return () => void app.off("select-client-certificate", onAsked);
};

/**
 * Answers what no one else did, for as long as the app runs. The app's own
 * windows are sent none: a server that can do without one still answers, and
 * their partition has no tab that would go unasked for it. Any other, as a
 * worker's, has nowhere to ask and is cancelled, as in Chrome: its site's tab
 * is still asked.
 */
export const answerTheRest = () => {
  app.on(
    "select-client-certificate",
    (asked, contents: WebContents | null, _site, _offered, send: Send) => {
      if (asked.defaultPrevented) return;
      asked.preventDefault();
      replyWith(send, contents?.session === session.defaultSession ? "none" : "cancel");
    },
  );
};
