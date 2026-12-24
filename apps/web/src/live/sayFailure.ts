// SPDX-License-Identifier: AGPL-3.0-or-later
import type { J3Client, SecretsResult } from "@j3-bots/client-runtime";
import { secretChangeFailureText } from "@j3-bots/client-runtime/wording";
import type { Secret } from "@j3-bots/contracts";
import type { I18n } from "@j3-bots/i18n";
import type { SecretsIntents } from "../components/secrets/parts";

/**
 * Says `text`, worked out from the failure where it depends on it and null
 * for nothing, when a change shown at once did not take: the screen it was
 * made on may be gone by then, so no screen waits for the answer. One made
 * under a pairing that ended meanwhile is no longer anyone's here.
 */
export const sayFailure =
  (j3: J3Client, say: (text: string) => void) =>
  <Failure>(
    result: Promise<
      { readonly _tag: "done" } | { readonly _tag: "failed"; readonly failure: Failure }
    >,
    text: string | ((failure: Failure) => string | null),
  ): void => {
    const pairing = j3.pairing.get();
    void result.then((ended) => {
      if (ended._tag !== "failed" || j3.pairing.get() !== pairing) return;
      const said = typeof text === "string" ? text : text(ended.failure);
      if (said !== null) say(said);
    });
  };

/** What a page asks of the secrets on `j3`; `copy` puts a value on the clipboard. */
export const secretsIntents = (
  j3: J3Client,
  say: (text: string) => void,
  i18n: I18n,
  copy: SecretsIntents["copy"],
): SecretsIntents => {
  const { secrets } = j3;
  const orSay = (result: Promise<SecretsResult>, what: "change" | "delete", { name }: Secret) =>
    sayFailure(j3, say)(result, (failure) => secretChangeFailureText(what, name, failure, i18n));
  return {
    ...secrets,
    copy,
    remove: (secret) => orSay(secrets.remove(secret.id), "delete", secret),
    setAccess: (secret, access) => orSay(secrets.setAccess(secret.id, access), "change", secret),
    setForYou: (secret, forYou) => orSay(secrets.setForYou(secret.id, forYou), "change", secret),
  };
};
