// SPDX-License-Identifier: AGPL-3.0-or-later
import { type DraftMention, targetKey } from "@j3-bots/client-runtime";
import {
  draftQuotesShown,
  draftReadiness,
  EVERYONE,
  followFieldEdit,
  holdsQuote,
  insertMention,
  isMark,
  type Mentionable,
  mentionOptions,
  mentionQuery,
  type MentionOption,
  namedMentions,
  pageTitle,
  pageWords,
  quoteText,
  standingMentions,
  withComment,
} from "@j3-bots/client-runtime/presentation";
import { useDraft, useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import { fileProblemText, messageProblemText } from "@j3-bots/client-runtime/wording";
import type {
  AppTarget,
  Attachment,
  Avatar,
  MessageQuote,
  SuggestedReply,
} from "@j3-bots/contracts";
import { reanimatedSpring, springs } from "@j3-bots/design-tokens";
import { ArrowUp, Images, Paperclip, Plus, Users } from "lucide-react-native";
import {
  type ComponentRef,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, ScrollView, View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { Text } from "../text.tsx";
import { BotAvatar, RoomAvatar } from "../components/avatar/BotAvatar.tsx";
import { Icon } from "../components/Icon.tsx";
import { Menu, type MenuAnchor } from "../components/Menu.tsx";
import { useI18n } from "../i18n.ts";
import { useImageFiles } from "../platform/images.ts";
import { type PickedFile, pickDocuments, pickPhotos } from "../platform/pick.ts";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import {
  ChipField,
  type ChipWords,
  type FieldEdit,
  type FieldHandle,
  type FieldMention,
} from "./ChipField.tsx";
import type { FieldChip } from "./fieldChips.ts";
import { DictationControl, DictationNotice, useDictation } from "./Dictation.tsx";
import { useFileOpener } from "./FileOpener.tsx";
import { AnimatedView } from "./animated.ts";
import { composerButtonFrame, composerButtonSlop } from "./composerButton.ts";
import { appear } from "../motion.ts";
import { PressScale } from "../press.tsx";
import { PromptForm, PromptList, usePromptPicker } from "./PromptPicker.tsx";
import { DraftQuotes, QuoteCommentSheet } from "./QuoteCards.tsx";
import { useTint } from "./tint.ts";

/** What the composer offers after `@`: a bot, drawn by its face, or a room, by its mark. */
export type MentionCandidate =
  | (Extract<Mentionable, { readonly _tag: "bot" }> & {
      readonly avatar: Avatar;
      /** What the bot is for, under its name; empty when it has none. */
      readonly title: string;
    })
  | (Extract<Mentionable, { readonly _tag: "room" }> & {
      readonly members: ReadonlyArray<{ readonly id: string; readonly avatar: Avatar }>;
    });

/**
 * What `@` offers in a draft: in a room, its members and `@everyone`; in a
 * bot's conversation, the operator's other bots and the rooms that bot is in.
 */
export interface MentionChoices {
  readonly candidates: ReadonlyArray<MentionCandidate>;
  /** Whether `@everyone` is offered, as it is in a room. */
  readonly everyone: boolean;
}

/** What the conversation asks of its composer. */
export interface ComposerHandle {
  /** Takes the operator to the field, as after Reply. */
  readonly focus: () => void;
  /**
   * Puts `quote` in the draft and takes the operator to the field: a new
   * passage where the caret was, as a chip in the text, with the caret after
   * it (decision 0118); a reply, or a passage quoted already, as before.
   */
  readonly quote: (quote: MessageQuote) => "added" | "full" | "not-now";
}

/** How many chips `text` places: its files, the passages it quotes and the pages it asks about. */
const chipCount = (text: string) => Array.from(text).filter(isMark).length;

/**
 * The composer at the bottom of a conversation, a rounded rectangle that
 * grows with its text, bound to the conversation's draft: what anything else writes to the draft, text or files, shows here.
 * Files picked upload at once and stand in the text where the caret was, each
 * a chip showing its image or a page and its name, which a tap opens once it
 * is uploaded and whose × removes it; the message goes once they all have. A message over a limit of `message.send` is kept, and says
 * why instead of sending. While Send hands the draft over, or the drafts load
 * or could not be read, the field takes no change, and attaching and removing
 * files are unavailable. In a room, `@` offers its members and `@everyone`
 * above the composer; only a pick mentions one, and a quiet line under it
 * says who the message wakes. In a bot's conversation, `@` offers the
 * operator's other bots and the rooms that bot is in, once the server takes
 * them; a pick there only names one for the bot to read. There, `/` offers the prompts
 * its connectors offer the same way; a prompt with arguments asks for them
 * above the composer, and what its server writes becomes the draft, which the
 * operator reads and sends as their own. While the field has focus the composer's border
 * takes the conversation's tint (`tint`, the bot's avatar; none in a room).
 * Beside Send, the microphone dictates where this phone can (`useDictation`):
 * while it records, it opens into a capsule with the time and the voice's
 * level, and the field still takes typing; once it stops, what was said
 * lands where the caret was and waits there for Send. Back cancels it. Why
 * it gave no words shows inside the composer, over the text. A
 * reply the AI suggests shows in place of the placeholder while the draft is
 * empty and nothing is offered above it, with Use beside it, which puts it in
 * the draft, with the caret after it, to send or change; typing hides it.
 * What the draft quotes stands over the field (`DraftQuotes`), each with an ×
 * that takes it out. While paused, as while a new bot writes its first
 * message, the composer shows muted and takes nothing; why stands in place of
 * the placeholder, or inside it over a draft written before, which it keeps.
 * Mount one per conversation.
 */
export function Composer({
  target,
  recipient,
  mentionable,
  onSend,
  inView,
  tint: tintOf = null,
  suggestion = null,
  paused = null,
  ref,
  onSetUpVoice,
}: {
  readonly target: AppTarget;
  /** Who the message goes to: a bot's or a room's name. */
  readonly recipient: string;
  /** What `@` offers (`MentionChoices`); nothing without it. */
  readonly mentionable?: MentionChoices;
  readonly onSend: () => void;
  /** The operator can see the conversation: its screen has the focus, and the app is in front. */
  readonly inView: boolean;
  /** The bot whose color tints the composer; none in a room. */
  readonly tint?: Avatar | null;
  /** In a bot's conversation, the reply the AI guessed the operator may send next, or null. */
  readonly suggestion?: SuggestedReply | null;
  /**
   * The composer takes nothing for now, and says why in these words, as while
   * a new bot writes its first message; it takes the draft again once gone.
   */
  readonly paused?: string | null;
  readonly ref?: Ref<ComposerHandle>;
  /** Opens Settings → Voice, where dictation is set up. */
  readonly onSetUpVoice: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const client = useJ3Client();
  const draft = useDraft(target);
  const switching = useReadable(client.draftsSwitching);
  const readFailed = useReadable(client.draftsReadFailed);
  const notSaved = useReadable(client.draftsNotSaved).has(targetKey(target));
  const field = useRef<FieldHandle>(null);
  const attachButton = useRef<ComponentRef<typeof View>>(null);
  const [attachAt, setAttachAt] = useState<MenuAnchor | null>(null);
  const opener = useFileOpener();

  const { text, mentions, files } = draft;
  const label = t("composer.label", { name: recipient });
  const { uploading, sendable, problem } = draftReadiness(text, files);
  const comments = useReadable(client.quoteComments);
  // Passages the text places stand in it as chips; the reply, and the rest, above it.
  const shownQuotes = useMemo(() => draftQuotesShown(draft.quotes, text), [draft.quotes, text]);
  // The draft's passage whose comment is being written, by its index among the draft's quotes.
  const [commenting, setCommenting] = useState<number | null>(null);
  // The draft takes no change while it is handed over, loads, could not be read, or is paused.
  const frozen = draft.sending || switching || readFailed || paused !== null;
  const uploaded = useMemo(
    () =>
      files.flatMap((file): ReadonlyArray<Attachment> =>
        file._tag === "ready" ? [file.attachment] : [],
      ),
    [files],
  );
  const images = useImageFiles(client, uploaded);
  // The field's selection as the operator last left it: what an edit replaces.
  const selection = useRef<readonly [number, number]>([text.length, text.length]);
  const dictation = useDictation({
    target,
    text,
    selection: () => selection.current,
    frozen,
    inView,
    onSetUp: onSetUpVoice,
  });
  const busy = frozen;
  const ready = !busy && sendable;
  const tint = useTint(tintOf);
  const [focused, setFocused] = useState(false);
  // Once the draft is handed over and the field is clear, the composer settles back with a pop.
  const settle = useSharedValue(1);
  const settled = useAnimatedStyle(() => ({ transform: [{ scale: settle.get() }] }));
  const wasSending = useRef(draft.sending);
  useEffect(() => {
    const handedOver = wasSending.current && !draft.sending;
    wasSending.current = draft.sending;
    if (handedOver) {
      settle.set(0.97);
      settle.set(withSpring(1, reanimatedSpring(springs.pop)));
    }
  }, [draft.sending, settle]);
  // Files picked while the draft took no change, which it did not take.
  const [notTaken, setNotTaken] = useState(false);

  // Where the caret is while the field has focus, collapsed; null otherwise.
  const [caret, setCaret] = useState<number | null>(null);
  // Where the caret goes once the text a pick, an attach or dictation wrote has reached the field.
  const placeCaret = useRef<{
    readonly reached: (text: string) => boolean;
    readonly at: number;
    /** Where a selection it makes ends, when it is not a caret. */
    readonly end?: number;
    /** The field takes the focus back, as after a picker, which takes it away. */
    readonly focus: boolean;
  } | null>(null);

  // A prompt its server wrote cut short says so until the operator edits it.
  const [cut, setCut] = useState(false);
  const edit = (change: FieldEdit) => {
    setNotTaken(false);
    setCut(false);
    dictation?.edited(change.text, change.selection[1]);
    const [start, end] = selection.current;
    const followed = followFieldEdit(
      {
        _tag: "change",
        before: text,
        after: change.text,
        // An edit over a selection replaced it; the field does not tell what it wrote.
        over: start < end ? [start, end] : null,
        written: null,
        caret: null,
      },
      mentions,
    );
    selection.current = change.selection;
    client.setDraftText(target, change.text, followed, change.order);
  };

  const choices = busy ? undefined : mentionable;
  const query =
    choices === undefined || caret === null ? null : mentionQuery(text, caret, mentions);
  const options =
    query === null || choices === undefined
      ? []
      : mentionOptions(query.query, choices.candidates, choices.everyone);
  const pick = (option: MentionOption) => {
    if (query === null || caret === null) return;
    const next = insertMention(text, caret, mentions, query, option);
    // A pick that leaves the text as it was changes nothing in the field: the caret moves now.
    if (next.text === text) moveCaret(next.caret);
    else
      placeCaret.current = {
        reached: (shown) => shown === next.text,
        at: next.caret,
        focus: false,
      };
    client.setDraftText(target, next.text, next.mentions);
  };
  const prompt = usePromptPicker({
    botId: busy || target._tag !== "conversation" ? null : target.botId,
    text,
    focused,
    onWritten: (written, wasCut) => {
      setCut(wasCut);
      placeCaret.current = {
        reached: (shown) => shown === written,
        at: written.length,
        focus: true,
      };
      client.setDraftText(target, written, []);
    },
  });
  const offered =
    suggestion !== null &&
    text === "" &&
    files.length === 0 &&
    !busy &&
    options.length === 0 &&
    prompt.options.length === 0 &&
    prompt.chosen === null
      ? suggestion.text
      : null;
  // The suggestion becomes the draft, with the caret after it, to send or change.
  const takeSuggestion = (taken: string) => {
    placeCaret.current = { reached: (shown) => shown === taken, at: taken.length, focus: true };
    client.setDraftText(target, taken, []);
  };
  const moveCaret = (at: number, end = at) => {
    field.current?.select(at, end);
    selection.current = [at, end];
    setCaret(focused && at === end ? at : null);
  };
  // The caret follows the words dictation writes, or goes back where it was.
  const placed = dictation?.placed ?? null;
  useLayoutEffect(() => {
    if (placed === null) return;
    const [at, end] = placed.selection;
    placeCaret.current = { reached: (shown) => shown === placed.text, at, end, focus: false };
  }, [placed]);
  useLayoutEffect(() => {
    const pending = placeCaret.current;
    if (pending === null || !pending.reached(text)) return;
    placeCaret.current = null;
    if (pending.focus) field.current?.focus();
    moveCaret(pending.at, pending.end);
  });

  useImperativeHandle(ref, () => ({
    focus: () => field.current?.focus(),
    quote: (quote) => {
      const now = client.drafts.get().get(targetKey(target));
      const held = now?.text ?? "";
      if (quote.quoted._tag === "message" || holdsQuote(now?.quotes ?? [], quote)) {
        const added = client.quoteInDraft(target, quote);
        if (added === "added") field.current?.focus();
        return added;
      }
      // The passage stands where the caret was, and the caret goes after it.
      const at = Math.min(selection.current[0], held.length);
      const marks = chipCount(held) + 1;
      placeCaret.current = {
        reached: (shown) => chipCount(shown) === marks,
        at: at + 1,
        focus: true,
      };
      const added = client.quoteInDraft(target, quote, at);
      if (added !== "added") placeCaret.current = null;
      return added;
    },
  }));

  const attach = (picked: ReadonlyArray<PickedFile>) => {
    if (picked.length === 0) return;
    // The draft may have changed, or stopped taking changes, while the picker was open.
    const now = client.drafts.get().get(targetKey(target));
    const stillFrozen =
      now?.sending === true || client.draftsSwitching.get() || client.draftsReadFailed.get();
    setNotTaken(stillFrozen);
    if (stillFrozen) return;
    // The files stand where the caret was, and the caret goes after them.
    const held = now?.text ?? "";
    const at = Math.min(selection.current[0], held.length);
    const marks = chipCount(held) + picked.length;
    placeCaret.current = {
      reached: (shown) => chipCount(shown) === marks,
      at: at + picked.length,
      focus: true,
    };
    client.attachFiles(target, picked, at);
  };
  // The keyboard goes first: the + moves down with the composer as it hides, so
  // a menu placed while it was up would be left floating where the + had been.
  // The composer follows the keyboard on the UI thread and takes its last
  // place a frame after the hide reaches here, at once when nothing animates,
  // so the + is measured on that frame.
  const openPicker = () =>
    void KeyboardController.dismiss().then(() =>
      requestAnimationFrame(() =>
        attachButton.current?.measureInWindow((x, y, width, height) =>
          setAttachAt({ x, y, width, height }),
        ),
      ),
    );

  // Each read in vain is said again, though the words are the same.
  const retryRead = () =>
    void client.retryDrafts().then((read) => {
      if (read) field.current?.focus();
      else AccessibilityInfo.announceForAccessibility(t("composer.unread"));
    });

  // A file that cannot go is said once, as it fails.
  const failures = files.flatMap((file) =>
    file._tag === "failed"
      ? [
          t("composer.file.failed", {
            name: file.name,
            reason: fileProblemText(file.problem, i18n),
          }),
        ]
      : [],
  );
  const failuresText = failures.join(" ");
  useEffect(() => {
    if (failuresText !== "") AccessibilityInfo.announceForAccessibility(failuresText);
  }, [failuresText]);

  const alert = notTaken
    ? t("composer.waitToAttach")
    : problem === null
      ? null
      : messageProblemText(problem, i18n);

  // What the composer says inside itself, the most pressing first (decision 0106): nothing
  // shows under it. A file that cannot go was said as it failed; its chip marks it.
  const notes: ReadonlyArray<{
    readonly key: string;
    readonly text: string;
    readonly tone: "blocked" | "muted";
  }> = [
    ...(alert === null ? [] : [{ key: "alert", text: alert, tone: "blocked" } as const]),
    ...(failures.length > 0
      ? [{ key: "failures", text: failuresText, tone: "blocked" } as const]
      : []),
    ...(cut ? [{ key: "cut", text: t("prompt.cut"), tone: "muted" } as const] : []),
    // Over a draft written before, which hides the placeholder that says it.
    ...(paused !== null && text !== ""
      ? [{ key: "paused", text: paused, tone: "muted" } as const]
      : []),
    // Quiet: it clears by itself once the device keeps the draft.
    ...(notSaved
      ? [{ key: "notSaved", text: t("composer.notSaved"), tone: "muted" } as const]
      : []),
  ];

  // A ready file opens; one still uploading, or that failed, has nothing to open yet. A passage's
  // chip opens its comment, where the server takes one.
  const pressChip = (chip: FieldChip) => {
    if (chip._tag === "file") {
      const file = files.find((held) => held.key === chip.key);
      if (file?._tag === "ready") opener.open(file.attachment);
    } else if (chip._tag === "quote" && comments && !busy) {
      setCommenting(chip.index);
    }
  };
  // What a passage's chip and a page's chip read in the field: the passage's words, and what was
  // asked about on the page, then its title.
  const chipWords: ChipWords = {
    quote: ({ quote }) => quoteText(quote) || t("quote.files"),
    page: (page) => {
      const words = page.asked._tag === "image" ? t("page.image") : pageWords(page);
      const quoted = page.asked._tag === "selection" && words !== null ? `“${words}”` : words;
      return quoted === null ? pageTitle(page) : `${quoted} · ${pageTitle(page)}`;
    },
  };
  const removeChip = (chip: FieldChip) => {
    if (busy) return;
    if (chip._tag === "file") client.detachFile(target, chip.key);
    else if (chip._tag === "quote") client.unquoteInDraft(target, chip.index);
    else client.unaskInDraft(target, chip.index);
  };

  return (
    <View className="gap-1.5 px-3 pt-1 pb-2">
      {/* Drafts that load say nothing: it takes a moment. Drafts that could not be read say so until read. */}
      {readFailed && !switching && (
        <View className="flex-row items-center justify-between gap-2 ps-3">
          <Text className="flex-1 text-xs text-muted-foreground">{t("composer.unread")}</Text>
          <PressScale
            accessibilityRole="button"
            onPress={retryRead}
            className="min-h-11 justify-center px-3"
          >
            <Text className="text-sm text-accent">{t("composer.unread.retry")}</Text>
          </PressScale>
        </View>
      )}
      {query !== null && options.length > 0 && (
        <MentionList
          options={options}
          candidates={mentionable?.candidates ?? []}
          label={
            mentionable?.everyone === false ? t("mention.labelConversation") : t("mention.label")
          }
          onPick={pick}
        />
      )}
      {prompt.options.length > 0 && <PromptList options={prompt.options} onPick={prompt.pick} />}
      {prompt.chosen !== null && (
        <PromptForm
          chosen={prompt.chosen}
          onFill={prompt.fill}
          onUse={prompt.use}
          onCancel={() => {
            prompt.cancel();
            field.current?.focus();
          }}
        />
      )}
      <AnimatedView
        // Focused, the border takes the bot's color, which reaches 3:1 on the surface.
        style={[settled, focused && paused === null ? { borderColor: tint.color } : undefined]}
        className={
          paused === null
            ? "rounded-composer border border-input bg-surface"
            : "rounded-composer border border-transparent bg-muted"
        }
      >
        {/* What the composer says about the draft: inside it, over the text, never under it. */}
        {notes.length > 0 && (
          <View className="px-3 pt-1.5">
            {notes.map((note) => (
              <Text
                key={note.key}
                numberOfLines={2}
                accessibilityLiveRegion={note.key === "alert" ? "assertive" : "polite"}
                className={`text-xs ${note.tone === "blocked" ? "text-blocked" : "text-muted-foreground"}`}
              >
                {note.text}
              </Text>
            ))}
          </View>
        )}
        {dictation !== null && <DictationNotice dictation={dictation} />}
        <DraftQuotes
          quotes={shownQuotes.above}
          frozen={frozen}
          onRemove={(index) => client.unquoteInDraft(target, index)}
          onComment={comments ? setCommenting : undefined}
        />
        <QuoteCommentSheet
          quote={commenting === null ? undefined : draft.quotes[commenting]}
          onClose={() => setCommenting(null)}
          onSave={(comment) => {
            const quote = commenting === null ? undefined : draft.quotes[commenting];
            if (quote !== undefined) client.quoteInDraft(target, withComment(quote, comment));
            setCommenting(null);
          }}
        />
        <View className="flex-row items-end">
          <PressScale
            depth="round"
            accessibilityRole="button"
            accessibilityLabel={t("composer.attach")}
            accessibilityState={{ disabled: busy }}
            ref={attachButton}
            onPress={busy ? undefined : openPicker}
            frame={composerButtonFrame}
            hitSlop={composerButtonSlop}
            className="size-8 items-center justify-center rounded-full active:bg-muted"
          >
            <Icon icon={Plus} size="lg" color="accent-muted-foreground" />
          </PressScale>
          <ChipField
            ref={field}
            value={text}
            files={files}
            quotes={shownQuotes.placed}
            pages={draft.pages}
            words={chipWords}
            images={images}
            mentions={fieldMentions(text, mentions, mentionable)}
            placeholder={paused ?? offered ?? label}
            editable={!busy}
            label={paused ?? label}
            onEdit={edit}
            onSelection={(next) => {
              selection.current = next;
              setCaret(next[0] === next[1] ? next[1] : null);
            }}
            onFocusChange={(now) => {
              const [start, end] = selection.current;
              setCaret(now && start === end ? end : null);
              setFocused(now);
            }}
            onPressChip={pressChip}
            onRemoveChip={removeChip}
          />
          {offered !== null && (
            <Animated.View entering={appear} className="self-center">
              <PressScale
                accessibilityRole="button"
                accessibilityLabel={t("composer.suggestion.useLabel")}
                accessibilityHint={t("composer.suggestion", { text: offered })}
                onPress={() => takeSuggestion(offered)}
                className="min-h-11 justify-center rounded-full px-3 active:bg-muted"
              >
                <Text className="text-sm font-medium text-muted-foreground">
                  {t("composer.suggestion.use")}
                </Text>
              </PressScale>
            </Animated.View>
          )}
          {dictation !== null && (
            // A prompt being filled in or written owns the draft until it is.
            <DictationControl
              dictation={dictation}
              unavailable={frozen || prompt.chosen !== null}
            />
          )}
          <SendButton
            state={draft.sending ? "sending" : ready ? "ready" : "disabled"}
            tint={tint.color}
            hint={uploading ? t("composer.stillUploading") : undefined}
            onSend={onSend}
          />
        </View>
      </AnimatedView>
      <Menu
        anchor={attachAt}
        edge="start"
        onClose={() => setAttachAt(null)}
        label={t("composer.attach")}
        entries={[
          {
            label: t("composer.attach.photos"),
            icon: Images,
            onPress: () => void pickPhotos().then(attach),
          },
          {
            label: t("composer.attach.files"),
            icon: Paperclip,
            onPress: () => void pickDocuments().then(attach),
          },
        ]}
      />
    </View>
  );
}

/**
 * Send, in three looks: nothing to send yet, a message ready to go, whose
 * arrow pops in on the bot's color, and one on its way, whose arrow leaves
 * upward with it.
 */
function SendButton({
  state,
  tint,
  hint,
  onSend,
}: {
  readonly state: "disabled" | "ready" | "sending";
  readonly tint: string;
  readonly hint: string | undefined;
  readonly onSend: () => void;
}) {
  const { t } = useI18n();
  const scale = useSharedValue(1);
  const lift = useSharedValue(0);
  const arrow = useAnimatedStyle(() => ({
    opacity: 1 - lift.get(),
    transform: [{ translateY: -10 * lift.get() }, { scale: scale.get() }],
  }));
  useEffect(() => {
    if (state === "ready") {
      lift.set(0);
      scale.set(0.4);
      scale.set(withSpring(1, reanimatedSpring(springs.pop)));
    } else if (state === "sending") {
      lift.set(withTiming(1, { duration: 220, easing: Easing.bezier(0.2, 0.8, 0.2, 1) }));
    } else {
      lift.set(0);
      scale.set(1);
    }
  }, [state, scale, lift]);
  const filled = state !== "disabled";
  return (
    <PressScale
      depth="round"
      accessibilityRole="button"
      accessibilityLabel={t("composer.send")}
      accessibilityHint={hint}
      accessibilityState={{ disabled: state !== "ready", busy: state === "sending" }}
      onPress={state === "ready" ? onSend : undefined}
      frame={composerButtonFrame}
      hitSlop={composerButtonSlop}
      style={filled ? { backgroundColor: tint } : undefined}
      className={`size-8 items-center justify-center rounded-full ${filled ? "" : "bg-muted"}`}
    >
      <Animated.View style={arrow}>
        <Icon
          icon={ArrowUp}
          size="lg"
          color={filled ? "accent-avatar-ink" : "accent-muted-foreground"}
        />
      </Animated.View>
    </PressScale>
  );
}

/**
 * Each pick that counts as the draft stands, which the field draws as its
 * chip, so what it shows is what goes: in a room, each member it addresses;
 * in a bot's conversation, each bot and room it mentions (`namedMentions`).
 * `@everyone`, and what is no longer offered, stay text.
 */
function fieldMentions(
  text: string,
  mentions: ReadonlyArray<DraftMention>,
  choices: MentionChoices | undefined,
): ReadonlyArray<FieldMention> {
  if (choices === undefined) return [];
  const { candidates } = choices;
  const counted = choices.everyone
    ? standingMentions(text, mentions)
    : namedMentions(text, mentions, candidates);
  return counted.flatMap((mention): ReadonlyArray<FieldMention> => {
    if (mention._tag === "everyone") return [];
    const at = mention.position;
    const token = `@${mention.label}`;
    if (mention._tag === "bot") {
      const bot = candidates.find(
        (candidate) => candidate._tag === "bot" && candidate.id === mention.botId,
      );
      if (bot?._tag !== "bot") return [];
      return [{ at, text: token, of: { _tag: "bot", botId: bot.id, avatar: bot.avatar } }];
    }
    const room = candidates.find(
      (candidate) => candidate._tag === "room" && candidate.id === mention.roomId,
    );
    if (room?._tag !== "room") return [];
    return [{ at, text: token, of: { _tag: "room", members: room.members } }];
  });
}

/**
 * What the operator can mention, above the composer: bots, each by its name
 * over its title, rooms or `@everyone`, named for a screen reader by `label`.
 * A tap picks.
 */
function MentionList({
  options,
  candidates,
  label,
  onPick,
}: {
  readonly options: ReadonlyArray<MentionOption>;
  readonly candidates: ReadonlyArray<MentionCandidate>;
  readonly label: string;
  readonly onPick: (option: MentionOption) => void;
}) {
  const { t } = useI18n();
  return (
    <ScrollView
      accessibilityLabel={label}
      // A tap picks without closing the keyboard.
      keyboardShouldPersistTaps="always"
      className="max-h-60 grow-0 rounded-lg border border-border bg-surface"
      contentContainerClassName="p-1"
    >
      {options.map((option) => {
        const candidate =
          option._tag === "everyone"
            ? undefined
            : candidates.find((one) => one._tag === option._tag && one.id === option.id);
        return (
          <PressScale
            key={option._tag === "everyone" ? EVERYONE : `${option._tag}:${option.id}`}
            depth="row"
            accessibilityRole="button"
            onPress={() => onPick(option)}
            className="min-h-11 flex-row items-center gap-2 rounded-md px-2 active:bg-muted"
          >
            {option._tag === "everyone" ? (
              <>
                <Icon icon={Users} size="lg" color="accent-muted-foreground" />
                <Text className="text-base text-foreground">@{EVERYONE}</Text>
                <Text numberOfLines={1} className="shrink text-xs text-muted-foreground">
                  {t("mention.everyone")}
                </Text>
              </>
            ) : (
              <>
                {candidate?._tag === "bot" && (
                  <BotAvatar
                    avatar={candidate.avatar}
                    seed={candidate.id}
                    state="idle"
                    size={24}
                    still
                  />
                )}
                {candidate?._tag === "room" && (
                  <RoomAvatar members={candidate.members} size={24} ground="surface" />
                )}
                {candidate?._tag === "bot" && candidate.title !== "" ? (
                  <View className="min-w-0 shrink py-1">
                    <Text numberOfLines={1} className="text-base text-foreground">
                      {option.name}
                    </Text>
                    <Text numberOfLines={1} className="text-xs text-muted-foreground">
                      {candidate.title}
                    </Text>
                  </View>
                ) : (
                  <Text numberOfLines={1} className="shrink text-base text-foreground">
                    {option.name}
                  </Text>
                )}
                {option._tag === "room" && (
                  <Text className="ms-auto shrink-0 ps-2 text-xs text-muted-foreground">
                    {t("mention.room")}
                  </Text>
                )}
              </>
            )}
          </PressScale>
        );
      })}
    </ScrollView>
  );
}
