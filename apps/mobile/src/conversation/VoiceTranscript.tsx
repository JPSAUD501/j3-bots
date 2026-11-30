// SPDX-License-Identifier: AGPL-3.0-or-later
import type { AttachmentTranscript } from "@j3-bots/contracts";
import { View } from "react-native";
import { useI18n } from "../i18n.ts";
import { Text } from "../text.tsx";

/**
 * A voice message's words, under its file: what the server wrote down for
 * its bot, in a bubble of the person's own, or a line saying it wrote
 * nothing down and why.
 */
export function VoiceTranscript({
  transcript,
  maxWidth,
}: {
  readonly transcript: AttachmentTranscript;
  readonly maxWidth: number;
}) {
  const { t } = useI18n();
  if (transcript._tag === "none") {
    return (
      <Text style={{ maxWidth }} className="px-1 text-xs text-muted-foreground">
        {t(transcript.reason === "not-set-up" ? "file.voice.notSetUp" : "file.voice.failed")}
      </Text>
    );
  }
  return (
    <View style={{ maxWidth }} className="gap-0.5 rounded-bubble bg-bubble-operator px-3.5 py-2">
      <Text selectable className="text-lg text-bubble-operator-foreground">
        {transcript.text}
      </Text>
      <Text className="text-xs text-bubble-operator-foreground opacity-70">
        {t("file.voice.transcribed")}
      </Text>
    </View>
  );
}
