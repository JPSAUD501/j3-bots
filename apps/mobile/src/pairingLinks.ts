// SPDX-License-Identifier: AGPL-3.0-or-later
import { Cell, type Readable } from "@j3-bots/client-runtime";
import { useReadable } from "@j3-bots/client-runtime/react";
import { useEffect } from "react";
import { Linking } from "react-native";
import { useI18n } from "./i18n.ts";
import { appScheme, type PairLink, pairLinkOf } from "./links.ts";
import { useSay } from "./toast.tsx";

const arrived = new Cell<PairLink | null>(null);

/**
 * The latest pairing link the app was opened at, until a screen takes it:
 * the pairing screen asks whether to connect, and a paired phone says it is
 * already paired.
 */
export const pairLinks: Readable<PairLink | null> = arrived;

/** Leaves the pairing link that waits, once a screen has answered it. */
export const takePairLink = (): void => arrived.set(null);

let listening = false;

/**
 * Listens, once for as long as the app runs, for the pairing links the app
 * is opened at: the one it started with, and each one after.
 */
export function listenForPairLinks(): void {
  if (listening) return;
  listening = true;
  const take = (url: string | null | undefined) => {
    const scheme = appScheme();
    const link = typeof url !== "string" || scheme === null ? null : pairLinkOf(scheme, url);
    if (link !== null) arrived.set(link);
  };
  void Linking.getInitialURL().then(take);
  Linking.addEventListener("url", ({ url }) => take(url));
}

/**
 * On a paired phone, a pairing link is not followed: the phone keeps its
 * pairing, and says so, or that the link is for another server, which
 * pairing with means changing server first, or that it cannot be read.
 */
export function useAnswerPairLinks(server: URL): void {
  const { t } = useI18n();
  const say = useSay();
  const link = useReadable(pairLinks);
  useEffect(() => {
    if (link === null) return;
    takePairLink();
    if (link._tag === "unreadable") say(t("links.unreadable"));
    else if (link.target.server === server.origin)
      say(t("links.alreadyPaired", { address: server.origin }));
    else say(t("links.otherServer", { address: link.target.server }));
  }, [link, server, say, t]);
}
