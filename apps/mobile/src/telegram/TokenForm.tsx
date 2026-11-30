// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IntentResult } from "@j3-bots/client-runtime";
import type { TelegramToken, TelegramTokenSaved } from "@j3-bots/contracts";
import * as Redacted from "effect/Redacted";
import { useState } from "react";
import { View } from "react-native";
import { Problem } from "../components/form.tsx";
import { usePresentation } from "../presentation.tsx";
import { SecretField } from "../secrets/SecretsForms.tsx";
import { Button } from "../ui.tsx";
import { refusalText } from "./telegram.ts";

/**
 * A token pasted from BotFather, and Save, which checks it with Telegram
 * first. The field never shows a token back: it empties once one is saved.
 * Why Telegram refused one, or that saving failed, shows under it.
 */
export function TokenForm({
  hint,
  save,
  onSaved,
}: {
  /** What the token is for, under the field. */
  readonly hint?: string;
  readonly save: (token: TelegramToken) => Promise<IntentResult<TelegramTokenSaved>>;
  readonly onSaved?: () => void;
}) {
  const i18n = usePresentation().i18n;
  const { t } = i18n;
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = () => {
    const token = text.trim();
    if (token === "" || saving) return;
    setSaving(true);
    setProblem(null);
    void save(Redacted.make(token)).then((result) => {
      setSaving(false);
      if (result._tag === "failed") setProblem(t("telegram.failed"));
      else if (result.value._tag === "refused") setProblem(refusalText(result.value.reason, i18n));
      else {
        setText("");
        onSaved?.();
      }
    });
  };
  return (
    <View className="gap-2">
      <SecretField
        label={t("telegram.token.label")}
        value={text}
        onChange={setText}
        hint={hint}
        invalid={problem !== null}
        editable={!saving}
        onSubmit={submit}
      />
      <Problem>{problem}</Problem>
      <View className="items-start">
        <Button
          variant="primary"
          label={saving ? t("telegram.token.saving") : t("telegram.token.save")}
          disabled={text.trim() === ""}
          held={saving}
          onPress={submit}
        />
      </View>
    </View>
  );
}
