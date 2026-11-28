// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  DesktopBrowserCommand,
  DesktopBrowserTab,
  SiteAnswer,
  SitePermission,
  SitePrompt as Prompt,
} from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import {
  AppWindowIcon,
  CableIcon,
  CameraIcon,
  ClipboardIcon,
  MapPinIcon,
  MicIcon,
  MonitorIcon,
  MusicIcon,
  BellIcon,
  XIcon,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/cn";
import { control } from "../controls";
import { hostOf, usePermissionWords } from "./words";

// What the site in the tab asks of the person, under the toolbar: the page
// moves down for it and stays whole, and the person answers or lets it be.
// A tab a bot is on is never asked (decision 0115).

/**
 * How long a prompt's buttons wait before they take a click: one meant for
 * the top of the page as the prompt came in lands on nothing.
 */
const ARMING_MS = 600;

/** Whether `id`'s buttons take clicks yet. */
function useArmed(id: string) {
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(id), ARMING_MS);
    return () => clearTimeout(timer);
  }, [id]);
  return armed === id;
}

const ICONS = {
  camera: CameraIcon,
  microphone: MicIcon,
  location: MapPinIcon,
  notifications: BellIcon,
  clipboard: ClipboardIcon,
  midi: MusicIcon,
} as const;

/** What reads better asked on its own than as "wants to use …". */
const ASKED_ALONE: Partial<Record<SitePermission, KeyWith<"site">>> = {
  notifications: "desktopBrowser.permissions.asks.notifications",
  clipboard: "desktopBrowser.permissions.asks.clipboard",
};

/** A piece of a prompt's sentence: the site stands out. */
interface Part {
  readonly strong: boolean;
  readonly text: string;
}

const shown = (sentence: ReadonlyArray<string | Part>) =>
  sentence.map((part) =>
    typeof part === "string" ? (
      part
    ) : part.strong ? (
      // The site, once in a sentence.
      <strong key={part.text} className="font-semibold">
        {part.text}
      </strong>
    ) : (
      part.text
    ),
  );

export function SitePrompt({
  tab,
  prompt,
  command,
}: {
  readonly tab: DesktopBrowserTab;
  readonly prompt: Prompt;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const armed = useArmed(prompt.id);
  const { label, sentence } = useAsked(prompt);
  const answer = (given: SiteAnswer) =>
    command({ _tag: "answerSite", tab: tab.ref, prompt: prompt.id, answer: given });
  const { ask } = prompt;
  switch (ask._tag) {
    case "use": {
      const Icon = ICONS[ask.permissions[0]];
      return (
        <Strip
          icon={<Icon />}
          label={label}
          sentence={sentence}
          onDismiss={() => answer({ _tag: "dismiss" })}
        >
          <Button size="sm" disabled={!armed} onClick={() => answer({ _tag: "block" })}>
            {t("desktopBrowser.permissions.block")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!armed}
            onClick={() => answer({ _tag: "allow" })}
          >
            {t("desktopBrowser.permissions.allow")}
          </Button>
        </Strip>
      );
    }
    case "screen":
    case "device":
      return (
        <Chooser
          key={prompt.id}
          icon={ask._tag === "screen" ? <MonitorIcon /> : <CableIcon />}
          label={label}
          sentence={sentence}
          choices={ask.choices}
          screen={ask._tag === "screen"}
          armed={armed}
          onAnswer={answer}
        />
      );
  }
}

/** What the site asks, in one sentence: as text for its name, and drawn with the site standing out. */
function useAsked(prompt: Prompt): { readonly label: string; readonly sentence: ReactNode } {
  const { t, parts } = useI18n();
  const { words } = usePermissionWords();
  const host = hostOf(prompt.origin);
  const site: Part = { strong: true, text: host };
  const { ask } = prompt;
  const key: KeyWith<"site"> | null =
    ask._tag === "screen"
      ? "desktopBrowser.permissions.screen.asks"
      : ask._tag === "device"
        ? `desktopBrowser.permissions.device.asks.${ask.device}`
        : ask.permissions.length === 1
          ? (ASKED_ALONE[ask.permissions[0]] ?? null)
          : null;
  if (key !== null) return { label: t(key, { site: host }), sentence: shown(parts(key, { site })) };
  const what = ask._tag === "use" ? words(ask.permissions) : "";
  return {
    label: t("desktopBrowser.permissions.asks", { site: host, what }),
    sentence: shown(
      parts("desktopBrowser.permissions.asks", { site, what: { strong: false, text: what } }),
    ),
  };
}

/**
 * Says what the site in the tab asks, for a screen reader: there before the
 * strip comes, so it is told as the strip comes.
 */
export function SitePromptStatus({ prompt }: { readonly prompt: Prompt | null }) {
  return (
    <span role="status" className="sr-only">
      {prompt !== null && <Asked prompt={prompt} />}
    </span>
  );
}

function Asked({ prompt }: { readonly prompt: Prompt }) {
  return useAsked(prompt).label;
}

/** The strip's frame: what is asked, the answers, and a way to let it be for now. */
function Strip({
  icon,
  label,
  sentence,
  onDismiss,
  children,
  below,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly sentence: ReactNode;
  readonly onDismiss: () => void;
  readonly children: ReactNode;
  readonly below?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <section
      aria-label={label}
      className="shrink-0 border-b border-border bg-surface px-3 py-2 text-sm"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onDismiss();
        }
      }}
    >
      <div className="flex min-h-9 items-center gap-2.5">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-foreground [&_svg]:size-4"
        >
          {icon}
        </span>
        <p className="min-w-0 flex-1 leading-snug break-words">{sentence}</p>
        <div className="flex shrink-0 items-center gap-1.5">{children}</div>
        <button
          type="button"
          className={control}
          aria-label={t("desktopBrowser.permissions.notNow")}
          title={t("desktopBrowser.permissions.notNow")}
          onClick={onDismiss}
        >
          <XIcon />
        </button>
      </div>
      {below}
    </section>
  );
}

/** A screen, a window or a device to choose for the site: one, or none. */
function Chooser({
  icon,
  label,
  sentence,
  choices,
  screen,
  armed,
  onAnswer,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly sentence: ReactNode;
  readonly choices: Extract<Prompt["ask"], { readonly choices: unknown }>["choices"];
  readonly screen: boolean;
  readonly armed: boolean;
  readonly onAnswer: (answer: SiteAnswer) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [chosen, setChosen] = useState<string | null>(null);
  const picked = choices.some((choice) => choice.id === chosen) ? chosen : null;
  const radios = useRef(new Map<string, HTMLButtonElement>());
  const groups = screen
    ? [
        {
          title: t("desktopBrowser.permissions.screen.screens"),
          choices: choices.filter((choice) => choice.kind === "screen"),
        },
        {
          title: t("desktopBrowser.permissions.screen.windows"),
          choices: choices.filter((choice) => choice.kind !== "screen"),
        },
      ].filter((group) => group.choices.length > 0)
    : [{ title: null, choices }];
  // One stop for the group, as radios are: the arrows move the choice along it.
  const order = groups.flatMap((group) => group.choices);
  const stop = picked ?? order[0]?.id;
  const onArrow = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowDown" || event.key === "ArrowRight"
        ? 1
        : event.key === "ArrowUp" || event.key === "ArrowLeft"
          ? -1
          : 0;
    if (step === 0 || order.length === 0) return;
    event.preventDefault();
    const at = order.findIndex((choice) => choice.id === stop);
    const next = order[(at + step + order.length) % order.length];
    if (next === undefined) return;
    setChosen(next.id);
    radios.current.get(next.id)?.focus();
  };
  return (
    <Strip
      icon={icon}
      label={label}
      sentence={sentence}
      onDismiss={() => onAnswer({ _tag: "dismiss" })}
      below={
        <div className="flex flex-col gap-2 pt-2 ps-9.5">
          {choices.length === 0 ? (
            <p className="text-muted-foreground">{t("desktopBrowser.permissions.device.none")}</p>
          ) : (
            <div
              role="radiogroup"
              aria-label={label}
              className="flex max-h-48 flex-col gap-2 overflow-y-auto"
              onKeyDown={onArrow}
            >
              {groups.map((group, index) => (
                <div
                  key={group.title ?? "all"}
                  role={group.title === null ? undefined : "group"}
                  aria-labelledby={group.title === null ? undefined : `${id}-${index}`}
                  className="flex flex-col gap-0.5"
                >
                  {group.title !== null && (
                    <span
                      id={`${id}-${index}`}
                      className="px-2 text-xs font-medium text-muted-foreground"
                    >
                      {group.title}
                    </span>
                  )}
                  {group.choices.map((choice) => {
                    const Icon = choice.kind === "window" ? AppWindowIcon : MonitorIcon;
                    const checked = picked === choice.id;
                    return (
                      <button
                        key={choice.id}
                        type="button"
                        role="radio"
                        aria-checked={checked}
                        tabIndex={choice.id === stop ? 0 : -1}
                        ref={(element) => {
                          if (element === null) radios.current.delete(choice.id);
                          else radios.current.set(choice.id, element);
                        }}
                        onClick={() => setChosen(choice.id)}
                        onDoubleClick={() => {
                          if (armed) onAnswer({ _tag: "choose", choice: choice.id });
                        }}
                        className={cn(
                          "pressable flex h-8 items-center gap-2 rounded-md px-2 text-start outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent",
                          checked && "bg-muted font-medium",
                        )}
                      >
                        {screen && <Icon aria-hidden className="size-4 shrink-0" />}
                        <span className="truncate">{choice.name}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      }
    >
      {choices.length > 0 && (
        <Button
          size="sm"
          variant="primary"
          disabled={!armed || picked === null}
          onClick={() => {
            if (picked !== null) onAnswer({ _tag: "choose", choice: picked });
          }}
        >
          {t(
            screen
              ? "desktopBrowser.permissions.screen.share"
              : "desktopBrowser.permissions.device.connect",
          )}
        </Button>
      )}
    </Strip>
  );
}
