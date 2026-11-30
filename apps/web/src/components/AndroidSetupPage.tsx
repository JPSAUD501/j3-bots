// SPDX-License-Identifier: AGPL-3.0-or-later
import { HTTP_PATHS, ServerInfo, ServerOrigin } from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { use, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useI18n } from "../app/context";
import {
  androidSetupLink,
  APP_IDS,
  appDownloads,
  setupSystem,
} from "../live/appSetup";
import { LinkedPairingCode } from "../live/pairingLink";
import { FirstScreen } from "../onboarding/parts";
import { AndroidSteps } from "./SetUpApps";

const decodeInfo = Schema.decodeUnknownOption(Schema.fromJsonString(ServerInfo));
const decodeOrigin = Schema.decodeUnknownOption(ServerOrigin);

/** The release the server runs, read from `/api/server`, which needs no pairing; null until then. */
function useServerVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    fetch(HTTP_PATHS.server)
      .then((response) => (response.ok ? response.text() : ""))
      .then((text) => {
        if (current) setVersion(Option.getOrNull(Option.map(decodeInfo(text), (info) => info.version)));
      })
      .catch(() => {
        // Without it, the page offers no download; the steps still say what to do.
      });
    return () => {
      current = false;
    };
  }, []);
  return version;
}

/**
 * The page a phone opens to set up the Android app (`/setup/android`): the
 * APK of the server's release to install, then the app opened at the pairing
 * link, which asks before it connects. The code is the one the page was
 * opened with; without one, the page says where to get one.
 */
export function AndroidSetupPage() {
  const { t } = useI18n();
  const linked = use(LinkedPairingCode);
  const code = useSyncExternalStore(linked.subscribe, linked.current)?.code ?? null;
  const server = Option.getOrNull(decodeOrigin(window.location.origin));
  const version = useServerVersion();
  const android = useMemo(() => setupSystem(navigator.userAgent) === "android", []);
  const open =
    code === null || server === null
      ? null
      : () => window.location.assign(androidSetupLink(APP_IDS, { server, code }));
  return (
    <main className="flex h-dvh flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <FirstScreen
        title={t("setupAndroid.title")}
        body={t("setupAndroid.body", { address: window.location.origin })}
      >
        <AndroidSteps
          downloads={version === null ? [] : appDownloads(version, "android")}
          opening={false}
          onOpen={open}
          problem={
            <p role="alert" className="text-xs text-pretty text-blocked empty:hidden">
              {!android ? t("setupAndroid.notAndroid") : open === null ? t("setupAndroid.noCode") : null}
            </p>
          }
        />
      </FirstScreen>
    </main>
  );
}
