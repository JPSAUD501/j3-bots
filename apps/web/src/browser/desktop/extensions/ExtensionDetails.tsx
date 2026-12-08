// SPDX-License-Identifier: AGPL-3.0-or-later
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { DesktopExtension } from "@j3-bots/desktop-bridge/extensions";
import type { KeyWith } from "@j3-bots/i18n";
import { ArrowLeftIcon } from "lucide-react";
import { useId } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { ChoiceIndicator, choiceRow } from "../../../components/ui/choice";
import { Icon } from "../../../components/ui/icon";
import { cn } from "../../../lib/cn";
import type { InternalPageProps } from "../internal/InternalPage";
import { ExtensionIcon } from "./ExtensionFacts";
import { SiteList } from "./SiteList";

// An extension's details, as Chrome's page for one has them, with where it
// may read and change sites (decision 0180): on every site it asks for, or
// on the sites the person names. Chrome's third choice, on click, waits for
// a grant at run time the browser can't give, so it shows, and is off.

type Choice = "click" | "specific" | "all";

const CHOICES: ReadonlyArray<{ readonly choice: Choice; readonly label: KeyWith }> = [
  { choice: "click", label: "desktopBrowser.extensions.siteAccess.onClick" },
  { choice: "specific", label: "desktopBrowser.extensions.siteAccess.specific" },
  { choice: "all", label: "desktopBrowser.extensions.siteAccess.all" },
];

const isChoice = (value: unknown): value is Choice => CHOICES.some((each) => each.choice === value);

export function ExtensionDetails({
  extension,
  runs,
  command,
  onBack,
}: {
  readonly extension: DesktopExtension;
  /** The browser runs extensions, so their settings can change. */
  readonly runs: boolean;
  readonly command: InternalPageProps["command"];
  readonly onBack: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const access = extension.siteAccess;
  const readOnly = !runs || extension.siteAccessFixed;
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t("desktopBrowser.extensions.details.back")}
          onClick={onBack}
        >
          <Icon icon={ArrowLeftIcon} />
        </Button>
        <ExtensionIcon icon={extension.icon} className="size-8" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h1 className="display-type truncate text-xl">{extension.name}</h1>
          <p className="text-sm text-muted-foreground">
            {t("desktopBrowser.extensions.details.version", { version: extension.version })}
          </p>
        </div>
      </header>
      {extension.description !== "" && <p className="text-sm">{extension.description}</p>}
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id={`${id}-title`} className="font-medium">
            {t("desktopBrowser.extensions.siteAccess")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t(
              extension.hosts.length === 0
                ? "desktopBrowser.extensions.siteAccess.asksNone"
                : extension.siteAccessFixed
                  ? "desktopBrowser.extensions.siteAccess.fixed"
                  : "desktopBrowser.extensions.siteAccess.description",
            )}
          </p>
        </div>
        {extension.hosts.length > 0 && (
          <>
            <RadioGroup
              aria-labelledby={`${id}-title`}
              value={access._tag}
              onValueChange={(picked: unknown) => {
                if (!isChoice(picked) || picked === "click" || picked === access._tag) return;
                command({
                  _tag: "setExtensionSiteAccess",
                  extension: extension.id,
                  access: picked === "all" ? { _tag: "all" } : { _tag: "specific", sites: [] },
                });
              }}
              readOnly={readOnly}
              className="flex flex-col gap-2"
            >
              {CHOICES.map(({ choice, label }) => (
                <Radio.Root
                  key={choice}
                  value={choice}
                  disabled={choice === "click"}
                  className={cn(
                    choiceRow,
                    "group/option hover:bg-muted data-checked:border-foreground/60 data-checked:bg-muted data-disabled:opacity-60 data-disabled:hover:bg-transparent data-readonly:hover:bg-transparent",
                  )}
                >
                  <ChoiceIndicator shape="round">
                    <Radio.Indicator className="size-2 rounded-pill bg-background" />
                  </ChoiceIndicator>
                  <span className="flex flex-col">
                    <span>{t(label)}</span>
                    {choice === "click" && (
                      <span className="text-xs text-muted-foreground">
                        {t("desktopBrowser.extensions.siteAccess.onClick.unavailable")}
                      </span>
                    )}
                  </span>
                </Radio.Root>
              ))}
            </RadioGroup>
            {access._tag === "specific" && (
              <div className="flex flex-col gap-2">
                <h3 id={`${id}-sites`} className="text-sm font-medium">
                  {t("desktopBrowser.extensions.siteAccess.sites")}
                </h3>
                <SiteList
                  sites={access.sites}
                  readOnly={readOnly}
                  empty={t("desktopBrowser.extensions.siteAccess.noSites")}
                  labelledBy={`${id}-sites`}
                  onChange={(sites) =>
                    command({
                      _tag: "setExtensionSiteAccess",
                      extension: extension.id,
                      access: { _tag: "specific", sites },
                    })
                  }
                />
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
