// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserExtensionSite } from "@j3-bots/contracts";
import { ArrowLeftIcon } from "lucide-react";
import { useId } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { Icon } from "../../../components/ui/icon";
import type { InternalPageProps } from "../internal/InternalPage";
import { SiteList } from "./SiteList";

// The sites the person allows no extension on (decision 0180), as Chrome's
// chrome://extensions/sitePermissions keeps them. An extension that asks
// for every site keeps that ask, which a manifest can't narrow by one site:
// its own scripts stay off these sites, and the page says what remains.

export function SitePermissions({
  blocked,
  command,
  onBack,
}: {
  readonly blocked: ReadonlyArray<BrowserExtensionSite>;
  readonly command: InternalPageProps["command"];
  readonly onBack: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t("desktopBrowser.extensions.sitePermissions.back")}
          onClick={onBack}
        >
          <Icon icon={ArrowLeftIcon} />
        </Button>
        <h1 className="display-type min-w-0 flex-1 text-xl">
          {t("desktopBrowser.extensions.sitePermissions")}
        </h1>
      </header>
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id={`${id}-blocked`} className="font-medium">
            {t("desktopBrowser.extensions.blocked")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("desktopBrowser.extensions.blocked.description")}
          </p>
        </div>
        <SiteList
          sites={blocked}
          readOnly={false}
          empty={t("desktopBrowser.extensions.blocked.none")}
          labelledBy={`${id}-blocked`}
          onChange={(sites) => command({ _tag: "setBlockedSites", sites })}
        />
      </section>
    </div>
  );
}
