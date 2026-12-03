// SPDX-License-Identifier: AGPL-3.0-or-later
import { Checkbox } from "@base-ui/react/checkbox";
import { CheckboxGroup } from "@base-ui/react/checkbox-group";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type {
  QuestionAnswers,
  QuestionEntry,
  QuestionOption,
  WholeQuestion,
} from "@j3-bots/contracts";
import { ArrowUpIcon, CheckIcon, MessageCircleQuestionIcon, PencilLineIcon } from "lucide-react";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { CheckIcon, MessageCircleQuestionMarkIcon } from "lucide-react";
import { useId, useState } from "react";
import {
  assembleAnswers,
  optionDescription,
  type QuestionDraft,
  questionsTakingWords,
} from "@j3-bots/client-runtime/presentation";
import { useI18n } from "../app/context";
import { cn } from "../lib/cn";
import { type FocusWatch, useFocusAfterActions } from "../lib/useFocusAfterActions";
import { CardFrame, useClosedHere } from "./CardFrame";
import { Button } from "./ui/button";
import { ChoiceIndicator, choiceGroup, choiceGroupRow } from "./ui/choice";
import { ChoiceIndicator, choiceRow } from "./ui/choice";
import { Icon } from "./ui/icon";

interface QuestionCardProps {
  readonly entry: QuestionEntry;
  readonly onAnswer: (answers: QuestionAnswers) => void;
  /** Offered only for a bot's own `ask` question. */
  readonly onDismiss: () => void;
  /** An answer or a dismissal is on its way: the card takes no second one. */
  readonly submitting?: boolean;
  /**
   * Whether the server takes the operator's own words on every `ask`
   * question (`freeAnswers` on the roster snapshot), whatever the question's
   * `acceptsText` says (`questionsTakingWords`).
   */
  readonly freeAnswers?: boolean;
}

/**
 * A bot asking the operator to choose. The options are one list; where the
 * question takes the operator's own words, its last row, "Other answer…",
 * opens a field for them, for when no option fits. A bot's `ask` always takes
 * them, on a server that says so; the harness's own question takes them where
 * its harness does.
 *
 * A single question with single choice is answered by tapping an option, or
 * by sending the words typed in that last row. Anything else is a form of
 * radio buttons, checkboxes and words, sent with "Send answer": an `ask`
 * question takes a note beside a choice, and that row says so once something
 * is chosen; the harness's own question takes one or the other, so typing
 * clears the choice and choosing clears the words.
 *
 * Only an `ask` question can be dismissed, which reads as "no", and its button
 * says so: the harness's own question holds its turn until it is answered or
 * the turn is stopped. An option the bot recommends says so in words; one that
 * loses something says that too, and is drawn in the blocked color. A
 * harness's question can come with a header over it and a preview under an
 * option, shown as the harness gives them. Several questions stack, each under
 * the one before, however many there are.
 */
export function QuestionCard({
  entry,
  onAnswer,
  onDismiss,
  submitting = false,
  freeAnswers = false,
}: QuestionCardProps) {
  const { t } = useI18n();
  const { status } = entry;
  const pending = status._tag === "pending";
  const questions = questionsTakingWords(entry, freeAnswers);
  const [first] = questions;
  const outcomeId = useId();
  const promptId = useId();
  // Answered, the controls go; focus that was in them moves to the card.
  const { target, actions } = useFocusAfterActions<HTMLElement>(pending);
  // While an answer is on its way the controls stay focusable but take no second one.
  const answer = (answers: QuestionAnswers) => {
    if (!submitting) onAnswer(answers);
  };
  const dismiss =
    entry.origin === "ask"
      ? () => {
          if (!submitting) onDismiss();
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
    <CardFrame
      ref={target}
      icon={<Icon icon={MessageCircleQuestionMarkIcon} />}
      title={t("question.title")}
      attention={pending}
      entryId={entry.id}
      describedBy={pending ? undefined : outcomeId}
    >
      {!pending ? (
        <div className={cn("flex flex-col gap-3", closedHere && "arrive")}>
          {questions.map((q) => (
            <Resolved
              key={q.id}
              question={q}
              answer={status._tag === "answered" ? (status.answers[q.id] ?? null) : null}
              drawn={closedHere}
            />
          ))}
          <p id={outcomeId} className="text-xs text-muted-foreground">
            {status._tag === "answered"
              ? t("question.answered")
              : status._tag === "dismissed"
                ? t("question.dismissed")
                : status._tag === "refused"
                  ? t("question.refused")
                  : t("question.expired")}
          </p>
        </div>
      ) : answersOnTap ? (
        <div className="flex flex-col gap-2.5" {...actions}>
          <div role="group" aria-labelledby={promptId} className="flex flex-col gap-2">
            <QuestionHeader question={first} />
            <p id={promptId} className="text-sm font-medium">
              {first.prompt}
            </p>
            <div className={choiceGroup}>
              {first.options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-disabled={submitting}
                  onClick={() => {
                    if (submitting) return;
                    setTapped(option.id);
                    answer({ [first.id]: { optionIds: [option.id], text: null } });
                  }}
                  className={cn(
                    choiceGroupRow,
                    "hover:bg-muted active:bg-muted-strong aria-disabled:hover:bg-transparent",
                    chosen === option.id && "bg-muted",
                    chosen !== null && chosen !== option.id && "opacity-50",
                  )}
                >
                  <OptionText option={option} />
                  {chosen === option.id && (
                    <Icon icon={CheckIcon} className="pop-in ms-auto mt-0.5" />
                  )}
                </button>
              ))}
              {first.acceptsText && (
                <OwnWords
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
            </div>
          </div>
          {dismiss !== null && <Actions onDismiss={dismiss} submitting={submitting} />}
        </div>
      ) : (
        // Keyed by the entry, so a draft never outlives the card it was typed into.
        <QuestionForm
          key={entry.id}
          questions={questions}
          textReplacesChoice={entry.origin === "engine"}
          onAnswer={answer}
          onDismiss={dismiss}
          submitting={submitting}
          focusWatch={actions}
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
  focusWatch,
}: {
  questions: ReadonlyArray<WholeQuestion>;
  textReplacesChoice: boolean;
  onAnswer: (answers: QuestionAnswers) => void;
  onDismiss: (() => void) | null;
  submitting: boolean;
  focusWatch: FocusWatch;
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
    <form
      className="flex flex-col gap-3 [&>[data-question]+[data-question]]:border-t [&>[data-question]+[data-question]]:border-border [&>[data-question]+[data-question]]:pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (answers !== null) onAnswer(answers);
      }}
      {...focusWatch}
    >
      {questions.map((q) => (
        <QuestionFields
          key={q.id}
          question={q}
          draft={drafts.get(q.id) ?? null}
          textReplacesChoice={textReplacesChoice}
          readOnly={submitting}
          onChange={(change) => update(q.id, change)}
        />
      ))}
      <Actions onDismiss={onDismiss} submitting={submitting} canSend={answers !== null} />
    </form>
  );
}

/** One question's fields. While the answer is on its way they are read-only, so focus stays. */
function QuestionFields({
  question,
  draft,
  textReplacesChoice,
  readOnly,
  onChange,
}: {
  question: WholeQuestion;
  draft: QuestionDraft | null;
  /** A typed answer goes instead of a choice, never beside it. */
  textReplacesChoice: boolean;
  readOnly: boolean;
  onChange: (change: Partial<QuestionDraft>) => void;
}) {
  const { t } = useI18n();
  const promptId = useId();
  const picked = draft?.optionIds ?? [];
  const choose = (optionIds: ReadonlyArray<string>) =>
    onChange(textReplacesChoice ? { optionIds, text: "" } : { optionIds });
  const optionClass = cn(
    choiceGroupRow,
    "group/option hover:bg-muted active:bg-muted-strong data-checked:bg-muted data-readonly:hover:bg-transparent",
  );
  const words = question.acceptsText && (
    <OwnWords
      // Where the words go with a chosen option, the row says so.
      label={picked.length > 0 && !textReplacesChoice ? t("question.addNote") : t("question.other")}
      placeholder={
        question.options.length === 0 ? t("question.typeAnswer") : t("question.ownWords")
      }
      alwaysOpen={question.options.length === 0}
      value={draft?.text ?? ""}
      readOnly={readOnly}
      onChange={(text) =>
        onChange(textReplacesChoice && text.trim() !== "" ? { text, optionIds: [] } : { text })
      }
    />
  );
  return (
    <div data-question className="flex flex-col gap-2">
      <QuestionHeader question={question} />
      <p id={promptId} className="text-sm font-medium">
        {question.prompt}
      </p>
      {question.options.length === 0 ? (
        <div className={choiceGroup}>{words}</div>
      ) : question.multiple ? (
        <CheckboxGroup
          aria-labelledby={promptId}
          value={[...picked]}
          onValueChange={(optionIds) => choose(optionIds)}
          className={choiceGroup}
        >
          {question.options.map((option) => (
            <Checkbox.Root
              key={option.id}
              value={option.id}
              readOnly={readOnly}
              className={optionClass}
            >
              <ChoiceIndicator shape="square">
                <Checkbox.Indicator>
                  <Icon icon={CheckIcon} size="xs" />
                </Checkbox.Indicator>
              </ChoiceIndicator>
              <OptionText option={option} />
            </Checkbox.Root>
          ))}
          {words}
        </CheckboxGroup>
      ) : (
        <RadioGroup
          aria-labelledby={promptId}
          value={picked[0] ?? null}
          onValueChange={(value: unknown) => {
            const option = question.options.find((o) => o.id === value);
            if (option) choose([option.id]);
          }}
          readOnly={readOnly}
          className={choiceGroup}
        >
          {question.options.map((option) => (
            <Radio.Root key={option.id} value={option.id} className={optionClass}>
              <ChoiceIndicator shape="round">
                <Radio.Indicator className="size-2 rounded-pill bg-background" />
              </ChoiceIndicator>
              <OptionText option={option} />
            </Radio.Root>
          ))}
          {words}
        </RadioGroup>
      )}
    </div>
  );
}

/**
 * The last row of a question's options, for an answer in the operator's own
 * words: "Other answer…" until pressed, then a field in its place, with the
 * keyboard in it. It stays open while it holds words; emptied, `Escape`
 * folds it back. With `onSend` it sends by itself, from its arrow or `Enter`
 * (`Shift+Enter` for a new line), as a card answered by a tap does.
 */
function OwnWords({
  label,
  placeholder,
  alwaysOpen,
  value,
  readOnly,
  dimmed = false,
  onChange,
  onSend,
}: {
  label: string;
  placeholder: string;
  /** A question with no options: the field is all there is. */
  alwaysOpen: boolean;
  value: string;
  readOnly: boolean;
  /** Another answer is on its way: the row steps back as the other options do. */
  dimmed?: boolean;
  onChange: (text: string) => void;
  onSend?: (text: string) => void;
}) {
  const { t } = useI18n();
  const [opened, setOpened] = useState(false);
  const row = useRef<HTMLButtonElement>(null);
  const open = alwaysOpen || opened || value !== "";
  const text = value.trim();
  const send = () => {
    if (onSend !== undefined && text !== "" && !readOnly) onSend(text);
  };
  const keys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && onSend !== undefined) {
      event.preventDefault();
      send();
    } else if (event.key === "Escape" && value === "" && !alwaysOpen) {
      event.preventDefault();
      setOpened(false);
      requestAnimationFrame(() => row.current?.focus());
    }
  };
  if (!open)
    return (
      <button
        ref={row}
        type="button"
        aria-disabled={readOnly}
        onClick={() => {
          if (!readOnly) setOpened(true);
        }}
        className={cn(
          choiceGroupRow,
          "text-muted-foreground hover:bg-muted hover:text-foreground active:bg-muted-strong aria-disabled:hover:bg-transparent",
          dimmed && "opacity-50",
        )}
      >
        <Icon icon={PencilLineIcon} className="mt-0.5" />
        {label}
      </button>
    );
  return (
    <div
      className={cn(
        "flex items-end gap-2 py-1 ps-3 pe-1 -outline-offset-2 focus-within:outline-2 focus-within:outline-accent",
        onSend === undefined && "pe-3",
        dimmed && "opacity-50",
      )}
    >
      <textarea
        rows={1}
        // Opened by a press, the field takes the keyboard; a question with no options waits for it.
        autoFocus={!alwaysOpen}
        value={value}
        readOnly={readOnly}
        aria-disabled={readOnly}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={keys}
        className="field-sizing-content max-h-40 min-h-7 flex-1 resize-none bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground pointer-coarse:min-h-9"
      />
      {onSend !== undefined && (
        <Button
          variant="primary"
          size="icon-sm"
          aria-label={t("question.send")}
          aria-disabled={text === "" || readOnly}
          onClick={send}
          className="mb-0.5 size-7"
        >
          <Icon icon={ArrowUpIcon} />
        </Button>
      )}
    </div>
  );
}

function OptionText({ option }: { option: QuestionOption }) {
  const { t } = useI18n();
  const description = optionDescription(option);
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className={cn(option.style === "destructive" && "text-blocked")}>{option.label}</span>
        {option.style === "recommended" && (
          <span className="text-2xs font-medium text-accent">{t("question.recommended")}</span>
        )}
        {option.style === "destructive" && (
          <span className="text-2xs font-medium text-blocked">{t("question.destructive")}</span>
        )}
      </span>
      {description !== null && <span className="text-xs text-muted-foreground">{description}</span>}
      {option.preview !== undefined && (
        // A span, not a pre: the option is a button, which holds phrasing content only.
        <span className="mt-1.5 block max-h-48 overflow-auto rounded-sm bg-muted px-2.5 py-2 font-mono text-xs whitespace-pre text-muted-foreground">
          {option.preview}
        </span>
      )}
    </span>
  );
}

/** What a harness's question is about, in a few words over it, when it says. */
function QuestionHeader({ question }: { question: WholeQuestion }) {
  if (question.header === undefined) return null;
  return (
    <span className="self-start rounded-sm bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
      {question.header}
    </span>
  );
}

function Actions({
  onDismiss,
  submitting,
  canSend,
}: {
  onDismiss: (() => void) | null;
  submitting: boolean;
  /** Set when the card is a form; tap-to-answer cards have no send button. */
  canSend?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {onDismiss !== null && (
        <Button size="sm" variant="ghost-muted" onClick={onDismiss} aria-disabled={submitting}>
          {t("question.dismiss")}
        </Button>
      )}
      {canSend !== undefined && (
        <Button type="submit" variant="primary" size="sm" aria-disabled={!canSend || submitting}>
          {t("question.send")}
        </Button>
      )}
    </div>
  );
}

/** A question once it no longer waits: what was chosen and typed, if anything. */
function Resolved({
  question,
  answer,
  drawn,
}: {
  question: WholeQuestion;
  answer: QuestionAnswers[string] | null;
  /** Answered while on screen: each chosen option's check draws itself. */
  drawn: boolean;
}) {
  const chosen = question.options.filter((o) => answer?.optionIds.includes(o.id));
  const words = answer?.text ?? null;
  return (
    <div className="flex flex-col gap-2">
      <QuestionHeader question={question} />
      <p className="text-sm font-medium">{question.prompt}</p>
      {(chosen.length > 0 || words !== null) && (
        <div className={choiceGroup}>
          {chosen.map((option) => (
            <div key={option.id} className={cn(choiceGroupRow, "cursor-default bg-muted")}>
              <OptionText option={option} />
              <Icon icon={CheckIcon} className={cn("ms-auto mt-0.5", drawn && "draw-check")} />
            </div>
          ))}
          {words !== null && (
            <p className={cn(choiceGroupRow, "cursor-default whitespace-pre-wrap")}>
              <Icon icon={PencilLineIcon} className="mt-0.5 text-muted-foreground" />
              {words}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
