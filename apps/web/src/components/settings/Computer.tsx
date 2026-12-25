// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ComputerLinkState } from "@j3-bots/desktop-bridge/computer";
import { useEffect, useState } from "react";
import { useI18n } from "../../app/context";
import type { DesktopComputer } from "../../live/desktopComputer";
import type { DesktopLocal, DesktopLookingAt } from "../../shell/data";
import { Section } from "../SettingsSection";
import { Button } from "../ui/button";
import type { SettingsProps } from "./props";
import { SettingSwitch } from "./rows";
import { ShortcutSetting } from "./ShortcutSetting";

/**
 * Settings → This computer, in the desktop app: how J3 Bots opens here, what
 * it reads of the screen, and, facing a server, whether bots may use this
 * computer. This app keeps all of it.
 */
export function ComputerPage({ intents }: Pick<SettingsProps, "intents">) {
  const { local, shortcut, screenShortcut, lookingAt, computer } = intents;
  return (
    <>
      <Section>
        {local !== undefined && <StartWithSystem local={local} />}
        {shortcut !== undefined && <ShortcutSetting opens="quick-access" shortcut={shortcut} />}
        {screenShortcut !== undefined && (
          <ShortcutSetting opens="screen" shortcut={screenShortcut} />
        )}
      </Section>
      {lookingAt !== undefined && <WindowReading lookingAt={lookingAt} />}
      {computer !== undefined && <ForBots computer={computer} />}
    </>
  );
}

/**
 * A switch this app keeps: it shows what was asked at once, and goes back,
 * saying so, unless the app answers that it holds.
 */
function useAppSwitch(held: boolean, change: (on: boolean) => Promise<boolean | null>) {
  const { t } = useI18n();
  const [asked, setAsked] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  return {
    checked: asked ?? held,
    readOnly: asked !== null,
    problem: failed ? t("settings.saveFailed") : null,
    onChange: (on: boolean) => {
      setAsked(on);
      setFailed(false);
      void change(on).then((now) => {
        setAsked(null);
        setFailed(now !== on);
      });
    },
  };
}

function StartWithSystem({ local }: { readonly local: DesktopLocal }) {
  const start = useAppSwitch(local.startWithSystem, local.setStartWithSystem);
  return <SettingSwitch setting="startWithSystem" {...start} />;
}

/**
 * What quick access reads of the app the operator was in as they opened it:
 * the window's title, on until they turn it off, and a picture of it on
 * every message, off until they turn it on. On macOS both need Screen
 * Recording, which a line here asks for until it is allowed; a desktop that
 * gives no app another's window says so instead.
 */
export function WindowReading({ lookingAt }: { readonly lookingAt: DesktopLookingAt }) {
  const { t } = useI18n();
  const { settings } = lookingAt;
  const [asking, setAsking] = useState(false);
  const title = useAppSwitch(settings.title, (on) =>
    lookingAt.change({ title: on }).then((now) => now?.title ?? null),
  );
  const picture = useAppSwitch(settings.pictureByDefault, (on) =>
    lookingAt.change({ pictureByDefault: on }).then((now) => now?.pictureByDefault ?? null),
  );
  return (
    <Section title={t("settings.lookingAt")}>
      {settings.reach === "none" ? (
        <p className="text-xs text-pretty text-muted-foreground">{t("settings.lookingAt.none")}</p>
      ) : (
        <>
          <SettingSwitch setting="windowTitle" {...title} />
          <SettingSwitch setting="windowPicture" {...picture} />
          {settings.screen === "needed" && (
            <div className="flex flex-col items-start gap-2">
              <p className="text-xs text-pretty text-muted-foreground">
                {t("settings.lookingAt.screen")}
              </p>
              <Button
                size="sm"
                aria-disabled={asking}
                onClick={() => {
                  if (asking) return;
                  setAsking(true);
                  void lookingAt.askScreenAccess().finally(() => setAsking(false));
                }}
              >
                {t("quickAccess.screen.allow")}
              </Button>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

/** How often the page asks again while the link is on its way up. */
const CONNECTING_CHECK_MS = 2_000;

/**
 * One switch, on until the person turns it off, that lets every bot on their
 * server use this computer, with what that means in one plain line beside
 * it, and, while on, whether the link is up.
 */
function ForBots({ computer }: { readonly computer: DesktopComputer }) {
  const { t } = useI18n();
  const [state, setState] = useState<ComputerLinkState | null>(null);
  const on = state?.on === true;
  const connected = state?.connected === true;
  const link = useAppSwitch(on, (next) =>
    computer.setOn(next).then((now) => {
      if (now !== null) setState(now);
      return now?.on ?? null;
    }),
  );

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
  return (
    <Section>
      <SettingSwitch setting="computerForBots" {...link}>
        {link.checked && (
          <p role="status" className="text-xs text-muted-foreground">
            {t(connected ? "computer.status.connected" : "computer.status.connecting")}
          </p>
        )}
      </SettingSwitch>
    </Section>
  );
}
