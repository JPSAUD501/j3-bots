// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AttachmentTranscript } from "@j3-bots/contracts";
import { useI18n } from "../app/context";

/**
 * A voice message's words, under its file: what the server wrote down for
 * its bot, in a bubble of the person's own, or a line saying it wrote
 * nothing down and why.
 */
export function VoiceTranscript({ transcript }: { transcript: AttachmentTranscript }) {
  const { t } = useI18n();
  if (transcript._tag === "none") {
    return (
      <p className="max-w-full px-1 text-2xs text-muted-foreground">
        {t(transcript.reason === "not-set-up" ? "file.voice.notSetUp" : "file.voice.failed")}
      </p>
    );
  }
  return (
    <div className="flex max-w-full flex-col gap-0.5 rounded-bubble bg-bubble-operator px-3.5 py-2 text-base text-bubble-operator-foreground pointer-coarse:text-lg">
      <p className="whitespace-pre-wrap break-words">{transcript.text}</p>
      <p className="text-2xs opacity-70">{t("file.voice.transcribed")}</p>
    </div>
  );
}
