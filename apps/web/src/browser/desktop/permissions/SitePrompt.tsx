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
  MonitorSmartphoneIcon,
  MusicIcon,
  BellIcon,
  IdCardIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { XIcon } from "lucide-react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/cn";
import type { DesktopBrowserBridge } from "../../../live/desktop";
import { type BubblePlace, PageBubble } from "../PageBubble";
import { AppDialog } from "./AppDialog";
import { hostOf, usePermissionWords } from "./words";
import { Icon } from "../../../components/ui/icon";

// What the site in the tab asks of the person, as Chrome asks it: a bubble
// over the page, under the start of the address, where the ask's icon sits
// while it waits. The page stays where it is, and live. The person answers,
// lets it be for now with × or Escape, or folds the bubble away with the
// icon, which opens it again; the ask waits there meanwhile. A link for
// another app asks in a dialog over the page instead, as Chrome's does
// (decision 0166). A tab a bot is on is never asked (decision 0115).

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
  windows: AppWindowIcon,
  idle: MonitorSmartphoneIcon,
} as const;

/** What reads better asked on its own than as "wants to use …". */
const ASKED_ALONE: Partial<Record<SitePermission, KeyWith<"site">>> = {
  notifications: "desktopBrowser.permissions.asks.notifications",
  clipboard: "desktopBrowser.permissions.asks.clipboard",
  windows: "desktopBrowser.permissions.asks.windows",
  idle: "desktopBrowser.permissions.asks.idle",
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

/** What a site asks in a bubble: all but a link for another app, which asks in a dialog. */
type BubbleAsk = Exclude<Prompt["ask"], { readonly _tag: "app" }>;

/** A site's ask that waits in a bubble, under its icon at the start of the address. */
export type BubblePrompt = Prompt & { readonly ask: BubbleAsk };

export const inBubble = (prompt: Prompt): prompt is BubblePrompt => prompt.ask._tag !== "app";

/** The icon of what `ask` asks for. */
const iconOf = (ask: BubbleAsk) => {
  switch (ask._tag) {
    case "use":
      return ICONS[ask.permissions[0]];
    case "screen":
      return MonitorIcon;
    case "device":
      return CableIcon;
    case "certificate":
      return IdCardIcon;
  }
};

/**
 * The ask's icon at the start of the address while the site waits for an
 * answer, as Chrome's permission chip: a press folds the bubble away or opens
 * it again, and from the keyboard opens it with the keys in it.
 */
export function SitePromptChip({
  prompt,
  open,
  anchor,
  onPress,
}: {
  readonly prompt: BubblePrompt;
  readonly open: boolean;
  readonly anchor: Ref<HTMLButtonElement>;
  /** Pressed: from the keyboard (`keys`), or with the pointer. */
  readonly onPress: (keys: boolean) => void;
}) {
  const { label } = useAsked(prompt);
  return (
    <button
      ref={anchor}
      type="button"
      className={cn(
        "pressable-round inline-flex size-6 shrink-0 items-center justify-center rounded-full text-foreground outline-none hover:bg-muted-strong focus-visible:outline-2 focus-visible:outline-accent",
        open && "bg-muted-strong",
      )}
      aria-label={label}
      aria-expanded={open}
      title={label}
      onClick={(event) => onPress(event.detail === 0)}
    >
      <Icon icon={iconOf(prompt.ask)} size="sm" />
    </button>
  );
}

export function SitePrompt({
  bridge,
  tab,
  prompt,
  command,
  open,
  anchor,
  area,
  inPage,
  focus,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab;
  readonly prompt: Prompt;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** Not folded away under its icon. */
  readonly open: boolean;
  /** The ask's icon, which it hangs under; without one, as in full screen, it is in the page's corner. */
  readonly anchor: HTMLElement | null;
  readonly area: HTMLElement | null;
  readonly inPage: boolean;
  /** Each new value has it take the keys, as the icon pressed from the keyboard asks. */
  readonly focus: number | null;
}) {
  const armed = useArmed(prompt.id);
  const { label, sentence } = useAsked(prompt);
  const answer = (given: SiteAnswer) =>
    command({ _tag: "answerSite", tab: tab.ref, prompt: prompt.id, answer: given });
  const { ask } = prompt;
  if (ask._tag === "app") {
    return (
      <AppDialog
        key={prompt.id}
        site={hostOf(prompt.origin)}
        app={ask.app}
        always={ask.always}
        onAnswer={answer}
      />
    );
  }
  const place: BubblePlace =
    anchor === null
      ? { at: "corner", area, align: "start" }
      : { at: "under", anchor, align: "start" };
  return (
    <PageBubble
      bridge={bridge}
      bubble="site"
      open={open}
      place={place}
      focus={focus}
      inPage={inPage}
      label={label}
    >
      <Asking
        id={prompt.id}
        ask={ask}
        sentence={sentence}
        label={label}
        armed={armed}
        onAnswer={answer}
      />
    </PageBubble>
  );
}

/** What the bubble holds for the prompt `id`: what is asked, and the answers. */
function Asking({
  id,
  ask,
  sentence,
  label,
  armed,
  onAnswer: answer,
}: {
  readonly id: string;
  readonly ask: BubbleAsk;
  readonly sentence: ReactNode;
  readonly label: string;
  readonly armed: boolean;
  readonly onAnswer: (answer: SiteAnswer) => void;
}) {
  const { t, locale } = useI18n();
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  switch (ask._tag) {
    case "use": {
      return (
        <Frame
          icon={<Icon icon={iconOf(ask)} />}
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
        </Frame>
      );
    }
    case "screen":
    case "device":
      return (
        <Chooser
          key={id}
          icon={<Icon icon={iconOf(ask)} />}
          label={label}
          sentence={sentence}
          choices={ask.choices}
          kind={ask._tag}
          armed={armed}
          onAnswer={answer}
        />
      );
    case "certificate":
      return (
        <Chooser
          key={id}
          icon={<Icon icon={iconOf(ask)} />}
          label={label}
          sentence={sentence}
          choices={ask.choices.map((choice) => ({
            id: choice.id,
            name: choice.subject,
            detail: t("desktopBrowser.permissions.certificate.detail", {
              issuer: choice.issuer,
              expires: dateFormat.format(choice.expires),
            }),
          }))}
          kind="certificate"
          armed={armed}
          // Let be, the site is sent none, as Chrome's Cancel does: it holds for the site.
          onAnswer={(given) => answer(given._tag === "dismiss" ? { _tag: "block" } : given)}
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
  if (ask._tag === "app") {
    const label = t("desktopBrowser.apps.title", { app: ask.app });
    return { label, sentence: label };
  }
  const key: KeyWith<"site"> | null =
    ask._tag === "screen"
      ? "desktopBrowser.permissions.screen.asks"
      : ask._tag === "device"
        ? `desktopBrowser.permissions.device.asks.${ask.device}`
        : ask._tag === "certificate"
          ? "desktopBrowser.permissions.certificate.asks"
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
 * bubble comes, in the window's own page, so it is told as the bubble comes. A
 * dialog says itself.
 */
export function SitePromptStatus({ prompt }: { readonly prompt: Prompt | null }) {
  return (
    <span role="status" className="sr-only">
      {prompt !== null && prompt.ask._tag !== "app" && <Asked prompt={prompt} />}
    </span>
  );
}

function Asked({ prompt }: { readonly prompt: Prompt }) {
  return useAsked(prompt).label;
}

/** The bubble's frame: what is asked, the answers, and a way to let it be for now. */
function Frame({
  icon,
  sentence,
  onDismiss,
  closeLabel,
  children,
  below,
}: {
  readonly icon: ReactNode;
  readonly sentence: ReactNode;
  readonly onDismiss: () => void;
  readonly closeLabel?: string | undefined;
  /** The answers, the one most asked for last. */
  readonly children: ReactNode;
  readonly below?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div
      className="flex w-80 flex-col gap-3 p-3"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onDismiss();
        }
      }}
    >
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-foreground"
        >
          {icon}
        </span>
        <p className="min-w-0 flex-1 pt-1 leading-snug break-words">{sentence}</p>
        <button
          type="button"
          className="-me-1 -mt-1 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-(--duration-fast) outline-none hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent motion-reduce:transition-none"
          aria-label={closeLabel ?? t("desktopBrowser.permissions.notNow")}
          title={closeLabel ?? t("desktopBrowser.permissions.notNow")}
          onClick={onDismiss}
        >
          <Icon icon={XIcon} />
        </button>
      </div>
      {below}
      {children !== null && children !== false && (
        <div className="flex justify-end gap-2">{children}</div>
      )}
    </div>
  );
}

/** One of a chooser's rows: a screen or a window, a device, a certificate with what tells it apart. */
interface Choice {
  readonly id: string;
  readonly name: string;
  readonly kind?: "screen" | "window";
  readonly detail?: string;
}

/** A screen, a window, a device or a certificate to choose for the site: one, or none. */
function Chooser({
  icon,
  label,
  sentence,
  choices,
  kind,
  armed,
  onAnswer,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly sentence: ReactNode;
  readonly choices: ReadonlyArray<Choice>;
  readonly kind: "screen" | "device" | "certificate";
  readonly armed: boolean;
  readonly onAnswer: (answer: SiteAnswer) => void;
}) {
  const screen = kind === "screen";
  const { t } = useI18n();
  const id = useId();
  // Chrome's picker has the first certificate chosen; a screen or a device waits for the person's pick.
  const [chosen, setChosen] = useState<string | null>(
    kind === "certificate" ? (choices[0]?.id ?? null) : null,
  );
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
    <Frame
      icon={icon}
      sentence={sentence}
      onDismiss={() => onAnswer({ _tag: "dismiss" })}
      // Closing it sends the site no certificate, and that holds: it is Chrome's Cancel, not a "not now".
      closeLabel={kind === "certificate" ? t("desktopBrowser.permissions.cancel") : undefined}
      below={
        <div className="flex flex-col gap-2">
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
                          "pressable flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-start outline-none hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent",
                          checked && "bg-muted font-medium",
                        )}
                      >
                        {screen && (
                          <Icon icon={choice.kind === "window" ? AppWindowIcon : MonitorIcon} />
                        )}
                        {choice.detail === undefined ? (
                          <span className="truncate">{choice.name}</span>
                        ) : (
                          <span className="flex min-w-0 flex-col leading-tight">
                            <span className="truncate">{choice.name}</span>
                            <span className="truncate text-xs font-normal text-muted-foreground">
                              {choice.detail}
                            </span>
                          </span>
                        )}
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
              : kind === "certificate"
                ? "desktopBrowser.permissions.certificate.send"
                : "desktopBrowser.permissions.device.connect",
          )}
        </Button>
      )}
    </Frame>
  );
}
