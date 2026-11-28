// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserSite } from "@j3-bots/contracts";
import { useCallback, useRef, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { useBrowser } from "../../context";

/**
 * Clears what a site keeps in the browser, once the person confirms: the
 * server signs everyone out of it, in every browser the bots use, as the
 * settings' "Clear data" does.
 */
export function ClearSiteData({ site }: { readonly site: BrowserSite }) {
  const { t } = useI18n();
  const { source } = useBrowser();
  const [state, setState] = useState<"idle" | "confirming" | "clearing" | "cleared" | "failed">(
    "idle",
  );
  // Each step replaces what was focused: focus goes on to what takes its place.
  const acted = useRef(false);
  const aim = useCallback((element: HTMLElement | null) => {
    if (element !== null && acted.current) element.focus();
  }, []);
  const go = (next: typeof state) => {
    acted.current = true;
    setState(next);
  };
  const clear = () => {
    go("clearing");
    void source
      .signOutSite(site)
      .then((result) => setState(result._tag === "done" ? "cleared" : "failed"));
  };
  if (state === "cleared")
    return (
      <p
        ref={aim}
        tabIndex={-1}
        role="status"
        className="px-2.5 py-1.5 text-muted-foreground outline-none"
      >
        {t("desktopBrowser.permissions.clearData.done")}
      </p>
    );
  if (state === "idle")
    return (
      <button
        ref={aim}
        type="button"
        className="pressable flex h-8 w-full items-center rounded-md px-2.5 text-start text-blocked hover:bg-muted"
        onClick={() => go("confirming")}
      >
        {t("desktopBrowser.permissions.clearData")}
      </button>
    );
  return (
    <div className="flex flex-col gap-2 px-2.5 py-1.5">
      <p
        ref={state === "confirming" ? undefined : aim}
        tabIndex={-1}
        className="text-muted-foreground outline-none"
        role={state === "failed" ? "alert" : undefined}
      >
        {state === "failed"
          ? t("desktopBrowser.permissions.clearData.failed")
          : t("desktopBrowser.permissions.clearData.confirm", { site })}
      </p>
      <div className="flex justify-end gap-1.5">
        <Button
          ref={state === "confirming" ? aim : undefined}
          size="sm"
          variant="ghost"
          onClick={() => go("idle")}
        >
          {t("desktopBrowser.permissions.cancel")}
        </Button>
        <Button size="sm" variant="destructive" disabled={state === "clearing"} onClick={clear}>
          {t("desktopBrowser.permissions.clearData.clear")}
        </Button>
      </div>
    </div>
  );
}
