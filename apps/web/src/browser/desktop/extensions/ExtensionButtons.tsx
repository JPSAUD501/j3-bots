// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { BrowserExtensionId } from "@j3-bots/contracts";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import type {
  DesktopExtension,
  ExtensionActions,
  ExtensionPressAsked,
} from "@j3-bots/desktop-bridge/extensions";
import { PuzzleIcon } from "lucide-react";
import { type MouseEvent, type Ref, useEffect, useEffectEvent, useRef, useState } from "react";
import { useI18n } from "../../../app/context";
import { MenuItem, MenuSeparator } from "../../../components/ui/menu";
import { cn } from "../../../lib/cn";
import {
  type DesktopExtensionsBridge,
  useDesktopExtensions,
} from "../../../live/desktopExtensions";
import { control, popup } from "../controls";
import { Icon } from "../../../components/ui/icon";

// The extensions' buttons in the browser's bar, as Chrome has them: those
// the person pinned, each with what its extension shows on the tab in front
// (its icon, its badge, its title), and the extensions menu, which lists
// every extension with a button and leads to their page. A press opens the
// extension's popup under its button, which the app draws, or tells the
// extension, when it shows none. An extension that asks to show its popup
// (`chrome.action.openPopup`) has it opened as a press would, under the
// extensions menu when its button is not pinned. A private window runs no
// extension (decision 0129): there the menu says so.

/** What an extension's button shows on the tab `tab`: what it set there, over its defaults. */
type Shown = ExtensionActions["actions"][number];

const shownOn = (actions: ExtensionActions | null, extension: DesktopExtension, tab: number) => {
  const action = actions?.actions.find((each) => each.id === extension.id);
  if (action === undefined) return null;
  const { tabs, ...defaults } = action;
  return { ...defaults, ...tabs[String(tab)] } satisfies Omit<Shown, "tabs">;
};

/** A badge's color as CSS: Chromium gives it as text, or as red, green, blue and alpha. */
const colorOf = (color: string | ReadonlyArray<number> | undefined) => {
  if (color === undefined) return undefined;
  if (typeof color === "string") return color;
  const [red = 0, green = 0, blue = 0, alpha = 255] = color;
  return `rgb(${red} ${green} ${blue} / ${alpha / 255})`;
};

/** Its icon for the tab, drawn anew each time the extension changes it. */
const iconFor = (extension: DesktopExtension, tab: number, modified: number | undefined) => {
  if (extension.buttonIcon === null) return null;
  const url = URL.parse(extension.buttonIcon);
  if (url === null) return null;
  url.searchParams.set("tabId", String(tab));
  if (modified !== undefined) url.searchParams.set("t", String(modified));
  return url.href;
};

/** The extensions' buttons now, asked again each time one changes, or an extension comes or goes. */
function useExtensionActions(bridge: DesktopExtensionsBridge) {
  const [actions, setActions] = useState<ExtensionActions | null>(null);
  useEffect(() => {
    let live = true;
    const ask = () => {
      void bridge.actions().then((now) => {
        if (live && now !== null) setActions(now);
      });
    };
    ask();
    const stop = bridge.onActions(ask);
    return () => {
      live = false;
      stop();
    };
  }, [bridge]);
  return actions;
}

export function ExtensionButtons({
  extensions,
  tab,
  command,
  onOpen,
}: {
  readonly extensions: DesktopExtensionsBridge;
  readonly tab: DesktopBrowserTab | null;
  readonly command: (command: DesktopBrowserCommand) => void;
  /** The extensions menu opens or closes, over the page. */
  readonly onOpen: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const state = useDesktopExtensions(extensions);
  const all = state?.extensions ?? [];
  const withButton = all.filter((extension) => extension.buttonIcon !== null);
  const actions = useExtensionActions(extensions);
  const trigger = useRef<HTMLButtonElement>(null);
  const buttons = useRef(new Map<BrowserExtensionId, HTMLButtonElement>());
  const tabId = tab?.extensionTab ?? null;

  const press = (extension: DesktopExtension, under: HTMLElement | null) => {
    if (tabId === null) return;
    const popupPage = shownOn(actions, extension, tabId)?.popup ?? "";
    if (popupPage === "") {
      extensions.press({ eventType: "click", extensionId: extension.id, tabId });
      return;
    }
    const box = under?.getBoundingClientRect();
    if (box === undefined) return;
    command({
      _tag: "extensionPopup",
      extension: extension.id,
      popup: popupPage,
      anchor: { x: box.x, y: box.y, width: box.width, height: box.height },
    });
  };

  // An extension's own ask opens its popup, and is nothing where it has none on the tab; the
  // person's, from the page's menu, is their press of its button, popup or not.
  const pressAsked = useEffectEvent(({ extension: id, by }: ExtensionPressAsked) => {
    const extension = withButton.find((each) => each.id === id);
    if (extension === undefined || tabId === null) return;
    if (by === "extension" && (shownOn(actions, extension, tabId)?.popup ?? "") === "") return;
    press(extension, (extension.pinned ? buttons.current.get(id) : undefined) ?? trigger.current);
  });
  useEffect(() => extensions.onPressAsked((asked) => pressAsked(asked)), [extensions]);

  if (state === null || state.unavailable !== null || all.length === 0) return null;

  return (
    <>
      {tabId !== null &&
        withButton
          .filter((extension) => extension.pinned)
          .map((extension) => (
            <ExtensionButton
              key={extension.id}
              ref={(button) => {
                if (button === null) buttons.current.delete(extension.id);
                else buttons.current.set(extension.id, button);
              }}
              extension={extension}
              shown={shownOn(actions, extension, tabId)}
              icon={iconFor(extension, tabId, shownOn(actions, extension, tabId)?.iconModified)}
              onPress={(event) => press(extension, event.currentTarget)}
            />
          ))}
      <MenuPrimitive.Root onOpenChange={onOpen}>
        <MenuPrimitive.Trigger
          ref={trigger}
          className={control}
          aria-label={t("desktopBrowser.extensions")}
        >
          <Icon icon={PuzzleIcon} />
        </MenuPrimitive.Trigger>
        <MenuPrimitive.Portal>
          <MenuPrimitive.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
            <MenuPrimitive.Popup className={cn(popup, "min-w-60")}>
              {tabId === null ? (
                <p className="px-2.5 py-2 text-muted-foreground">
                  {t("desktopBrowser.extensions.privateWindow")}
                </p>
              ) : withButton.length === 0 ? (
                <p className="px-2.5 py-2 text-muted-foreground">
                  {t("desktopBrowser.extensions.noButtons")}
                </p>
              ) : (
                withButton.map((extension) => (
                  <MenuItem
                    key={extension.id}
                    icon={
                      <img
                        alt=""
                        src={iconFor(extension, tabId, undefined) ?? undefined}
                        className="size-4"
                      />
                    }
                    onClick={() => press(extension, trigger.current)}
                  >
                    {extension.name}
                  </MenuItem>
                ))
              )}
              <MenuSeparator />
              <MenuItem onClick={() => command({ _tag: "openPage", page: "extensions" })}>
                {t("desktopBrowser.extensions.manage")}
              </MenuItem>
            </MenuPrimitive.Popup>
          </MenuPrimitive.Positioner>
        </MenuPrimitive.Portal>
      </MenuPrimitive.Root>
    </>
  );
}

function ExtensionButton({
  ref,
  extension,
  shown,
  icon,
  onPress,
}: {
  readonly ref: Ref<HTMLButtonElement>;
  readonly extension: DesktopExtension;
  readonly shown: Omit<Shown, "tabs"> | null;
  readonly icon: string | null;
  readonly onPress: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const title = shown?.title === undefined || shown.title === "" ? extension.name : shown.title;
  const badge = shown?.text ?? "";
  return (
    <button
      ref={ref}
      type="button"
      className={cn(control, "relative")}
      title={title}
      aria-label={title}
      onClick={onPress}
    >
      {icon === null ? <Icon icon={PuzzleIcon} /> : <img alt="" src={icon} className="size-4" />}
      {badge !== "" && (
        <span
          aria-hidden
          className="absolute end-0.5 bottom-0.5 max-w-7 truncate rounded-sm px-0.5 text-[0.5625rem] leading-3 font-medium text-white"
          style={{ backgroundColor: colorOf(shown?.color) ?? "#666" }}
        >
          {badge}
        </span>
      )}
    </button>
  );
}
