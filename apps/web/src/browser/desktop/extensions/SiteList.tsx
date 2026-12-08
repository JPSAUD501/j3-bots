// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BrowserExtensionSite, MAX_BROWSER_EXTENSION_SITES } from "@j3-bots/contracts";
import { siteFromInput, siteShown } from "@j3-bots/desktop-bridge/extensions";
import { PencilIcon, XIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { lineField } from "../../../components/ui/field";
import { Icon } from "../../../components/ui/icon";
import { cn } from "../../../lib/cn";

// A list of sites the person keeps for extensions (decision 0180), as
// Chrome's extension pages have them: each site with its edit and remove
// buttons, and a field that adds one. A site is typed as an address's host,
// `*.` before it for the hosts under it too.

export function SiteList({
  sites,
  onChange,
  readOnly,
  empty,
  labelledBy,
}: {
  readonly sites: ReadonlyArray<BrowserExtensionSite>;
  readonly onChange: (sites: ReadonlyArray<BrowserExtensionSite>) => void;
  readonly readOnly: boolean;
  /** What the list says while it holds no site. */
  readonly empty: string;
  /** The id of the text that names the list. */
  readonly labelledBy: string;
}) {
  const [editing, setEditing] = useState<BrowserExtensionSite | null>(null);
  const put = (site: BrowserExtensionSite, instead: BrowserExtensionSite | null) =>
    onChange([...new Set(sites.map((each) => (each === instead ? site : each)).concat(site))]);
  return (
    <div className="flex flex-col gap-2">
      {sites.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul aria-labelledby={labelledBy} className="flex flex-col divide-y divide-border">
          {sites.map((site) =>
            editing === site ? (
              <li key={site} className="py-1.5">
                <SiteField
                  initial={siteShown(site)}
                  submit="save"
                  onSite={(edited) => {
                    put(edited, site);
                    setEditing(null);
                  }}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <SiteRow
                key={site}
                site={site}
                readOnly={readOnly}
                onEdit={() => setEditing(site)}
                onRemove={() => onChange(sites.filter((each) => each !== site))}
              />
            ),
          )}
        </ul>
      )}
      {!readOnly && editing === null && sites.length < MAX_BROWSER_EXTENSION_SITES && (
        <SiteField initial="" submit="add" onSite={(site) => put(site, null)} />
      )}
    </div>
  );
}

function SiteRow({
  site,
  readOnly,
  onEdit,
  onRemove,
}: {
  readonly site: BrowserExtensionSite;
  readonly readOnly: boolean;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
}) {
  const { t } = useI18n();
  const shown = siteShown(site);
  return (
    <li className="flex min-h-9 items-center gap-1 text-sm">
      <span className="min-w-0 flex-1 truncate">{shown}</span>
      {!readOnly && (
        <>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("desktopBrowser.extensions.sites.edit", { site: shown })}
            onClick={onEdit}
          >
            <Icon icon={PencilIcon} />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={t("desktopBrowser.extensions.sites.remove", { site: shown })}
            onClick={onRemove}
          >
            <Icon icon={XIcon} />
          </Button>
        </>
      )}
    </li>
  );
}

/** A field that takes one site, refusing text that names none. */
function SiteField({
  initial,
  submit,
  onSite,
  onCancel,
}: {
  readonly initial: string;
  readonly submit: "add" | "save";
  readonly onSite: (site: BrowserExtensionSite) => void;
  readonly onCancel?: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [text, setText] = useState(initial);
  const [refused, setRefused] = useState(false);
  const send = (event: FormEvent) => {
    event.preventDefault();
    const site = siteFromInput(text);
    if (site === null) {
      setRefused(true);
      return;
    }
    onSite(site);
    setText("");
    setRefused(false);
  };
  return (
    <form className="flex flex-col gap-1" onSubmit={send}>
      <div className="flex gap-2">
        <input
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setRefused(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && onCancel !== undefined) onCancel();
          }}
          aria-label={t("desktopBrowser.extensions.sites.field")}
          aria-invalid={refused || undefined}
          aria-describedby={refused ? id : undefined}
          placeholder={t("desktopBrowser.extensions.sites.placeholder")}
          className={cn(lineField, "min-w-0 flex-1 px-3")}
          spellCheck={false}
          autoComplete="off"
          autoFocus={submit === "save"}
        />
        <Button type="submit" disabled={text.trim() === ""}>
          {t(
            submit === "add"
              ? "desktopBrowser.extensions.sites.add"
              : "desktopBrowser.extensions.sites.save",
          )}
        </Button>
        {onCancel !== undefined && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t("desktopBrowser.extensions.cancel")}
          </Button>
        )}
      </div>
      {refused && (
        <p id={id} className="text-xs text-blocked">
          {t("desktopBrowser.extensions.sites.invalid")}
        </p>
      )}
    </form>
  );
}
