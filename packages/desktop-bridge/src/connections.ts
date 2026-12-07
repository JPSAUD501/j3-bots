// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";

// How the desktop app looks sites' names up (decision 0161): over an
// encrypted connection or not, as Chrome's "Use secure DNS" sets it.

/** The longest DNS-over-HTTPS template the app keeps. */
const MAX_TEMPLATE_LENGTH = 2000;

/**
 * A DNS-over-HTTPS service's address, as RFC 8484 writes it: an `https:`
 * address, which may end in the `{?dns}` template variable.
 */
export const SecureDnsTemplate = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_TEMPLATE_LENGTH),
  Schema.makeFilter((template: string) => {
    const parsed = URL.parse(template.replace(/\{\?dns\}$/, ""));
    return (
      (parsed !== null &&
        parsed.protocol === "https:" &&
        parsed.hostname !== "" &&
        parsed.username === "" &&
        parsed.password === "" &&
        parsed.hash === "") ||
      "an https: address"
    );
  }),
);
export type SecureDnsTemplate = typeof SecureDnsTemplate.Type;

/**
 * How names are looked up: never over an encrypted connection (`off`); over
 * one when the computer's own DNS service offers it, and as before when it
 * does not (`automatic`, Chromium's own default); or only through the
 * service at `template`, and nothing when it does not answer (`service`).
 */
export const SecureDns = Schema.Union([
  Schema.TaggedStruct("off", {}),
  Schema.TaggedStruct("automatic", {}),
  Schema.TaggedStruct("service", { template: SecureDnsTemplate }),
]);
export type SecureDns = typeof SecureDns.Type;

/** How the desktop app connects to sites: how it looks their names up, as the person chose. */
export const BrowserConnections = Schema.Struct({ secureDns: SecureDns });
export type BrowserConnections = typeof BrowserConnections.Type;
