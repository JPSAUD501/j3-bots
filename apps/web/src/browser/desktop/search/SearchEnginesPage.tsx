// SPDX-License-Identifier: AGPL-3.0-or-later
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import type { SearchEngine, SearchEngineId } from "@j3-bots/desktop-bridge";
import { EllipsisIcon } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { Icon } from "../../../components/ui/icon";
import { MenuItem, MenuPopup, MenuSeparator } from "../../../components/ui/menu";
import type { InternalPageProps } from "../internal/InternalPage";
import { useDesktopBrowser } from "../state";
import { type EngineAsk, SearchEngineDialog } from "./SearchEngineDialog";

// The address bar's search engines, as Chrome's "Search engine" settings page
// lists them: those that come with the browser, one the default; then the
// person's own, "Site search", each searched with by typing its shortcut and
// Tab in the address bar, to add, change, remove or make the default.

export function SearchEnginesPage({ bridge, command }: InternalPageProps) {
  const { t } = useI18n();
  const state = useDesktopBrowser(bridge);
  const [asked, setAsked] = useState<EngineAsk | null>(null);
  if (state === null) return null;
  const { engines, engine: chosen } = state.addressBar;
  const builtIn = engines.filter((engine) => !engine.custom);
  const custom = engines.filter((engine) => engine.custom);
  const setDefault = (engine: SearchEngineId) => command({ _tag: "setSearchEngine", engine });
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
        <header className="flex flex-col gap-1">
          <h1 className="display-type text-xl">{t("desktopBrowser.search.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("desktopBrowser.search.description")}</p>
        </header>
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-medium">{t("desktopBrowser.search.engines")}</h2>
          <ul className="flex flex-col">
            {builtIn.map((engine) => (
              <EngineRow
                key={engine.id}
                engine={engine}
                chosen={engine.id === chosen}
                onDefault={() => setDefault(engine.id)}
                onEdit={null}
                onRemove={null}
              />
            ))}
          </ul>
        </section>
        <section className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <div className="flex min-w-0 flex-1 flex-col">
              <h2 className="text-sm font-medium">{t("desktopBrowser.search.siteSearch")}</h2>
              <p className="text-xs text-muted-foreground">
                {t("desktopBrowser.search.siteSearch.hint")}
              </p>
            </div>
            <Button size="sm" onClick={() => setAsked({ _tag: "add" })}>
              {t("desktopBrowser.search.add")}
            </Button>
          </div>
          {custom.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("desktopBrowser.search.none")}</p>
          ) : (
            <ul className="flex flex-col">
              {custom.map((engine) => (
                <EngineRow
                  key={engine.id}
                  engine={engine}
                  chosen={engine.id === chosen}
                  onDefault={() => setDefault(engine.id)}
                  onEdit={() => setAsked({ _tag: "edit", engine })}
                  onRemove={() => command({ _tag: "removeSearchEngine", engine: engine.id })}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
      <SearchEngineDialog
        engines={engines}
        asked={asked}
        onSave={(engine) => command({ _tag: "saveSearchEngine", engine })}
        onClose={() => setAsked(null)}
      />
    </div>
  );
}

/** One engine: its name, its shortcut and its address, and what can be done to it. */
function EngineRow({
  engine,
  chosen,
  onDefault,
  onEdit,
  onRemove,
}: {
  readonly engine: SearchEngine;
  readonly chosen: boolean;
  readonly onDefault: () => void;
  /** Changes it; `null` for one that comes with the browser. */
  readonly onEdit: (() => void) | null;
  readonly onRemove: (() => void) | null;
}) {
  const { t } = useI18n();
  return (
    <li className="flex min-h-12 items-center gap-3 rounded-md px-2 hover:bg-muted">
      <span className="flex min-w-0 flex-1 flex-col py-1.5 leading-tight">
        <span className="truncate text-sm">
          {chosen ? t("desktopBrowser.search.isDefault", { name: engine.name }) : engine.name}
        </span>
        <span className="truncate text-xs text-muted-foreground">{engine.keyword}</span>
      </span>
      <span className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground sm:block">
        {engine.url}
      </span>
      {!chosen && onEdit === null && (
        <button
          type="button"
          className="pressable h-7 shrink-0 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-muted-strong hover:text-foreground"
          onClick={onDefault}
        >
          {t("desktopBrowser.search.makeDefault")}
        </button>
      )}
      {onEdit !== null && (
        <MenuPrimitive.Root>
          <MenuPrimitive.Trigger
            className="pressable-round inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted-strong hover:text-foreground"
            aria-label={t("desktopBrowser.search.actions", { name: engine.name })}
          >
            <Icon icon={EllipsisIcon} />
          </MenuPrimitive.Trigger>
          <MenuPopup side="bottom" align="end">
            {!chosen && (
              <MenuItem onClick={onDefault}>{t("desktopBrowser.search.makeDefault")}</MenuItem>
            )}
            <MenuItem onClick={onEdit}>{t("desktopBrowser.search.edit")}</MenuItem>
            {!chosen && onRemove !== null && (
              <>
                <MenuSeparator />
                <MenuItem destructive onClick={onRemove}>
                  {t("desktopBrowser.search.remove")}
                </MenuItem>
              </>
            )}
          </MenuPopup>
        </MenuPrimitive.Root>
      )}
    </li>
  );
}
