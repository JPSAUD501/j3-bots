// SPDX-License-Identifier: AGPL-3.0-or-later
import { useJ3Client } from "@j3-bots/client-runtime/react";
import { extensionCardText, extensionWords } from "@j3-bots/client-runtime/wording";
import type { BrowserExtensionAskEntry } from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import { Puzzle } from "lucide-react-native";
import { Image, View } from "react-native";
import { useI18n } from "../i18n.ts";
import { useBotProfiles } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { Button } from "../ui.tsx";
import { CardFrame, useOutcomeFocus, useSubmitting, useTold } from "./CardFrame.tsx";
import { Icon } from "../components/Icon.tsx";

type Ask = BrowserExtensionAskEntry["ask"];
type Closed = Exclude<BrowserExtensionAskEntry["status"], "pending">;

/** The card's words, by what the bot asks. */
const WORDS: Record<
  Ask,
  {
    readonly title: KeyWith<"name">;
    readonly asks: KeyWith<"bot">;
    readonly no: KeyWith;
    readonly yes: KeyWith;
    readonly closed: Record<Closed, KeyWith<"name">>;
  }
> = {
  add: {
    title: "extensionAsk.add.title",
    asks: "extensionAsk.add.asks",
    no: "extensionAsk.add.no",
    yes: "extensionAsk.add.yes",
    closed: {
      done: "extensionAsk.add.done",
      declined: "extensionAsk.add.declined",
      withdrawn: "extensionAsk.add.withdrawn",
    },
  },
  remove: {
    title: "extensionAsk.remove.title",
    asks: "extensionAsk.remove.asks",
    no: "extensionAsk.remove.no",
    yes: "extensionAsk.remove.yes",
    closed: {
      done: "extensionAsk.remove.done",
      declined: "extensionAsk.remove.declined",
      withdrawn: "extensionAsk.remove.withdrawn",
    },
  },
};

/**
 * A bot asks before an extension from the Chrome Web Store is added to the
 * person's browsers, or removed from them (decision 0129), with what the
 * review before the person adds one shows: what it is, where it comes from
 * and what it could reach. Nothing changes until they say yes, here or on
 * another device; once answered, the card says how it ended, quietly.
 */
export function ExtensionAskCard({ entry }: { readonly entry: BrowserExtensionAskEntry }) {
  const i18n = useI18n();
  const { t } = i18n;
  const client = useJ3Client();
  const told = useTold();
  const submitting = useSubmitting(entry.id);
  const pending = entry.status === "pending";
  const { outcome, answered } = useOutcomeFocus(pending);
  const bot = useBotProfiles().get(entry.author.botId)?.profile.name ?? t("bot.unknown");
  const { extension } = entry;
  const { name, description } = extensionCardText(extension, i18n.locale);
  const words = WORDS[entry.ask];
  const reach = extensionWords(i18n);
  const asks = reach.asks(extension);
  const answer = (yes: boolean) => {
    if (submitting) return;
    answered();
    told(client.answerCard(entry.id, yes ? { _tag: "browser-extension" } : { _tag: "dismiss" }));
  };
  return (
    <CardFrame icon={Puzzle} title={t(words.title, { name })} attention={pending}>
      <View className="flex-row items-center gap-3">
        {extension.icon === null ? (
          <Icon icon={Puzzle} size="2xl" color="accent-muted-foreground" />
        ) : (
          <Image source={{ uri: extension.icon }} style={{ width: 32, height: 32 }} />
        )}
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-base font-medium text-foreground">
            {name}
          </Text>
          <Text className="text-xs text-muted-foreground">
            {t("desktopBrowser.extensions.review.from", { version: extension.version })}
          </Text>
        </View>
      </View>
      {pending ? (
        <>
          <Text className="text-sm text-foreground">{t(words.asks, { bot })}</Text>
          {description !== "" && (
            <Text className="text-sm text-muted-foreground">{description}</Text>
          )}
          <View className="gap-0.5">
            <Text className="text-sm text-foreground">{reach.sites(extension)}</Text>
            {asks !== null && <Text className="text-sm text-foreground">{asks}</Text>}
            {reach.missing(extension).map((sentence) => (
              <Text key={sentence} className="text-sm text-muted-foreground">
                {sentence}
              </Text>
            ))}
          </View>
          <View className="flex-row flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              label={t(words.no)}
              held={submitting}
              onPress={() => answer(false)}
            />
            <Button
              variant={entry.ask === "add" ? "primary" : "destructive"}
              label={t(words.yes)}
              held={submitting}
              onPress={() => answer(true)}
            />
          </View>
        </>
      ) : (
        <Text ref={outcome} className="text-xs text-muted-foreground">
          {t(words.closed[entry.status], { name })}
        </Text>
      )}
    </CardFrame>
  );
}
