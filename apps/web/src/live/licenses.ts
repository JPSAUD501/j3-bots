// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The licenses that came with this copy of the web client, in the file its
 * packaging wrote beside the page (scripts/notices.ts). Empty when it carries
 * none, as one built from source. The Licenses page decodes them, not this:
 * the decoder in a chunk of its own would split what every window shares, and
 * each would load more.
 */
export const carriedLicenses = (): Promise<string> =>
  // @effect-diagnostics-next-line globalFetch:off
  fetch("/licenses.json").then((response) => (response.ok ? response.text() : ""));
