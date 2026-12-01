// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ComputerLinkState } from "@j3-bots/desktop-bridge/computer";
import { useEffect, useState } from "react";
import { useI18n } from "../app/context";
import type { DesktopComputer } from "../live/desktopComputer";
import { Section, SwitchRow } from "./SettingsSection";

/** How often the page asks again while the link is on its way up. */
const CONNECTING_CHECK_MS = 2_000;

/**
 * Settings → This computer (decision 0148): one switch, on until the person
 * turns it off, that lets every bot on their server use this computer, with
 * what that means in one plain line beside it, and, while on, whether the
 * link is up. The app keeps the switch.
 */
export function ComputerSettings({ computer }: { readonly computer: DesktopComputer }) {
  const { t } = useI18n();
  const [state, setState] = useState<ComputerLinkState | null>(null);
  const [changing, setChanging] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let shown = true;
    void computer.state().then((now) => {
      if (shown) setState(now);
    });
    return () => {
      shown = false;
    };
  }, [computer]);

  // Until the link is up, it is asked again.
  const on = state?.on === true;
  const connected = state?.connected === true;
  useEffect(() => {
    if (!on || connected) return;
    const timer = setInterval(() => {
      void computer.state().then((now) => {
        if (now !== null) setState(now);
      });
    }, CONNECTING_CHECK_MS);
    return () => clearInterval(timer);
  }, [computer, on, connected]);

  if (state === null || !state.available) return null;

  const turn = (next: boolean) => {
    setChanging(true);
    setFailed(false);
    void computer.setOn(next).then((now) => {
      setChanging(false);
      if (now === null) return setFailed(true);
      setState(now);
    });
  };

  return (
    <Section>
      <SwitchRow
        label={t("computer.switch")}
        hint={t("computer.warning")}
        checked={state.on}
        readOnly={changing}
        onChange={turn}
      />
      <div role="status" className="flex flex-col gap-1 empty:hidden">
        {state.on && (
          <p className="text-xs text-muted-foreground">
            {t(state.connected ? "computer.status.connected" : "computer.status.connecting")}
          </p>
        )}
        {failed && <p className="text-xs text-blocked">{t("computer.failed")}</p>}
      </div>
    </Section>
  );
}
