// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";

// Protected video in the desktop app's browser (decision 0177): the Widevine
// Content Decryption Module, which the app downloads as it first starts and
// keeps in its user data, as Settings → Browser shows it. The main process
// holds it; the page asks.

/**
 * Why the module could not be set up: Google's update service could not be
 * reached, or anything else failed. The app tries again as it next starts.
 */
export const ProtectedMediaFailure = Schema.Literals(["unreachable", "failed"]);
export type ProtectedMediaFailure = typeof ProtectedMediaFailure.Type;

export const ProtectedMediaState = Schema.Union([
  /** Being downloaded, or checked: pages the browser opens meanwhile wait for it. */
  Schema.TaggedStruct("settingUp", {}),
  /** Installed: pages play protected video. */
  Schema.TaggedStruct("ready", { version: Schema.String.check(Schema.isMaxLength(64)) }),
  /** Not installed: pages that ask for it are told it is not supported. */
  Schema.TaggedStruct("failed", { reason: ProtectedMediaFailure }),
]);
export type ProtectedMediaState = typeof ProtectedMediaState.Type;
