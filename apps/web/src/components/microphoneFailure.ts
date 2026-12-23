// SPDX-License-Identifier: AGPL-3.0-or-later
import type { I18n } from "@j3-bots/i18n";

/** Why the microphone did not open. */
export type MicrophoneFailure = "denied" | "no-microphone" | "failed";

/** Why the microphone did not open, and what the operator does about it. */
export const microphoneFailureWords = (
  reason: MicrophoneFailure,
  app: "browser" | "desktop",
  { t }: I18n,
): string =>
  reason === "denied"
    ? t(app === "desktop" ? "dictation.denied.desktop" : "dictation.denied.browser")
    : t(reason === "no-microphone" ? "dictation.noMicrophone" : "dictation.microphoneFailed");
