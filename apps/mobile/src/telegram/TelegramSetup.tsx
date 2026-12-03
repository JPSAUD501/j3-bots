// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BOTFATHER_URL,
  HUB_NAME,
  suggestHubUsername,
  TELEGRAM_SETUP_STEPS,
  type TelegramSetupStep,
} from "@j3-bots/client-runtime/presentation";
import { useJ3Client } from "@j3-bots/client-runtime/react";
import type { TelegramHub } from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import * as Clipboard from "expo-clipboard";
import { Check } from "lucide-react-native";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";
import { Icon } from "../components/Icon.tsx";
import { PendingButton, Quiet } from "../components/form.tsx";
import { usePresentation } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { useSay } from "../toast.tsx";
import { Button } from "../ui.tsx";
import { openInTelegram } from "./telegram.ts";
import { TokenForm } from "./TokenForm.tsx";

const titles: Record<TelegramSetupStep, KeyWith> = {
  create: "telegram.setup.create",
  paste: "telegram.setup.paste",
  link: "telegram.setup.link",
};

/**
 * Setting Telegram up, as three steps with one open at a time: make the hub
 * in BotFather, paste its token, link the account through it. A step that is
 * done folds to its title, and opens again on a press, as to paste another
 * token; the open one is where the person is, as far as the server can tell
 * (`create` until there is a hub, then `link`), until they choose another.
 * On the phone each link to Telegram is a button: Telegram is right here.
 */
export function TelegramSetup({ hub }: { readonly hub: TelegramHub | null }) {
  const { t } = usePresentation().i18n;
  const [chosen, setChosen] = useState<TelegramSetupStep | null>(null);
  const open = chosen ?? (hub === null ? "create" : "link");
  return (
    <View>
      {TELEGRAM_SETUP_STEPS.map((step, index) => {
        const done = hub !== null && step !== "link";
        const reachable = hub !== null || step !== "link";
        return (
          <Step
            key={step}
            number={index + 1}
            title={t(titles[step])}
            done={done}
            open={open === step}
            last={index === TELEGRAM_SETUP_STEPS.length - 1}
            onOpen={reachable ? () => setChosen(step) : undefined}
            folded={step === "paste" && hub !== null ? <HubLine hub={hub} /> : undefined}
          >
            {step === "create" && <CreateHub onNext={() => setChosen("paste")} />}
            {step === "paste" && (
              <PasteToken onSaved={() => setChosen("link")} onBack={() => setChosen("create")} />
            )}
            {step === "link" && <LinkAccount />}
          </Step>
        );
      })}
    </View>
  );
}

/** One step: its number, or a check once done, and its title; what it asks, while open. */
function Step({
  number,
  title,
  done,
  open,
  last,
  onOpen,
  folded,
  children,
}: {
  readonly number: number;
  readonly title: string;
  readonly done: boolean;
  readonly open: boolean;
  readonly last: boolean;
  /** Opens it, for a step the person can take now. */
  readonly onOpen: (() => void) | undefined;
  /** What a folded step says under its title. */
  readonly folded?: ReactNode;
  readonly children: ReactNode;
}) {
  const { t } = usePresentation().i18n;
  const mark = done ? "bg-success/15" : open ? "bg-accent" : "bg-muted";
  const head = (
    <View className="min-h-11 flex-row items-center gap-3">
      <View className={`size-7 items-center justify-center rounded-full ${mark}`}>
        {done ? (
          <Icon icon={Check} size="sm" color="accent-success" />
        ) : (
          <Text
            className={`text-sm font-medium ${open ? "text-accent-foreground" : "text-muted-foreground"}`}
          >
            {number}
          </Text>
        )}
      </View>
      <Text
        className={`flex-1 text-base font-medium ${open || done ? "text-foreground" : "text-muted-foreground"}`}
      >
        {title}
      </Text>
    </View>
  );
  return (
    <View className={`gap-1 py-2 ${last ? "" : "border-b border-border"}`}>
      {open || onOpen === undefined ? (
        <View accessibilityRole="header">{head}</View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={done ? `${title}, ${t("telegram.setup.done")}` : title}
          accessibilityState={{ expanded: false }}
          onPress={onOpen}
        >
          {head}
        </Pressable>
      )}
      {!open && folded !== undefined && <View className="ps-10">{folded}</View>}
      {open && <View className="gap-3 ps-10 pb-2">{children}</View>}
    </View>
  );
}

/** The hub, by its @, and whether J3 Bots could turn its Bot Management on. */
function HubLine({ hub }: { readonly hub: TelegramHub }) {
  const { t } = usePresentation().i18n;
  return (
    <View className="gap-0.5">
      <Text className="text-sm text-muted-foreground">
        {t("telegram.settings.hubIs", { username: hub.username })}
      </Text>
      <Text className={`text-sm ${hub.canManageBots ? "text-muted-foreground" : "text-blocked"}`}>
        {hub.canManageBots ? t("telegram.settings.managed") : t("telegram.settings.unmanaged")}
      </Text>
    </View>
  );
}

/** Making the hub: BotFather, then what to do there, with a name and a username ready to copy. */
function CreateHub({ onNext }: { readonly onNext: () => void }) {
  const { t } = usePresentation().i18n;
  const [username] = useState(() => suggestHubUsername());
  return (
    <>
      <Quiet>{t("telegram.setup.createHelp")}</Quiet>
      <View className="items-start">
        <Button
          variant="primary"
          label={t("telegram.setup.openBotFather")}
          onPress={() => openInTelegram(BOTFATHER_URL)}
        />
      </View>
      <View className="gap-2">
        <Text className="text-base text-foreground">1. {t("telegram.setup.sendNewbot")}</Text>
        <Text className="text-base text-foreground">2. {t("telegram.setup.giveNames")}</Text>
        <Suggested label={t("telegram.setup.name")} value={HUB_NAME} />
        <Suggested label={t("telegram.setup.username")} value={username} />
        <Text className="text-base text-foreground">3. {t("telegram.setup.copyToken")}</Text>
      </View>
      <View className="items-start">
        <Button variant="secondary" label={t("telegram.setup.haveToken")} onPress={onNext} />
      </View>
    </>
  );
}

/** A value suggested for BotFather, with Copy beside it. */
function Suggested({ label, value }: { readonly label: string; readonly value: string }) {
  const { t } = usePresentation().i18n;
  const say = useSay();
  const copy = () =>
    void Clipboard.setStringAsync(value).then(
      (copied) => {
        if (!copied) say(t("telegram.copyFailed"));
      },
      () => say(t("telegram.copyFailed")),
    );
  return (
    <View className="flex-row items-center gap-2 ps-4">
      <View className="min-w-0 flex-1">
        <Text className="text-xs text-muted-foreground">{label}</Text>
        <Text numberOfLines={1} className="font-mono text-base text-foreground">
          {value}
        </Text>
      </View>
      <Button
        variant="quiet"
        label={t("telegram.copy")}
        accessibilityLabel={`${t("telegram.copy")}: ${label}`}
        onPress={copy}
      />
    </View>
  );
}

/** Pasting the hub's token, which the server checks and turns Bot Management on with. */
function PasteToken({
  onSaved,
  onBack,
}: {
  readonly onSaved: () => void;
  readonly onBack: () => void;
}) {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  return (
    <>
      <TokenForm
        hint={t("telegram.setup.pasteHelp")}
        save={client.telegram.setHub}
        onSaved={onSaved}
      />
      <View className="items-start">
        <Button variant="quiet" label={t("telegram.setup.back")} onPress={onBack} />
      </View>
    </>
  );
}

/**
 * Linking the account: one button that makes a one-time link to the hub's
 * chat and opens it in Telegram, which is on this phone.
 */
function LinkAccount() {
  const { t } = usePresentation().i18n;
  const client = useJ3Client();
  const say = useSay();
  const link = async (): Promise<void> => {
    const made = await client.telegram.startLink();
    if (made._tag === "done") openInTelegram(made.value.url);
    else say(t("telegram.failed"));
  };
  return (
    <>
      <Quiet>{t("telegram.settings.linkHelp")}</Quiet>
      <View className="items-start">
        <PendingButton variant="primary" label={t("telegram.settings.link")} onPress={link} />
      </View>
    </>
  );
}
