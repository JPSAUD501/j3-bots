// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenHearing } from "@j3-bots/contracts";
import type { ScreenBar as ScreenBarState, ScreenBarSaid } from "@j3-bots/desktop-bridge/screen";
import { EyeIcon, MicIcon, MousePointerIcon, OctagonPauseIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useI18n } from "../app/context";
import { Icon, type IconGlyph } from "../components/ui/icon";
import { cn } from "../lib/cn";
import { Worded } from "../skin/SkinButton";
import { AFTER_EYE } from "./barLook";

const WIDTH = 380;

/** That the microphone starts on, or will once something can hear, and where its sound goes. */
function WhatHears({
  hears,
  name,
}: {
  readonly hears: ScreenHearing | null;
  readonly name: string;
}) {
  const { t } = useI18n();
  if (hears === null) {
    return t("screenBar.consent.hears", { name, listener: t("screenBar.consent.listener") });
  }
  const { live, phrases } = hears;
  const listener = live ?? phrases;
  if (listener === null) return t("screenBar.consent.hears.later", { name });
  return t("screenBar.consent.hears", {
    name,
    listener:
      live === null || phrases === null || live === phrases
        ? listener
        : t("screenBar.consent.listeners", { live, phrases }),
  });
}

/**
 * The first time on this computer: what the bot sees and uses, where the
 * pictures go, how to stop it, and what macOS still has to allow.
 */
export function ScreenConsent({
  bar,
  phase,
  end,
  said,
}: {
  readonly bar: ScreenBarState;
  readonly phase: Extract<ScreenBarState["phase"], { readonly _tag: "consent" }>;
  readonly end: ReactNode;
  readonly said: (said: ScreenBarSaid) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const { bot, acts } = bar;
  const { needs, hears } = phase;
  const ready = needs.length === 0;
  return (
    <div role="group" aria-labelledby={id} className="font-normal" style={{ width: WIDTH }}>
      <header className={cn("flex h-10 items-center gap-2 pe-2", AFTER_EYE)}>
        <h1 id={id} className="min-w-0 flex-1 truncate font-semibold">
          {t("screenBar.label", { name: bot.name })}
        </h1>
        {end}
      </header>
      <ul className="flex flex-col gap-2.5 px-4 pt-1.5 pb-3">
        <Fact icon={EyeIcon}>
          {t("screenBar.consent.sees", {
            name: bot.name,
            account: bar.account ?? t("screenBar.consent.account"),
          })}
        </Fact>
        <Fact icon={MicIcon}>
          <WhatHears hears={hears} name={bot.name} />
        </Fact>
        <Fact icon={MousePointerIcon}>
          {t(acts ? "screenBar.consent.uses" : "screenBar.pointsOnly", { name: bot.name })}
        </Fact>
        <Fact icon={OctagonPauseIcon}>
          {t(
            !acts
              ? "screenBar.consent.stop.pointsOnly"
              : bar.escapeStops
                ? "screenBar.consent.stop.escape"
                : "screenBar.consent.stop",
          )}
        </Fact>
      </ul>
      {!ready && (
        <ul
          aria-label={t("recordSheet.access")}
          className="mx-4 flex flex-col gap-2 border-t border-(--skin-soft) py-3"
        >
          {needs.map((permission) => (
            <li key={permission} className="flex items-center gap-3">
              <span className="min-w-0 flex-1 text-xs text-pretty">
                {t(`screenBar.consent.${permission}`)}
              </span>
              <Worded onClick={() => said({ _tag: "allow", permission })}>
                {t("screenBar.consent.allow")}
              </Worded>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end px-4 pb-3.5">
        <Worded solid disabled={!ready} onClick={() => said({ _tag: "agree" })}>
          <span className="truncate">{t("screenBar.consent.agree", { name: bot.name })}</span>
        </Worded>
      </div>
    </div>
  );
}

function Fact({ icon, children }: { readonly icon: IconGlyph; readonly children: ReactNode }) {
  return (
    <li className="flex gap-2.5 text-pretty">
      <span className="flex h-5 items-center">
        <Icon icon={icon} size="sm" />
      </span>
      <span className="min-w-0 flex-1">{children}</span>
    </li>
  );
}
