// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserCertificate, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import { ChevronDownIcon, LockIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useI18n } from "../../../app/context";
import { Icon } from "../../../components/ui/icon";
import { cn } from "../../../lib/cn";
import type { DesktopBrowserBridge } from "../../../live/desktop";
import { notSecure } from "../loading";

// How the tab's page came, first in its site's info: securely, with the
// certificate its site proved itself by a press away, or not, and what that
// means. A page of this computer's own has nothing to say of it, and one that
// came past a certificate error says so itself.

export function SiteConnection({
  bridge,
  tab,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly tab: DesktopBrowserTab;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [certificate, setCertificate] = useState<BrowserCertificate | null>(null);
  const secure = tab.failed === null && !tab.unsafe && tab.url.startsWith("https:");
  useEffect(() => {
    if (!secure) return;
    let gone = false;
    void bridge.certificate(tab.ref).then((given) => {
      if (!gone) setCertificate(given);
    });
    return () => {
      gone = true;
    };
  }, [bridge, secure, tab.ref]);

  if (!secure)
    return notSecure(tab) !== "plain" ? null : (
      <>
        <div className="flex flex-col gap-0.5 px-2.5 py-1.5">
          <p className="flex items-center gap-1.5">
            <Icon icon={TriangleAlertIcon} size="sm" className="text-muted-foreground" />
            {t("desktopBrowser.permissions.info.notSecure")}
          </p>
          <p className="text-xs text-pretty text-muted-foreground">
            {t("desktopBrowser.loading.notSecureHint")}
          </p>
        </div>
        <div className="my-1 h-px bg-border" />
      </>
    );

  const said = (
    <>
      <Icon icon={LockIcon} size="sm" className="text-muted-foreground" />
      <span className="flex-1">{t("desktopBrowser.permissions.info.secure")}</span>
    </>
  );
  const row = "flex h-8 w-full items-center gap-1.5 px-2.5 text-start";
  if (certificate === null)
    return (
      <>
        <p className={row}>{said}</p>
        <div className="my-1 h-px bg-border" />
      </>
    );
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const facts = [
    { name: t("desktopBrowser.permissions.info.certificate.name"), value: certificate.name },
    { name: t("desktopBrowser.permissions.info.certificate.issuer"), value: certificate.issuer },
    {
      name: t("desktopBrowser.permissions.info.certificate.from"),
      value: day.format(certificate.from),
    },
    {
      name: t("desktopBrowser.permissions.info.certificate.to"),
      value: day.format(certificate.to),
    },
  ].filter(({ value }) => value !== "");
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        className={cn(row, "ink rounded-md hover:bg-muted")}
        onClick={() => setOpen(!open)}
      >
        {said}
        <Icon
          icon={ChevronDownIcon}
          size="sm"
          className={cn("text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </button>
      <dl
        id={id}
        hidden={!open}
        className={cn("grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 px-2.5 py-1 text-xs", open && "grid")}
      >
        {facts.map(({ name, value }) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="my-1 h-px bg-border" />
    </>
  );
}
