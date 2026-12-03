// SPDX-License-Identifier: AGPL-3.0-or-later
import { refusedWith } from "@j3-bots/client-runtime";
import {
  assembleAnswers,
  optionDescription,
  type QuestionDraft,
  questionsTakingWords,
} from "@j3-bots/client-runtime/presentation";
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import type {
  QuestionAnswers,
  QuestionEntry,
  QuestionOption,
  WholeQuestion,
} from "@j3-bots/contracts";
import { springs } from "@j3-bots/design-tokens";
import { ArrowUp, Check, MessageCircleQuestionMark, PencilLine } from "lucide-react-native";
import { type ComponentProps, type ReactNode, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Text, TextInput } from "../text.tsx";
import { Icon } from "../components/Icon.tsx";
import { useI18n } from "../i18n.ts";
import { useColor } from "../theme.ts";
import { useSay } from "../toast.tsx";
import { Button } from "../ui.tsx";
import { enteringWhen, popIn, settleIn } from "../motion.ts";
import { AnimatedView } from "./animated.ts";
import { CardFrame, useClosedHere, useOutcomeFocus, useSubmitting } from "./CardFrame.tsx";
import { PressScale } from "../press.tsx";

/**
 * A question's options as one list: one bordered group, rows parted by
 * hairlines, so a long list costs no gap between its rows.
 */
export function ChoiceGroup({
  children,
  ...a11y
}: {
  readonly children: ReactNode;
  readonly accessibilityRole?: "list" | "radiogroup";
  readonly accessibilityLabel?: string;
}) {
  return (
    <View {...a11y} className="overflow-hidden rounded-lg border border-input">
      {children}
    </View>
  );
}

/** A row of a `ChoiceGroup`: a hairline over every row but the first; a picked one is filled. */
const groupRow = (first: boolean, picked: boolean) =>
  `min-h-11 flex-row items-start gap-2.5 px-3 py-2.5 ${first ? "" : "border-t border-border"} ${picked ? "bg-muted" : ""}`;

/** A pressable row of a `ChoiceGroup`, which darkens while pressed rather than shrink. */
export function GroupRow({
  first,
  picked,
  dimmed = false,
  children,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "children" | "style" | "className"> & {
  readonly first: boolean;
  readonly picked: boolean;
  readonly dimmed?: boolean;
  readonly children: ReactNode;
}) {
  const pressed = useColor("accent-muted-strong");
  return (
    <Pressable
      {...props}
      style={({ pressed: down }) => (down ? { backgroundColor: pressed } : undefined)}
      className={`${groupRow(first, picked)} ${dimmed ? "opacity-50" : ""}`}
    >
      {children}
    </Pressable>
  );
}

/**
 * A bot asking the operator to choose. The options are one list; where the
 * question takes the operator's own words, its last row, "Other answer…",
 * opens a field for them, for when no option fits. A bot's `ask` always takes
 * them, on a server that says so (`freeAnswers`); the harness's own question
 * takes them where its harness does.
 *
 * A single question with single choice is answered by tapping an option, or
 * by sending the words typed in that last row. Anything else is a form of
 * radio buttons, checkboxes and words, sent with "Send answer": an `ask`
 * question takes a note beside a choice; the harness's own question takes one
 * or the other, so typing clears the choice and choosing clears the words.
 * Only an `ask` question can be dismissed, which reads as "no", and its
 * button says so: the harness's own question holds its turn until it is
 * answered or the turn is stopped. An answer too long to reach the bot leaves
 * the card open with what was typed. A harness's question can come with a
 * header over it and a preview under an option, shown as the harness gives
 * them. Several questions stack, each under the one before, however many.
 */
export function QuestionCard({ entry }: { readonly entry: QuestionEntry }) {
  const { t } = useI18n();
  const client = useJ3Client();
  const say = useSay();
  const submitting = useSubmitting(entry.id);
  const { status } = entry;
  const pending = status._tag === "pending";
  const { outcome, answered } = useOutcomeFocus(pending);
  const questions = questionsTakingWords(entry, useReadable(client.freeAnswers));
  const [first] = questions;

  const answer = (answers: QuestionAnswers) => {
    if (submitting) return;
    answered();
    void client.answerCard(entry.id, { _tag: "question", answers }).then((result) => {
      if (refusedWith(result, "answer-length")) say(t("question.tooLong"));
    });
  };
  const dismiss =
    entry.origin === "ask"
      ? () => {
          if (submitting) return;
          answered();
          void client.answerCard(entry.id, { _tag: "dismiss" });
        }
      : null;
  const answersOnTap = pending && questions.length === 1 && !first.multiple;
  // The option tapped confirms while its answer is on its way: it takes a check, and the others
  // step back. Refused, the card waits again with every option as it was.
  const [tapped, setTapped] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const chosen = submitting ? tapped : null;
  const { closedHere } = useClosedHere(pending);

  return (
    <CardFrame icon={MessageCircleQuestionMark} title={t("question.title")} attention={pending}>
      {!pending ? (
        <AnimatedView {...enteringWhen(closedHere, settleIn(springs.soft))} className="gap-3">
          {questions.map((question) => (
            <Resolved
              key={question.id}
              question={question}
              answer={status._tag === "answered" ? (status.answers[question.id] ?? null) : null}
              popped={closedHere}
            />
          ))}
          <Text ref={outcome} className="text-xs text-muted-foreground">
            {status._tag === "answered"
              ? t("question.answered")
              : status._tag === "dismissed"
                ? t("question.dismissed")
                : status._tag === "refused"
                  ? t("question.refused")
                  : t("question.expired")}
          </Text>
        </AnimatedView>
      ) : answersOnTap ? (
        <>
          <View className="gap-2">
            <QuestionHeader question={first} />
            <Text className="text-sm font-medium text-foreground">{first.prompt}</Text>
            <ChoiceGroup>
              {first.options.map((option, index) => (
                <GroupRow
                  key={option.id}
                  first={index === 0}
                  picked={chosen === option.id}
                  dimmed={chosen !== null && chosen !== option.id}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: submitting, selected: chosen === option.id }}
                  onPress={
                    submitting
                      ? undefined
                      : () => {
                          setTapped(option.id);
                          answer({ [first.id]: { optionIds: [option.id], text: null } });
                        }
                  }
                >
                  <OptionText option={option} />
                  {chosen === option.id && (
                    <AnimatedView entering={popIn()} className="ms-auto mt-0.5">
                      <Icon icon={Check} size={16} color="accent-foreground" />
                    </AnimatedView>
                  )}
                </GroupRow>
              ))}
              {first.acceptsText && (
                <OwnWords
                  first={first.options.length === 0}
                  label={t("question.other")}
                  placeholder={
                    first.options.length === 0 ? t("question.typeAnswer") : t("question.ownWords")
                  }
                  alwaysOpen={first.options.length === 0}
                  value={typed}
                  readOnly={submitting}
                  dimmed={chosen !== null}
                  onChange={setTyped}
                  onSend={(text) => answer({ [first.id]: { optionIds: [], text } })}
                />
              )}
            </ChoiceGroup>
          </View>
          {dismiss !== null && <Actions onDismiss={dismiss} submitting={submitting} send={null} />}
        </>
      ) : (
        // Keyed by the entry, so a draft never outlives the card it was typed into.
        <QuestionForm
          key={entry.id}
          questions={questions}
          textReplacesChoice={entry.origin === "engine"}
          onAnswer={answer}
          onDismiss={dismiss}
          submitting={submitting}
        />
      )}
    </CardFrame>
  );
}

function QuestionForm({
  questions,
  textReplacesChoice,
  onAnswer,
  onDismiss,
  submitting,
}: {
  readonly questions: ReadonlyArray<WholeQuestion>;
  readonly textReplacesChoice: boolean;
  readonly onAnswer: (answers: QuestionAnswers) => void;
  readonly onDismiss: (() => void) | null;
  readonly submitting: boolean;
}) {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, QuestionDraft>>(() => new Map());
  const answers = assembleAnswers(questions, drafts);
  const update = (id: string, change: Partial<QuestionDraft>) =>
    setDrafts((current) => {
      const next = new Map(current);
      next.set(id, { optionIds: [], text: "", ...current.get(id), ...change });
      return next;
    });
  return (
    <>
      {questions.map((question, index) => (
        <QuestionFields
          key={question.id}
          separated={index > 0}
          question={question}
          draft={drafts.get(question.id) ?? null}
          textReplacesChoice={textReplacesChoice}
          readOnly={submitting}
          onChange={(change) => update(question.id, change)}
        />
      ))}
      <Actions
        onDismiss={onDismiss}
        submitting={submitting}
        send={{
          ready: answers !== null,
          onPress: () => {
            if (answers !== null) onAnswer(answers);
          },
        }}
      />
    </>
  );
}

/** One question's fields. While the answer is on its way they take no change but keep focus. */
function QuestionFields({
  question,
  separated,
  draft,
  textReplacesChoice,
  readOnly,
  onChange,
}: {
  readonly question: WholeQuestion;
  /** Under another question of the card: a line between them. */
  readonly separated: boolean;
  readonly draft: QuestionDraft | null;
  /** A typed answer goes instead of a choice, never beside it. */
  readonly textReplacesChoice: boolean;
  readonly readOnly: boolean;
  readonly onChange: (change: Partial<QuestionDraft>) => void;
}) {
  const { t } = useI18n();
  const picked = draft?.optionIds ?? [];
  const choose = (optionIds: ReadonlyArray<string>) =>
    onChange(textReplacesChoice ? { optionIds, text: "" } : { optionIds });
  const toggle = (option: QuestionOption) => {
    if (!question.multiple) {
      choose([option.id]);
      return;
    }
    choose(
      picked.includes(option.id)
        ? picked.filter((id) => id !== option.id)
        : question.options.flatMap(({ id }) =>
            id === option.id || picked.includes(id) ? [id] : [],
          ),
    );
  };
  return (
    <View className={`gap-2 ${separated ? "border-t border-border pt-3" : ""}`}>
      <QuestionHeader question={question} />
      <Text className="text-sm font-medium text-foreground">{question.prompt}</Text>
      <ChoiceGroup
        accessibilityRole={question.multiple ? "list" : "radiogroup"}
        accessibilityLabel={question.prompt}
      >
        {question.options.map((option, index) => {
          const checked = picked.includes(option.id);
          return (
            <GroupRow
              key={option.id}
              first={index === 0}
              picked={checked}
              accessibilityRole={question.multiple ? "checkbox" : "radio"}
              accessibilityState={{ checked, disabled: readOnly }}
              onPress={readOnly ? undefined : () => toggle(option)}
            >
              <Indicator shape={question.multiple ? "square" : "round"} checked={checked} />
              <OptionText option={option} />
            </GroupRow>
          );
        })}
        {question.acceptsText && (
          <OwnWords
            first={question.options.length === 0}
            // Where the words go with a chosen option, the row says so.
            label={
              picked.length > 0 && !textReplacesChoice ? t("question.addNote") : t("question.other")
            }
            placeholder={
              question.options.length === 0 ? t("question.typeAnswer") : t("question.ownWords")
            }
            alwaysOpen={question.options.length === 0}
            value={draft?.text ?? ""}
            readOnly={readOnly}
            onChange={(text) =>
              onChange(
                textReplacesChoice && text.trim() !== "" ? { text, optionIds: [] } : { text },
              )
            }
          />
        )}
      </ChoiceGroup>
    </View>
  );
}

/**
 * The last row of a question's options, for an answer in the operator's own
 * words: "Other answer…" until pressed, then a field in its place, with the
 * keyboard up. It stays open while it holds words. With `onSend` it sends by
 * itself, from its arrow, as a card answered by a tap does.
 */
function OwnWords({
  first,
  label,
  placeholder,
  alwaysOpen,
  value,
  readOnly,
  dimmed = false,
  onChange,
  onSend,
}: {
  /** The group's only row: no hairline over it. */
  readonly first: boolean;
  readonly label: string;
  readonly placeholder: string;
  /** A question with no options: the field is all there is. */
  readonly alwaysOpen: boolean;
  readonly value: string;
  readonly readOnly: boolean;
  /** Another answer is on its way: the row steps back as the other options do. */
  readonly dimmed?: boolean;
  readonly onChange: (text: string) => void;
  readonly onSend?: (text: string) => void;
}) {
  const { t } = useI18n();
  const placeholderColor = useColor("accent-muted-foreground");
  const [opened, setOpened] = useState(false);
  const open = alwaysOpen || opened || value !== "";
  const text = value.trim();
  if (!open)
    return (
      <GroupRow
        first={first}
        picked={false}
        dimmed={dimmed}
        accessibilityRole="button"
        accessibilityState={{ disabled: readOnly }}
        onPress={readOnly ? undefined : () => setOpened(true)}
      >
        <View className="mt-0.5">
          <Icon icon={PencilLine} size={16} color="accent-muted-foreground" />
        </View>
        <Text className="text-sm text-muted-foreground">{label}</Text>
      </GroupRow>
    );
  return (
    <View
      className={`min-h-11 flex-row items-end gap-2 ps-3 ${onSend === undefined ? "pe-3" : "pe-1.5"} py-1 ${first ? "" : "border-t border-border"} ${dimmed ? "opacity-50" : ""}`}
    >
      <TextInput
        multiline
        autoFocus={!alwaysOpen}
        value={value}
        editable={!readOnly}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={placeholderColor}
        accessibilityLabel={placeholder}
        className="max-h-40 min-h-9 flex-1 py-2 text-base text-foreground"
      />
      {onSend !== undefined && (
        <PressScale
          depth="round"
          accessibilityRole="button"
          accessibilityLabel={t("question.send")}
          accessibilityState={{ disabled: text === "" || readOnly }}
          onPress={text === "" || readOnly ? undefined : () => onSend(text)}
          hitSlop={6}
          className={`mb-0.5 size-8 items-center justify-center rounded-pill bg-foreground ${text === "" || readOnly ? "opacity-50" : ""}`}
        >
          <Icon icon={ArrowUp} size={16} color="accent-background" />
        </PressScale>
      )}
    </View>
  );
}

/** The drawn box or circle of a choice, filled once checked. */
export function Indicator({
  shape,
  checked,
}: {
  readonly shape: "square" | "round";
  readonly checked: boolean;
}) {
  return (
    <View
      className={`mt-0.5 size-4 items-center justify-center border ${shape === "square" ? "rounded-sm" : "rounded-pill"} ${checked ? "border-foreground bg-foreground" : "border-control-off"}`}
    >
      {checked &&
        (shape === "square" ? (
          <Icon icon={Check} size={12} color="accent-background" />
        ) : (
          <View className="size-2 rounded-pill bg-background" />
        ))}
    </View>
  );
}

/** An option's label, what the bot says of it in words, and what its description adds. */
function OptionText({ option }: { readonly option: QuestionOption }) {
  const { t } = useI18n();
  const destructive = option.style === "destructive";
  const description = optionDescription(option);
  return (
    <View className="min-w-0 flex-1">
      <View className="flex-row flex-wrap items-baseline gap-x-2">
        <Text className={`text-sm ${destructive ? "text-blocked" : "text-foreground"}`}>
          {option.label}
        </Text>
        {option.style === "recommended" && (
          <Text className="text-2xs font-medium text-accent">{t("question.recommended")}</Text>
        )}
        {destructive && (
          <Text className="text-2xs font-medium text-blocked">{t("question.destructive")}</Text>
        )}
      </View>
      {description !== null && <Text className="text-xs text-muted-foreground">{description}</Text>}
      {option.preview !== undefined && (
        // Scrolls both ways within its height, as on the web: inside the
        // conversation's list, a vertical scroll needs `nestedScrollEnabled`.
        <ScrollView nestedScrollEnabled className="mt-1.5 max-h-48 rounded-sm bg-muted">
          <ScrollView horizontal>
            <Text className="px-2.5 py-2 font-mono text-xs text-muted-foreground">
              {option.preview}
            </Text>
          </ScrollView>
        </ScrollView>
      )}
    </View>
  );
}

/** What a harness's question is about, in a few words over it, when it says. */
function QuestionHeader({ question }: { readonly question: WholeQuestion }) {
  if (question.header === undefined) return null;
  return (
    <View className="self-start rounded-sm bg-muted px-1.5 py-0.5">
      <Text className="text-2xs font-medium text-muted-foreground">{question.header}</Text>
    </View>
  );
}

/**
 * Dismiss, on an `ask` question, and Send answer on a form, which takes no
 * press until every question has an answer. A card answered by a tap has no
 * Send answer.
 */
function Actions({
  onDismiss,
  submitting,
  send,
}: {
  readonly onDismiss: (() => void) | null;
  readonly submitting: boolean;
  readonly send: { readonly ready: boolean; readonly onPress: () => void } | null;
}) {
  const { t } = useI18n();
  return (
    <View className="flex-row flex-wrap items-center justify-end gap-2">
      {onDismiss !== null && (
        <Button
          variant="quiet"
          label={t("question.dismiss")}
          onPress={onDismiss}
          held={submitting}
        />
      )}
      {send !== null && (
        <Button
          variant="primary"
          label={t("question.send")}
          onPress={send.onPress}
          disabled={!send.ready}
          held={submitting}
        />
      )}
    </View>
  );
}

/** A question once it no longer waits: what was chosen and typed, if anything. */
function Resolved({
  question,
  answer,
  popped,
}: {
  readonly question: WholeQuestion;
  readonly answer: QuestionAnswers[string] | null;
  /** Answered while on screen: each chosen option's check pops in. */
  readonly popped: boolean;
}) {
  const chosen = question.options.filter((option) => answer?.optionIds.includes(option.id));
  const words = answer !== null && answer.text !== null && answer.text !== "" ? answer.text : null;
  return (
    <View className="gap-2">
      <QuestionHeader question={question} />
      <Text className="text-sm font-medium text-foreground">{question.prompt}</Text>
      {(chosen.length > 0 || words !== null) && (
        <ChoiceGroup>
          {chosen.map((option, index) => (
            <View key={option.id} className={groupRow(index === 0, true)}>
              <OptionText option={option} />
              <AnimatedView {...enteringWhen(popped, popIn())} className="ms-auto mt-0.5">
                <Icon icon={Check} size={16} color="accent-foreground" />
              </AnimatedView>
            </View>
          ))}
          {words !== null && (
            <View className={groupRow(chosen.length === 0, false)}>
              <View className="mt-0.5">
                <Icon icon={PencilLine} size={16} color="accent-muted-foreground" />
              </View>
              <Text selectable className="min-w-0 flex-1 text-sm text-foreground">
                {words}
              </Text>
            </View>
          )}
        </ChoiceGroup>
      )}
    </View>
  );
}
