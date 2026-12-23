// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScreenHearing } from "@j3-bots/contracts";
import type { ScreenBar as ScreenBarState, ScreenBarSaid } from "@j3-bots/desktop-bridge/screen";
import { EyeIcon, MicIcon, MousePointerIcon, OctagonPauseIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useI18n } from "../app/context";
import { BotAvatar } from "../components/avatar/BotAvatar";
import { Button } from "../components/ui/button";
import { Icon, type IconGlyph } from "../components/ui/icon";
import { cn } from "../lib/cn";
import { hanging, noDrag, WIDTH } from "./barLook";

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
    <section aria-labelledby={id} className={cn("text-foreground shadow-lift", hanging, WIDTH)}>
      <header className="flex h-10 items-center gap-2 ps-1.5 pe-1 [-webkit-app-region:drag]">
        <BotAvatar avatar={bot.avatar} seed={bot.id} state="idle" size={24} />
        <h1 id={id} className="min-w-0 flex-1 truncate font-semibold">
          {t("screenBar.label", { name: bot.name })}
        </h1>
        <span className={cn("flex", noDrag)}>{end}</span>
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
          className="mx-4 flex flex-col border-t border-border py-1.5"
        >
          {needs.map((permission) => (
            <li key={permission} className="flex min-h-9 items-center gap-2">
              <span className="min-w-0 flex-1 text-xs text-pretty">
                {t(`screenBar.consent.${permission}`)}
              </span>
              <Button
                size="sm"
                className="h-7 px-2.5"
                onClick={() => said({ _tag: "allow", permission })}
              >
                {t("screenBar.consent.allow")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end px-3 pb-3">
        <Button
          size="sm"
          variant="primary"
          aria-disabled={!ready || undefined}
          onClick={() => {
            if (ready) said({ _tag: "agree" });
          }}
        >
          {t("screenBar.consent.agree", { name: bot.name })}
        </Button>
      </div>
    </section>
  );
}

function Fact({ icon, children }: { readonly icon: IconGlyph; readonly children: ReactNode }) {
  return (
    <li className="flex gap-2.5 text-pretty">
      <span className="flex h-5 items-center text-muted-foreground">
        <Icon icon={icon} size="sm" />
      </span>
      <span className="min-w-0 flex-1">{children}</span>
    </li>
  );
}
