// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotAppChange, IntentResult } from "@j3-bots/client-runtime";
import { useJ3Client } from "@j3-bots/client-runtime/react";
import type { BotAppId, BotAppVersion } from "@j3-bots/contracts";
import { useMemo } from "react";
import { useI18n } from "../i18n.ts";
import { useSay } from "../toast.tsx";

/** What the person does to their bot apps (decision 0131); each change resolves true once the server took it. */
export interface BotAppIntents {
  readonly update: (appId: BotAppId, changes: BotAppChange) => Promise<boolean>;
  readonly remove: (appId: BotAppId) => Promise<boolean>;
  /** The versions the server keeps, newest first; null when they could not be read. */
  readonly versions: (appId: BotAppId) => Promise<ReadonlyArray<BotAppVersion> | null>;
  readonly restore: (appId: BotAppId, version: number) => Promise<boolean>;
}

/** The person's changes to their apps, with a word when one did not take, naming the app as the library does. */
export function useBotAppIntents(): BotAppIntents {
  const client = useJ3Client();
  const { t } = useI18n();
  const say = useSay();
  return useMemo<BotAppIntents>(() => {
    // Named as the library does when the change is made: a deleted app leaves it at once.
    const told = (appId: BotAppId, failed: "apps.changeFailed" | "apps.deleteFailed") => {
      const library = client.apps.library.get();
      const name =
        library._tag === "ready"
          ? (library.value.apps.find((app) => app.id === appId)?.name ?? null)
          : null;
      return (result: IntentResult) => {
        if (result._tag === "done") return true;
        if (name !== null) say(t(failed, { name }));
        return false;
      };
    };
    return {
      update: (appId, changes) => {
        const said = told(appId, "apps.changeFailed");
        return client.apps.update(appId, changes).then(said);
      },
      remove: (appId) => {
        const said = told(appId, "apps.deleteFailed");
        return client.apps.remove(appId).then(said);
      },
      versions: (appId) =>
        client.apps
          .versions(appId)
          .then((result) => (result._tag === "done" ? result.value : null)),
      restore: (appId, version) =>
        client.apps.restore(appId, version).then((result) => {
          if (result._tag !== "done") say(t("apps.versions.restoreFailed", { version }));
          return result._tag === "done";
        }),
    };
  }, [client, t, say]);
}
