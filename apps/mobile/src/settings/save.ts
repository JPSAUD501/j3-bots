// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsChange } from "@j3-bots/client-runtime";
import { useJ3Client } from "@j3-bots/client-runtime/react";
import { useEffect, useRef } from "react";
import { useI18n } from "../i18n.ts";
import { useSay } from "../toast.tsx";

/**
 * Says that a change of a setting was not kept, once the row that made it is
 * gone; while it shows, the row says it itself.
 */
export function useNotSaved(): () => void {
  const { t } = useI18n();
  const say = useSay();
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  return () => {
    if (!shown.current) say(t("settings.changeFailed"));
  };
}

/** Changes a setting on the server. It shows at once, and as it was if the server does not take it. */
export function useChangeSetting(): (change: SettingsChange) => void {
  const client = useJ3Client();
  const notSaved = useNotSaved();
  return (change) =>
    void client.updateSettings(change).then((result) => {
      if (result._tag !== "done") notSaved();
    });
}
