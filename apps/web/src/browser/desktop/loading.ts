// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopBrowserTab } from "@j3-bots/desktop-bridge";

// What the bar and the page area say about a page on its way, and about one
// that did not open: its host as typed, whether the connection to it is
// secure, and why it failed, from Chromium's network error.

/** The host of an `http:` or `https:` address with its port, as typed: no `www.`. Empty for any other. */
export const hostOf = (url: string): string => {
  const parsed = URL.parse(url);
  if (parsed === null || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) return "";
  return parsed.host.startsWith("www.") ? parsed.host.slice(4) : parsed.host;
};

/** This computer's own names: Chromium counts a plain `http:` page there as safe. */
const LOOPBACK = /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** Chromium's certificate errors: -200 to -299. */
const isCertificateError = (code: number) => code <= -200 && code > -300;

/**
 * Whether the bar says "Not secure" for the tab, as Chromium does: a plain
 * `http:` page anywhere but this computer, and an address whose certificate
 * this browser could not trust, failed or gone past (`dangerous`, in red).
 * A site that gave no secure connection, whose page waits for the person to
 * go on, is one of the first. Nothing is said of a page on its way: a plain
 * address may well open securely.
 */
export const notSecure = (tab: DesktopBrowserTab): "plain" | "dangerous" | null => {
  if (tab.failed !== null)
    return isCertificateError(tab.failed.code)
      ? "dangerous"
      : tab.failed.unsecured
        ? "plain"
        : null;
  if (tab.pending !== null) return null;
  if (tab.unsafe) return "dangerous";
  const parsed = URL.parse(tab.url);
  return parsed !== null && parsed.protocol === "http:" && !LOOPBACK.test(parsed.hostname)
    ? "plain"
    : null;
};

/** Why a page did not open, in the words the page area has for it. */
export type FailedCause =
  | "unsecured"
  | "certificate"
  | "notFound"
  | "refused"
  | "timedOut"
  | "offline"
  | "interrupted"
  | "insecure"
  | "other";

/**
 * The cause of what `failed` a page, by Chromium's network error (net/base/net_error_list.h), but
 * for a site with no secure connection, which the browser did not open by itself.
 */
export const failedCause = ({
  code,
  unsecured,
}: NonNullable<DesktopBrowserTab["failed"]>): FailedCause => {
  if (unsecured) return "unsecured";
  if (isCertificateError(code)) return "certificate";
  switch (code) {
    case -105: // NAME_NOT_RESOLVED
    case -137: // NAME_RESOLUTION_FAILED
      return "notFound";
    case -102: // CONNECTION_REFUSED
      return "refused";
    case -7: // TIMED_OUT
    case -118: // CONNECTION_TIMED_OUT
      return "timedOut";
    case -106: // INTERNET_DISCONNECTED
      return "offline";
    case -21: // NETWORK_CHANGED
    case -100: // CONNECTION_CLOSED
    case -101: // CONNECTION_RESET
    case -324: // EMPTY_RESPONSE
      return "interrupted";
    case -107: // SSL_PROTOCOL_ERROR
    case -113: // SSL_VERSION_OR_CIPHER_MISMATCH
    case -117: // BAD_SSL_CLIENT_AUTH_CERT
      return "insecure";
    default:
      return "other";
  }
};
