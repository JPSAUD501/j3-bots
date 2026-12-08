// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { BrowserExtensionId, BrowserExtensionSite } from "@j3-bots/contracts";
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import type {
  DesktopExtension,
  ExtensionButton as Button,
  ExtensionButtons as Buttons,
  ExtensionPressAsked,
  ExtensionSitesHere,
} from "@j3-bots/desktop-bridge/extensions";
import { siteShown } from "@j3-bots/desktop-bridge/extensions";
import { EllipsisVerticalIcon, PuzzleIcon } from "lucide-react";
import {
  type MouseEvent,
  type Ref,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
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
// extension (decision 0129): there the menu says so. The menu lists every
// extension that runs, each with whether it can read and change the page's
// site, which the person changes there for that site, and asks for the
// page to be loaded again once a change waits for it (decision 0180).

/**
 * The extensions' buttons on the tab `tab`, asked again as it changes, or as
 * the app says a button changed, an extension's coming and going among them.
 */
function useButtons(bridge: DesktopExtensionsBridge, tab: number | null) {
  const [buttons, setButtons] = useState<{
    readonly tab: number;
    readonly buttons: Buttons;
  } | null>(null);
  useEffect(() => {
    if (tab === null) return;
    let live = true;
    const ask = () => {
      void bridge.buttons(tab).then((now) => {
        if (live && now !== null) setButtons({ tab, buttons: now });
      });
    };
    ask();
    const stop = bridge.onButtons(ask);
    return () => {
      live = false;
      stop();
    };
  }, [bridge, tab]);
  return buttons === null || buttons.tab !== tab ? null : buttons.buttons;
}

/**
 * The extensions' site access on the tab `tab`'s page, asked again as the
 * app says a button changed, and each time `ask` is called: the page's site
 * can change with no button changing.
 */
function useSitesHere(bridge: DesktopExtensionsBridge, tab: number | null) {
  const [sites, setSites] = useState<{
    readonly tab: number;
    readonly sites: ExtensionSitesHere;
  } | null>(null);
  const ask = useCallback(() => {
    if (tab === null) return;
    // An answer for another tab than the one now in front is set and never shown.
    void bridge.sites(tab).then((now) => {
      if (now !== null) setSites({ tab, sites: now });
    });
  }, [bridge, tab]);
  useEffect(() => {
    ask();
    return bridge.onButtons(ask);
  }, [bridge, ask]);
  return { here: sites === null || sites.tab !== tab ? null : sites.sites, ask };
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
  const withButton = all.filter((extension) => extension.button);
  const runningNow = all.filter((extension) => extension.running);
  const tabId = tab?.extensionTab ?? null;
  const shown = useButtons(extensions, tabId);
  const { here, ask: askSites } = useSitesHere(extensions, tabId);
  const siteHere = here?.site ?? null;
  const buttonOf = (extension: DesktopExtension) =>
    shown?.find((each) => each.extension === extension.id) ?? null;
  const trigger = useRef<HTMLButtonElement>(null);
  const buttons = useRef(new Map<BrowserExtensionId, HTMLButtonElement>());

  const press = (extension: DesktopExtension, under: HTMLElement | null) => {
    const button = buttonOf(extension);
    if (tabId === null || button === null || !button.enabled) return;
    const popupPage = button.popup;
    if (popupPage === "") {
      extensions.press({ extension: extension.id, tab: tabId });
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
    if (by === "extension" && (buttonOf(extension)?.popup ?? "") === "") return;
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
              shown={buttonOf(extension)}
              onPress={(event) => press(extension, event.currentTarget)}
            />
          ))}
      <MenuPrimitive.Root
        onOpenChange={(open) => {
          if (open) askSites();
          onOpen(open);
        }}
      >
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
              ) : runningNow.length === 0 ? (
                <p className="px-2.5 py-2 text-muted-foreground">
                  {t("desktopBrowser.extensions.noneOn")}
                </p>
              ) : (
                runningNow.map((extension) => {
                  const access = here?.extensions.find((each) => each.extension === extension.id);
                  const asksSites = siteHere !== null && extension.hosts.length > 0;
                  return (
                    <div key={extension.id} className="flex items-center gap-0.5">
                      <div className="min-w-0 flex-1">
                        <MenuItem
                          icon={<ButtonIcon icon={buttonOf(extension)?.icon ?? null} />}
                          disabled={!extension.button || buttonOf(extension)?.enabled === false}
                          onClick={() => press(extension, trigger.current)}
                          {...(asksSites && access !== undefined
                            ? {
                                hint: t(
                                  access.reaches
                                    ? "desktopBrowser.extensions.here.reaches"
                                    : "desktopBrowser.extensions.here.reachesNot",
                                ),
                              }
                            : {})}
                        >
                          {extension.name}
                        </MenuItem>
                      </div>
                      {asksSites && access !== undefined && !extension.siteAccessFixed && (
                        <SiteAccessHere
                          extension={extension}
                          site={siteHere}
                          allowed={access.allowed}
                          command={command}
                        />
                      )}
                    </div>
                  );
                })
              )}
              {tabId !== null && tab !== null && here?.reload === true && (
                <>
                  <MenuSeparator />
                  <MenuItem onClick={() => command({ _tag: "reload", tab: tab.ref })}>
                    {t("desktopBrowser.extensions.here.reload")}
                  </MenuItem>
                </>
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

/**
 * Where `extension` may read and change sites, changed for the page's
 * `site`, as Chrome's "This can read and change site data" has it. On
 * click waits for a grant the browser can't give, so it shows, off.
 */
function SiteAccessHere({
  extension,
  site,
  allowed,
  command,
}: {
  readonly extension: DesktopExtension;
  readonly site: BrowserExtensionSite;
  readonly allowed: ExtensionSitesHere["extensions"][number]["allowed"];
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  return (
    <MenuPrimitive.SubmenuRoot>
      <MenuPrimitive.SubmenuTrigger
        className={cn(control, "size-7 rounded-md data-popup-open:bg-muted")}
        aria-label={t("desktopBrowser.extensions.here.access", { name: extension.name })}
      >
        <Icon icon={EllipsisVerticalIcon} />
      </MenuPrimitive.SubmenuTrigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Positioner side="right" align="start" sideOffset={4} className="z-50">
          <MenuPrimitive.Popup className={cn(popup, "min-w-56")}>
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              {t("desktopBrowser.extensions.here.title")}
            </p>
            <MenuItem
              disabled
              onClick={() => undefined}
              hint={t("desktopBrowser.extensions.siteAccess.onClick.unavailable")}
            >
              {t("desktopBrowser.extensions.here.onClick")}
            </MenuItem>
            <MenuItem
              checked={allowed === "site"}
              onClick={() => {
                if (allowed !== "site")
                  command({ _tag: "allowExtensionOnSite", extension: extension.id, site });
              }}
            >
              {t("desktopBrowser.extensions.here.onSite", { site: siteShown(site) })}
            </MenuItem>
            <MenuItem
              checked={allowed === "all"}
              onClick={() => {
                if (allowed !== "all")
                  command({
                    _tag: "setExtensionSiteAccess",
                    extension: extension.id,
                    access: { _tag: "all" },
                  });
              }}
            >
              {t("desktopBrowser.extensions.siteAccess.all")}
            </MenuItem>
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.SubmenuRoot>
  );
}

function ButtonIcon({ icon }: { readonly icon: string | null }) {
  return icon === null ? <Icon icon={PuzzleIcon} /> : <img alt="" src={icon} className="size-4" />;
}

function ExtensionButton({
  ref,
  extension,
  shown,
  onPress,
}: {
  readonly ref: Ref<HTMLButtonElement>;
  readonly extension: DesktopExtension;
  readonly shown: Button | null;
  readonly onPress: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const title = shown === null || shown.title === "" ? extension.name : shown.title;
  const badge = shown?.badge ?? "";
  const enabled = shown?.enabled !== false;
  return (
    <button
      ref={ref}
      type="button"
      className={cn(control, "relative", !enabled && "opacity-50")}
      title={title}
      aria-label={title}
      aria-disabled={!enabled}
      onClick={onPress}
    >
      <ButtonIcon icon={shown?.icon ?? null} />
      {badge !== "" && (
        <span
          aria-hidden
          className="absolute end-0.5 bottom-0.5 max-w-7 truncate rounded-sm px-0.5 text-[0.5625rem] leading-3 font-medium text-white"
          style={{
            backgroundColor: shown?.badgeColor,
            ...(shown === null || shown.badgeTextColor === null
              ? {}
              : { color: shown.badgeTextColor }),
          }}
        >
          {badge}
        </span>
      )}
    </button>
  );
}
