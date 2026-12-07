// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopBrowserCommand, DesktopDownload } from "@j3-bots/desktop-bridge";
import { PauseIcon, PlayIcon, XIcon } from "lucide-react";
import { useI18n } from "../../app/context";
import { Icon } from "../../components/ui/icon";
import { cn } from "../../lib/cn";
import { control } from "./controls";
import { durationText, secondsLeft, sizeText } from "./state";

// What the downloads bubble and the downloads page share: the line that says
// where a download is, its ring, and what can be done with it.

/** What a download's line says: how far it came and how long it has left, or how it ended. */
export function useDownloadStatus() {
  const { t, locale } = useI18n();
  return (download: DesktopDownload) => {
    const received = sizeText(download.received, locale);
    const progress =
      download.total > 0
        ? t("desktopBrowser.downloads.progress", {
            received,
            total: sizeText(download.total, locale),
          })
        : received;
    const left = secondsLeft(download);
    const status =
      download.danger !== null
        ? t(
            download.danger === "file"
              ? "desktopBrowser.downloads.dangerFile"
              : "desktopBrowser.downloads.dangerInsecure",
          )
        : download.state === "progressing"
          ? left === null
            ? progress
            : t("desktopBrowser.downloads.progressLeft", {
                progress,
                time: durationText(left, locale),
              })
          : download.state === "paused"
            ? t("desktopBrowser.downloads.paused", { progress })
            : download.state === "completed"
              ? sizeText(download.total || download.received, locale)
              : t(
                  download.state === "cancelled"
                    ? "desktopBrowser.downloads.cancelled"
                    : "desktopBrowser.downloads.failed",
                );
    return download.by === "bot" ? t("desktopBrowser.downloads.byBot", { status }) : status;
  };
}

/** Whether the person may open `download`'s file: theirs, in, and not waiting on a warning. */
export const openable = (download: DesktopDownload) =>
  download.inDownloads && download.state === "completed" && download.danger === null;

/** Whether `download` can be started again from its address, as Chrome's Retry does. */
const retriable = (download: DesktopDownload) =>
  download.by === "person" &&
  download.danger === null &&
  download.url !== "" &&
  (download.state === "cancelled" || (download.state === "interrupted" && !download.resumable));

/** How far it came, as a ring: filled to its share, or a quarter turning while its size is not known. */
export function DownloadRing({
  progress,
  size,
  muted = false,
}: {
  /** From 0 to 1, or `"unknown"`. */
  readonly progress: number | "unknown";
  /** Its width, in pixels. */
  readonly size: number;
  /** Paused: drawn in the quiet color. */
  readonly muted?: boolean;
}) {
  const width = 2;
  const radius = (size - width) / 2;
  const around = 2 * Math.PI * radius;
  const known = progress !== "unknown";
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={cn(
        "pointer-events-none absolute inset-0 m-auto -rotate-90",
        !known && "animate-spin [animation-duration:1.2s] motion-reduce:animate-none",
      )}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={width}
        className="stroke-border"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={width}
        strokeLinecap="round"
        strokeDasharray={around}
        strokeDashoffset={around * (1 - (known ? progress : 0.25))}
        className={cn(
          "transition-[stroke-dashoffset] duration-(--duration-state) ease-out motion-reduce:transition-none",
          muted ? "stroke-muted-foreground" : "stroke-foreground",
        )}
      />
    </svg>
  );
}

/**
 * How far it came, as a bar: filled to its share, or, while its size is not
 * known, a stretch that sweeps across it, as Chrome's downloads page draws one.
 */
export function DownloadBar({ download }: { readonly download: DesktopDownload }) {
  const known = download.total > 0;
  return (
    <span
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={known ? download.total : undefined}
      aria-valuenow={known ? download.received : undefined}
      className="relative block h-1 overflow-hidden rounded-full bg-muted"
    >
      <span
        className={cn(
          "absolute inset-y-0 start-0 rounded-full",
          download.state === "paused" ? "bg-muted-foreground" : "bg-foreground",
          known
            ? "transition-[width] duration-(--duration-state) ease-out motion-reduce:transition-none"
            : "w-1/3 animate-[download-sweep_1.4s_linear_infinite] motion-reduce:animate-none rtl:[animation-direction:reverse]",
        )}
        style={
          known
            ? { width: `${Math.min(100, (download.received / download.total) * 100)}%` }
            : undefined
        }
      />
    </span>
  );
}

/** A small text button of a download's row. */
const textButton =
  "pressable h-7 shrink-0 rounded-full px-2.5 text-xs font-medium hover:bg-muted outline-none focus-visible:outline-2 focus-visible:outline-accent";

/**
 * What can be done with `download` now, at the end of its row: keep or
 * discard it after a warning, pause or resume it, cancel it, resume or retry
 * it after it stopped. Opening it and showing it in its folder are the row's own.
 */
export function DownloadControls({
  download,
  command,
}: {
  readonly download: DesktopDownload;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t } = useI18n();
  const { id, name } = download;
  const mine = download.by === "person";
  if (download.danger !== null) {
    return (
      <>
        <button
          type="button"
          className={textButton}
          onClick={() => command({ _tag: "keepDownload", id })}
        >
          {t("desktopBrowser.downloads.keep")}
        </button>
        <button
          type="button"
          className={cn(textButton, "text-destructive")}
          onClick={() => command({ _tag: "discardDownload", id })}
        >
          {t("desktopBrowser.downloads.discard")}
        </button>
      </>
    );
  }
  const live = download.state === "progressing" || download.state === "paused";
  return (
    <>
      {mine && download.state === "progressing" && (
        <button
          type="button"
          className={cn(control, "size-7")}
          aria-label={t("desktopBrowser.downloads.pauseNamed", { name })}
          title={t("desktopBrowser.downloads.pause")}
          onClick={() => command({ _tag: "pauseDownload", id })}
        >
          <Icon icon={PauseIcon} size="sm" />
        </button>
      )}
      {mine && download.state === "paused" && (
        <button
          type="button"
          className={cn(control, "size-7")}
          aria-label={t("desktopBrowser.downloads.resumeNamed", { name })}
          title={t("desktopBrowser.downloads.resume")}
          onClick={() => command({ _tag: "resumeDownload", id })}
        >
          <Icon icon={PlayIcon} size="sm" />
        </button>
      )}
      {live && (
        <button
          type="button"
          className={cn(control, "size-7")}
          aria-label={t("desktopBrowser.downloads.cancelNamed", { name })}
          title={t("desktopBrowser.downloads.cancel")}
          onClick={() => command({ _tag: "cancelDownload", id })}
        >
          <Icon icon={XIcon} size="sm" />
        </button>
      )}
      {mine && download.state === "interrupted" && download.resumable && (
        <button
          type="button"
          className={textButton}
          onClick={() => command({ _tag: "resumeDownload", id })}
        >
          {t("desktopBrowser.downloads.resume")}
        </button>
      )}
      {retriable(download) && (
        <button
          type="button"
          className={textButton}
          onClick={() => command({ _tag: "retryDownload", id })}
        >
          {t("desktopBrowser.downloads.retry")}
        </button>
      )}
    </>
  );
}
