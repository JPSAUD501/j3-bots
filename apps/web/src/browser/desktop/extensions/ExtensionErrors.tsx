// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  DesktopExtension,
  ExtensionError,
  ExtensionErrors as Errors,
} from "@j3-bots/desktop-bridge/extensions";
import { ArrowLeftIcon, CircleAlertIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { Icon } from "../../../components/ui/icon";
import type { DesktopExtensionsBridge } from "../../../live/desktopExtensions";
import type { InternalPageProps } from "../internal/InternalPage";

// An extension's errors, as Chrome's Errors page lists them: what it said,
// where, and how many times, the latest first, each to clear, or all at once.

export function ExtensionErrors({
  extension,
  bridge,
  command,
  onBack,
}: {
  readonly extension: DesktopExtension;
  readonly bridge: DesktopExtensionsBridge;
  readonly command: InternalPageProps["command"];
  readonly onBack: () => void;
}) {
  const { t } = useI18n();
  const [errors, setErrors] = useState<Errors | null>(null);
  // Read again each time the extensions change: a new error, or one again, comes with them.
  useEffect(() => {
    let live = true;
    void bridge.errors(extension.id).then((now) => {
      if (live && now !== null) setErrors(now);
    });
    return () => {
      live = false;
    };
  }, [bridge, extension]);
  const clear = (error: number | null) =>
    command({ _tag: "clearExtensionErrors", extension: extension.id, error });
  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-center gap-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t("desktopBrowser.extensions.errors.back")}
          onClick={onBack}
        >
          <Icon icon={ArrowLeftIcon} className="rtl:-scale-x-100" />
        </Button>
        <h1 className="display-type min-w-0 flex-1 truncate text-xl">
          {t("desktopBrowser.extensions.errors.title", { name: extension.name })}
        </h1>
        {errors !== null && errors.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => clear(null)}>
            {t("desktopBrowser.extensions.errors.clearAll")}
          </Button>
        )}
      </header>
      {errors !== null && errors.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t("desktopBrowser.extensions.errors.none")}
        </p>
      )}
      {errors !== null && errors.length > 0 && (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border text-sm">
          {errors.map((error) => (
            <Row
              key={error.id}
              extension={extension}
              error={error}
              onClear={() => clear(error.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** A file of `extension`'s own by its path in it, as Chrome names it; any other by its whole address. */
const fileName = (extension: DesktopExtension, url: string) => {
  const parsed = URL.parse(url);
  return parsed?.protocol === "chrome-extension:" && parsed.host === extension.id
    ? parsed.pathname.slice(1)
    : url;
};

function Row({
  extension,
  error,
  onClear,
}: {
  readonly extension: DesktopExtension;
  readonly error: ExtensionError;
  readonly onClear: () => void;
}) {
  const { t, plural } = useI18n();
  const { source } = error;
  return (
    <li className="flex items-start gap-3 p-3">
      <Icon icon={CircleAlertIcon} className="mt-0.5 shrink-0 text-blocked" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-mono text-xs break-words whitespace-pre-wrap">{error.message}</p>
        <p className="truncate text-xs text-muted-foreground">
          {error.from === "worker"
            ? t("desktopBrowser.extensions.errors.worker")
            : error.from === "load"
              ? t("desktopBrowser.extensions.errors.load")
              : t("desktopBrowser.extensions.errors.page", { page: error.page ?? "" })}
        </p>
        {source !== null && (
          <p className="truncate text-xs text-muted-foreground">
            {t("desktopBrowser.extensions.errors.source", {
              url: fileName(extension, source.url),
              line: String(source.line),
            })}
          </p>
        )}
      </div>
      {error.count > 1 && (
        <span className="mt-0.5 shrink-0 text-xs tabular-nums text-muted-foreground">
          {plural("desktopBrowser.extensions.errors.times", error.count)}
        </span>
      )}
      <Button
        size="icon-sm"
        variant="ghost"
        className="-my-1.5"
        aria-label={t("desktopBrowser.extensions.errors.clear")}
        onClick={onClear}
      >
        <Icon icon={Trash2Icon} />
      </Button>
    </li>
  );
}
