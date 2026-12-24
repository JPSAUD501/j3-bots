// SPDX-License-Identifier: AGPL-3.0-or-later
import type { J3Client } from "@j3-bots/client-runtime";
import type { BotAppId } from "@j3-bots/contracts";
import { useLayoutEffect, useMemo, useRef } from "react";
import { useI18n } from "../app/context";
import type { BotAppServer } from "../components/apps/access";
import { desktop } from "./desktop";

/**
 * What the person's bot apps ask of the server on `j3`, the same wherever
 * one is drawn: in a conversation, on the Apps page, in its own window. `say`
 * tells the person a change that did not take. On the desktop app an app
 * opens in a window of its own too.
 */
export function useBotAppServer(j3: J3Client, say: (text: string) => void): BotAppServer {
  const { t } = useI18n();
  // The words of the moment a change fails: a new language does not make the apps' frames new.
  const words = useRef({ say, t });
  useLayoutEffect(() => {
    words.current = { say, t };
  }, [say, t]);
  // One for as long as the client is: an app's frame is drawn again only when its view changes.
  return useMemo<BotAppServer>(() => {
    // A change that did not take is said, naming the app as the library does
    // when it is made: a deleted app leaves it at once.
    const told = (appId: BotAppId, failed: "apps.changeFailed" | "apps.deleteFailed") => {
      const library = j3.apps.library.get();
      const name =
        library._tag === "ready"
          ? (library.value.apps.find((app) => app.id === appId)?.name ?? null)
          : null;
      return (result: { readonly _tag: string }) => {
        if (result._tag === "done") return true;
        if (name !== null) words.current.say(words.current.t(failed, { name }));
        return false;
      };
    };
    const app = desktop;
    return {
      platform: app === null ? "web" : "desktop",
      open: (appId, version) => j3.apps.open(appId, version),
      data: (appId) => j3.apps.openData(appId),
      operatorName: () => {
        const settings = j3.settings.get();
        return settings._tag === "ready" ? settings.value.operatorName : null;
      },
      sendMessage: (botId, text) =>
        j3
          .send({ target: { _tag: "conversation", botId }, text })
          .then((result) => result._tag === "done"),
      openLink: (url) => {
        window.open(url.href, "_blank", "noopener,noreferrer");
      },
      update: (appId, changes) => {
        const said = told(appId, "apps.changeFailed");
        return j3.apps.update(appId, changes).then(said);
      },
      remove: (appId) => {
        const said = told(appId, "apps.deleteFailed");
        return j3.apps.remove(appId).then(said);
      },
      versions: (appId) =>
        j3.apps.versions(appId).then((result) => (result._tag === "done" ? result.value : null)),
      restore: (appId, version) =>
        j3.apps.restore(appId, version).then((result) => {
          if (result._tag !== "done") {
            words.current.say(words.current.t("apps.versions.restoreFailed", { version }));
          }
          return result._tag === "done";
        }),
      openWindow: app === null ? null : (appId) => app.openAppWindow({ _tag: "bot-app", appId }),
    };
  }, [j3]);
}
