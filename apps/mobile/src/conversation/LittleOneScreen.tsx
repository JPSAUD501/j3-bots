// SPDX-License-Identifier: AGPL-3.0-or-later
import { littleOneState } from "@j3-bots/client-runtime/presentation";
import { useLittleOne } from "@j3-bots/client-runtime/react";
import { littleOneText } from "@j3-bots/client-runtime/wording";
import type { Avatar, BotId, LittleOneHistory } from "@j3-bots/contracts";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useLayoutEffect } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Quiet, Section, SkeletonRows } from "../components/form.tsx";
import { useI18n } from "../i18n.ts";
import type { Screens } from "../navigation.tsx";
import { useBots } from "../presentation.tsx";
import { Text } from "../text.tsx";
import { foundLine, stillWorking, taskText } from "./littleOneHistory.ts";
import { LittleOneRow } from "./LittleOneRow.tsx";
import { LiveMark } from "./LiveMark.tsx";
import { WorkSteps } from "./WorkFold.tsx";

/** A little one's history steps break at nothing the bot said: it is the little one's own work. */
const NOTHING_SAID: ReadonlyArray<number> = [];

/**
 * A little one's history, read only (decision 0140): its few words for a
 * title, whether it still works or failed, then the task the bot gave it,
 * the steps it took, what it found, and the little ones it handed work to,
 * each of which opens its own. Nobody writes to a little one, so there is no
 * composer. While it works the history follows it; once the connection drops
 * the last one stays, with a quiet line saying so.
 */
export function LittleOneScreen({
  navigation,
  route,
}: NativeStackScreenProps<Screens, "littleOne">) {
  const i18n = useI18n();
  const { t } = i18n;
  const insets = useSafeAreaInsets();
  const { littleOneId, botId, label } = route.params;
  const state = useLittleOne(littleOneId);
  const history = state?.history ?? null;
  const title = littleOneText(history?.one ?? { label }, i18n);
  useLayoutEffect(() => {
    navigation.setOptions({ title });
  }, [navigation, title]);
  const avatar = useBots().get(botId)?.profile.avatar ?? null;

  if (state?.phase === "not-found") {
    return (
      <View className="flex-1 bg-background">
        <Section>
          <Quiet>{t("littleOne.cannotOpen")}</Quiet>
        </Section>
      </View>
    );
  }
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
    >
      {state?.stale === true && history !== null && (
        <Text accessibilityLiveRegion="polite" className="px-4 pt-3 text-xs text-muted-foreground">
          {t("connection.reconnecting")}
        </Text>
      )}
      {history === null ? (
        <Section>
          <SkeletonRows count={3} />
        </Section>
      ) : (
        <History
          history={history}
          working={stillWorking(state?.phase ?? "loading", history.one)}
          avatar={avatar}
          botId={botId}
        />
      )}
    </ScrollView>
  );
}

/** The history as it last arrived. `working`: the little one has not ended. */
function History({
  history,
  working,
  avatar,
  botId,
}: {
  readonly history: LittleOneHistory;
  readonly working: boolean;
  /** The bot's look, which its little ones are small copies of; null for a bot no longer listed. */
  readonly avatar: Avatar | null;
  readonly botId: BotId;
}) {
  const { t, plural } = useI18n();
  const task = taskText(history.task);
  const found = foundLine(history.found, working);
  const failed = littleOneState(history.one) === "failed";
  return (
    <>
      {(working || failed) && (
        <View
          accessible
          accessibilityLiveRegion="polite"
          className="flex-row items-center gap-2 px-4 pt-4"
        >
          {working && <LiveMark />}
          <Text className={`text-sm ${failed ? "text-blocked" : "text-muted-foreground"}`}>
            {failed ? t("littleOnes.failed") : t("littleOne.working")}
          </Text>
        </View>
      )}
      <Section title={t("littleOne.task")}>
        {task === null ? (
          <Quiet>{t("littleOne.noTask")}</Quiet>
        ) : (
          <Text selectable className="text-base text-foreground">
            {task}
          </Text>
        )}
      </Section>
      <Section title={t("littleOne.did")}>
        {history.earlier > 0 && (
          <Text className="text-xs text-muted-foreground">
            {plural("littleOne.earlier", history.earlier)}
          </Text>
        )}
        {history.steps.length === 0 ? (
          <Quiet>{t("littleOne.noSteps")}</Quiet>
        ) : (
          <WorkSteps steps={history.steps} working={working} saidAt={NOTHING_SAID} />
        )}
      </Section>
      <Section title={t("littleOne.found")}>
        {found._tag === "said" ? (
          <Text selectable className="text-base text-foreground">
            {found.text}
          </Text>
        ) : (
          <Quiet>
            {t(found._tag === "nothingYet" ? "littleOne.nothingYet" : "littleOne.saidNothing")}
          </Quiet>
        )}
      </Section>
      {history.ones.length > 0 && (
        <Section title={t("littleOne.ones")}>
          <View>
            {history.ones.map((one) => (
              <LittleOneRow key={one.id} one={one} avatar={avatar} botId={botId} />
            ))}
          </View>
        </Section>
      )}
    </>
  );
}
