// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  AskedPage,
  Attachment,
  Avatar,
  MessageQuote,
  SuggestedReply,
} from "@j3-bots/contracts";
import {
  ArrowUpIcon,
  AudioLinesIcon,
  MonitorDotIcon,
  PaperclipIcon,
  PlusIcon,
  PointerIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { DraftFile, DraftMention } from "@j3-bots/client-runtime";
import { useRestored } from "@j3-bots/client-runtime/react";
import {
  draftFileName,
  draftQuotesShown,
  draftReadiness,
  draftTakesReply,
  draggedText,
  EVERYONE,
  FILE_MARK,
  holdsQuote,
  insertMention,
  isMark,
  markCount,
  mentionOptions,
  mentionQuery,
  movedOption,
  namedMentions,
  PAGE_MARK,
  pageKey,
  pageOpens,
  QUOTE_MARK,
  quoteKey,
  standingMentions,
  takesSuggestion,
  type DraggedText,
  type Mentionable,
  type MentionOption,
  writtenMentions,
} from "@j3-bots/client-runtime/presentation";
import { useI18n } from "../app/context";
import {
  draftFileDetail,
  fileProblemText,
  messageProblemText,
} from "@j3-bots/client-runtime/wording";
import { springs } from "@j3-bots/design-tokens";
import { tintOf } from "../lib/botTint";
import { cn } from "../lib/cn";
import { coarsePointer } from "../lib/coarsePointer";
import { play } from "../lib/motion";
import { type FieldInput, followFieldInput } from "../lib/fieldEdit";
import { useAttachmentImage } from "./attachmentImages";
import { BotAvatar } from "./avatar/BotAvatar";
import { RoomAvatar, type RoomAvatarMember } from "./avatar/RoomAvatar";
import { Fold } from "./Fold";
import { DictationControl, DictationNotice, type DictationSource, useDictation } from "./Dictation";
import {
  ChipField,
  dropOffset,
  type FieldChange,
  type FieldChip,
  type FieldRun,
  fieldSelection,
  fieldText,
  selectInField,
} from "./ChipField";
import { FileKindIcon } from "./FileCard";
import { MentionChip, RoomMentionChip } from "./MentionChip";
import { type PromptMenu, PromptForm, PromptList, usePromptPicker } from "./PromptPicker";
import { InlineDraftPage } from "./PageChips";
import { DraftQuoteChips, InlineDraftQuote } from "./Quotes";
import { Button } from "./ui/button";
import { Kbd } from "./ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./ui/menu";
import { Hint } from "./ui/tooltip";
import { Icon } from "./ui/icon";

/**
 * A line the composer shows inside itself, over the text: a problem in the
 * `blocked` tone, or a quiet state. Whatever a composer has to say goes here
 * (decision 0106), never under it.
 */
interface ComposerNote {
  readonly key: string;
  readonly text: string;
  readonly tone: "blocked" | "muted";
}

/**
 * The send button's three looks: nothing to send yet, a message ready to go,
 * and one on its way.
 */
type SendState = "disabled" | "ready" | "sending";

const sendButton = cn(
  "border-0 aria-disabled:opacity-100",
  "data-[send=disabled]:bg-muted data-[send=disabled]:text-muted-foreground",
  "data-[send=ready]:bg-(--tint) data-[send=ready]:text-avatar-ink data-[send=ready]:hover:bg-[color-mix(in_oklab,var(--tint)_85%,var(--background))]",
  "data-[send=sending]:bg-(--tint) data-[send=sending]:text-avatar-ink",
);

/** What the composer offers after `@`: a bot, drawn by its face, or a room, by its mark. */
export type MentionCandidate =
  | (Extract<Mentionable, { readonly _tag: "bot" }> & {
      readonly avatar: Avatar;
      /** What the bot is for, under its name; empty when it has none. */
      readonly title: string;
    })
  | (Extract<Mentionable, { readonly _tag: "room" }> & {
      readonly members: ReadonlyArray<RoomAvatarMember>;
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

interface ComposerProps {
  /** Which draft this is. Files the composer did not take are forgotten when it changes. */
  readonly draftKey: string;
  /** Who the message goes to: a bot's or a room's name. */
  readonly recipient: string;
  /** The draft's text, with a mark where each of its files stands. */
  readonly value: string;
  /** The mentions picked in `value`. Only a room has any. */
  readonly mentions?: ReadonlyArray<DraftMention>;
  /**
   * The new text, with the picked mentions that still stand in it, moved along
   * with it, and the keys of the files it still places, in their new order,
   * when that changed.
   */
  readonly onValueChange: (
    value: string,
    mentions: ReadonlyArray<DraftMention>,
    order?: ReadonlyArray<string>,
  ) => void;
  /** The files in the draft, as they upload, in the order of their marks. */
  readonly files?: ReadonlyArray<DraftFile>;
  /** The messages the draft quotes: its reply first, when it has one, then passages. */
  readonly quotes?: ReadonlyArray<MessageQuote>;
  /** Takes the quote at `index` out of the draft. */
  readonly onUnquote?: (index: number) => void;
  /**
   * Sets the operator's comment on the passage the draft quotes at `index`
   * (decision 0106); empty takes it off. Without it, as facing a server that
   * takes no comments, a passage offers none.
   */
  readonly onCommentQuote?: (index: number, comment: string) => void;
  /** The pages of the browser the draft asks about (decision 0123), in the order of their marks. */
  readonly pages?: ReadonlyArray<AskedPage>;
  /** Takes the page at `index` out of the draft. */
  readonly onUnask?: (index: number) => void;
  /** The draft is on its way to the outbox, for a few milliseconds: it takes no change. */
  readonly sending?: boolean;
  /**
   * The drafts of the pairing this device follows now are being read, after
   * another pairing ended: until they show, the draft takes no change.
   */
  readonly loading?: boolean;
  /**
   * The drafts could not be read: the draft takes no change, and says so,
   * until `onRetry` reads them. It resolves with whether it did.
   */
  readonly unread?: { readonly onRetry: () => Promise<boolean> };
  /** The device could not keep the draft as it shows: it is in memory only, and is saved again. */
  readonly notSaved?: boolean;
  /**
   * The composer takes nothing for now, and says why in these words, as while
   * a new bot writes its first message: it shows muted, its draft kept as it
   * is, and takes the draft again once this is gone.
   */
  readonly paused?: string | null;
  /**
   * Files the operator picked, pasted or dropped, to place at `at` in the
   * text, or after it. Without it, the composer takes no files.
   */
  readonly onAttachFiles?: (files: ReadonlyArray<File>, at?: number) => void;
  readonly onDetachFile?: (key: string) => void;
  /** Opens a file of the draft the server already holds. */
  readonly onOpenFile?: (attachment: Attachment) => void;
  /**
   * Opens the sheet that records the screen for this draft (decision 0098):
   * `+` then offers it beside files. Only the desktop app records.
   */
  readonly onRecordScreen?: () => void;
  /**
   * Puts the bot on the person's screen (decision 0192), with a button of its
   * own beside the microphone. Only the desktop app does.
   */
  readonly onOpenScreen?: () => void;
  /** The shortcut that does so from anywhere, as shown on screen, when it is for this bot. */
  readonly screenShortcut?: string | undefined;
  /** `+`'s menu is open as the composer first shows, as the gallery shows it. */
  readonly addMenuOpen?: boolean;
  readonly onSend: () => void;
  /** Dictation, where the server offers it: a microphone beside Send. */
  readonly dictation?: DictationSource | undefined;
  /** It is put away, as with the window it is in: it hears nothing, and looks as it did. */
  readonly away?: boolean;
  /**
   * Text the operator wrote here was replaced in another tab, and can come
   * back. `revision` changes whenever newer text is replaced, which is
   * announced again.
   */
  readonly replaced?: {
    readonly revision: number;
    readonly onRestore: () => void;
    readonly onDismiss: () => void;
  };
  readonly inputRef?: RefObject<HTMLDivElement | null>;
  /**
   * What typing `@` offers (`MentionChoices`). Only a pick mentions one; a
   * name typed or pasted mentions nothing.
   */
  readonly mentionable?: MentionChoices;
  /**
   * In a bot's conversation, the prompts its connectors offer: a draft that is
   * `/` and a word offers those that match it, and what a prompt's server
   * writes replaces the draft.
   */
  readonly prompts?: PromptMenu;
  /**
   * The reply the operator may well send next (`offeredReply`), with the
   * message it follows, or null. It is never sent by itself: see the
   * composer.
   */
  readonly suggestion?: SuggestedReply | null;
  /** The operator set aside the suggestion after this message, which is not given here again. */
  readonly onSetAside?: (after: SuggestedReply["after"]) => void;
}

/**
 * Puts the focus in a composer's field, `field`, with the caret after its
 * text, as after Reply, which adds to the draft from elsewhere.
 */
function focusAtEnd(field: HTMLElement | null) {
  if (field === null) return;
  field.focus();
  selectInField(field, fieldText(field).length);
}

/** How many marks `text` holds, files', passages' and pages' together. */
const allMarks = (text: string) => Array.from(text).filter(isMark).length;

// Where the caret last stood in each composer's field, and in which draft, which Quote puts a
// passage at once the focus has gone to the message it is taken from.
const carets = new WeakMap<HTMLElement, { readonly draftKey: string; readonly at: number }>();
// Where the caret goes in a field once its draft holds this many marks: after what just went in.
const caretsAfter = new WeakMap<HTMLElement, { readonly marks: number; readonly at: number }>();
// Where the caret last stood in each draft's text, whichever field showed it, where a page the
// operator asks about from the browser goes; and where the caret goes in that draft's field once
// its text holds the page's chip.
const draftCarets = new Map<string, number>();
const askedCarets = new Map<string, { readonly marks: number; readonly at: number }>();

const keepCaret = (field: HTMLElement, draftKey: string, at: number) => {
  carets.set(field, { draftKey, at });
  draftCarets.set(draftKey, at);
};

/**
 * Adds `page`, which the operator asks about from a page of the browser, to
 * the draft `draftKey` (decision 0123): where the caret last stood in its
 * text, or after it, as an inline chip, and the caret stands after it once
 * that draft's composer shows it. A page the draft already asks about stays
 * where it is, and comes with no file again. `add` adds it at `at` in the
 * text and says whether it did. `attach`, when given, puts `files` files
 * right after a new chip, at `at`, and the caret stands after them too.
 */
export function askInComposer(
  draftKey: string,
  draft: { readonly text: string; readonly pages: ReadonlyArray<AskedPage> },
  page: AskedPage,
  add: (at: number) => "added" | "full" | "not-now",
  files?: { readonly count: number; readonly attach: (at: number) => void },
): "added" | "full" | "not-now" {
  const { text } = draft;
  const at = Math.min(draftCarets.get(draftKey) ?? text.length, text.length);
  const known = draft.pages.some((each) => pageKey(each) === pageKey(page));
  // Asked about again, the page stays as it is: its file came with it the first time.
  if (known) return add(at);
  const marks = 1 + (files?.count ?? 0);
  // Set first: the draft may show before `add` returns.
  askedCarets.set(draftKey, { marks: allMarks(text) + marks, at: at + marks });
  const added = add(at);
  if (added !== "added") {
    askedCarets.delete(draftKey);
    return added;
  }
  files?.attach(at + 1);
  return added;
}

/**
 * Adds `quote` to the draft of the composer whose field is `field`, and takes
 * the operator there (decision 0118). A new passage goes where the caret last
 * stood in the field, or after the text, as an inline chip, and the caret
 * stands after it; a reply, or a passage the draft already quotes, goes as
 * before, with the caret after the text. `add` adds it, at `at` in the text
 * when that is given, and says whether it did.
 */
export function quoteInComposer(
  field: HTMLElement | null,
  quote: MessageQuote,
  drafted: ReadonlyArray<MessageQuote>,
  add: (at?: number) => "added" | "full" | "not-now",
) {
  if (field === null || quote.quoted._tag === "message" || holdsQuote(drafted, quote)) {
    if (add() === "added") focusAtEnd(field);
    return;
  }
  const text = fieldText(field);
  const at = Math.min(carets.get(field)?.at ?? text.length, text.length);
  // Set first: the draft may show before `add` returns.
  caretsAfter.set(field, { marks: allMarks(text) + 1, at: at + 1 });
  if (add(at) !== "added") {
    caretsAfter.delete(field);
    return;
  }
  field.focus();
}

/**
 * The key that takes a suggested reply, after its text: Tab, or Space where
 * the screen is touched. Pressed, it takes it as well, but for a touch while
 * `field` has no focus: that one opens the keyboard, as anywhere else in the
 * field, since the key may stand in its middle, where the operator taps to
 * write words of their own.
 */
function SuggestionKey({
  field,
  onTake,
}: {
  readonly field: RefObject<HTMLElement | null>;
  readonly onTake: () => void;
}) {
  const { t } = useI18n();
  // Whether the last press on it was a touch that found the field without the focus.
  const opening = useRef(false);
  return (
    <button
      type="button"
      onPointerDown={(event) => {
        // The field keeps the focus, so the keyboard stays up on a touch screen.
        event.preventDefault();
        opening.current = event.pointerType === "touch" && field.current !== document.activeElement;
      }}
      onClick={(event) => {
        // A click with no press before it, as from the keyboard or a screen reader, counts none.
        if (opening.current && event.detail > 0) field.current?.focus();
        else onTake();
      }}
      aria-label={t("composer.suggestion.useLabel")}
      className="pressable pointer-events-auto relative -top-px inline-flex cursor-pointer rounded-sm align-middle outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:-top-0.5 pointer-coarse:before:absolute pointer-coarse:before:-inset-3.5"
    >
      <Kbd aria-hidden className="pointer-coarse:hidden">
        {t("composer.suggestion.tab")}
      </Kbd>
      <Kbd aria-hidden className="hidden pointer-coarse:inline-flex">
        {t("composer.suggestion.space")}
      </Kbd>
    </button>
  );
}

/**
 * The composer at the bottom of a conversation: a rounded rectangle that
 * grows with its text. Enter sends, Shift+Enter starts a new line. Files
 * picked, pasted or dropped upload at once and stand in the text as chips:
 * where the caret was, or where they were dropped. A chip shows its image or
 * its kind, and its name; it is deleted as one character, and a click opens
 * its file once uploaded. A file that cannot go says why inside the composer.
 * The message goes once every file has uploaded. Where dictation exists, a
 * microphone stands beside Send (`useDictation`): while it records, it opens
 * into a capsule with the time and the voice's level, the field still takes
 * typing, and Escape cancels it; the words land where the caret was, and
 * nothing it hears is sent by itself. Why it gave no words shows inside the
 * composer, over the text, with Set up where that fixes it. A message over a limit
 * of `message.send` is kept, and says why instead of sending. While Send hands
 * the draft over, or the drafts load or could not be read, the field stays
 * focused but read-only, and attaching and removing files show as
 * unavailable; files dropped or pasted meanwhile are not taken, and the
 * composer asks for them again. A draft that could not be
 * read says so above the composer, with a way to read it again: once read, the
 * focus returns to the field; read in vain, it says so again. A draft the
 * device could not keep says so quietly inside the composer until it is kept. Text
 * replaced in another tab is offered back above the composer until the operator
 * restores or dismisses it; either way the focus returns to the field. The
 * field draws no ring of its own: while anything in it has focus, the composer
 * takes a calm border and halo in the conversation's tint. In a room,
 * `@` opens a list of the members and `@everyone` above the composer: arrow keys
 * move through it, keeping the active option in view, Enter or Tab picks, so
 * a second Enter sends, Escape closes it until the next `@`, and a tap picks
 * without taking the focus from the field. Only a pick mentions a member. In a bot's
 * conversation, `/` opens the prompts its connectors offer the same way; a
 * prompt with arguments asks for them above the composer, and what its server
 * writes becomes the draft, which the operator reads and sends as their own.
 * A suggested reply shows whole in place of the placeholder while the draft
 * is empty, or only quotes the message it answers, no list is open and nothing
 * is dictated, and ends in the key that takes it, which can be pressed too:
 * Tab, or a space where the screen is touched. Taken, it is the draft's text
 * where it stood, with the caret after it, to send or change, and one undo
 * takes it back; Escape sets it aside until a later answer brings another. It
 * leaves as soon as the operator types. What the draft quotes shows inside
 * the composer, above the text, each as a chip with a way out, after which
 * the focus returns to the field; a passage's pencil takes a comment on it.
 * While paused, as while a new bot writes its first message, the composer
 * shows muted and takes nothing, like a draft being read; why stands in place
 * of the placeholder, or inside it over a draft written before, which it keeps.
 *
 * Nothing shows under the composer (decision 0106): what it has to say about
 * the draft (a file that cannot go, a limit, dictation, a draft not kept)
 * is a quiet line inside it, over the text, and its words are announced as
 * they were before. Typing goes on meanwhile.
 */
export function Composer({
  draftKey,
  recipient,
  value,
  mentions = [],
  onValueChange,
  files = [],
  quotes = [],
  onUnquote,
  onCommentQuote,
  pages = [],
  onUnask,
  sending = false,
  loading = false,
  unread,
  notSaved = false,
  paused = null,
  onAttachFiles,
  onDetachFile,
  onOpenFile,
  onRecordScreen,
  onOpenScreen,
  screenShortcut,
  addMenuOpen = false,
  onSend,
  dictation: dictationSource,
  away = false,
  replaced,
  inputRef,
  mentionable,
  prompts,
  suggestion = null,
  onSetAside,
}: ComposerProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const pickerRef = useRef<HTMLInputElement>(null);
  const ownFieldRef = useRef<HTMLDivElement>(null);
  const fieldRef = inputRef ?? ownFieldRef;
  const waitingId = useId();
  const suggestionId = useId();
  const pausedId = useId();
  const label = t("composer.label", { name: recipient });
  const { uploading, sendable, problem } = draftReadiness(value, files);
  // The field's selection as the operator last left it: what an edit replaces,
  // where files attached go, and where dictated words go.
  const selection = useRef<readonly [number, number] | null>(null);
  // Without a change the draft can take now, nothing starts dictating.
  const settled = !sending && !loading && unread === undefined && paused === null;
  const dictation = useDictation({
    source: dictationSource,
    away,
    draftKey,
    value,
    mentions,
    field: fieldRef,
    selection: () => selection.current,
    available: settled,
    onValueChange: (text, moved) => onValueChange(text, moved),
  });
  // The draft takes no change while it is handed over, loads, could not be read or is paused.
  const frozen = !settled;
  // Files the draft already held when shown appear in place; only those attached since arrive.
  const restored = useRestored(
    draftKey,
    files.map((file) => file.key),
    loading || unread !== undefined,
  );
  const ready = !frozen && sendable;
  // Files dropped or pasted while the draft took no change, which it did not take.
  const [notTaken, setNotTaken] = useState(false);
  // They were not taken for this draft: another conversation's composer does not ask for them.
  const [notTakenFor, setNotTakenFor] = useState(draftKey);
  if (notTakenFor !== draftKey) {
    setNotTakenFor(draftKey);
    setNotTaken(false);
  }
  const send = () => {
    if (ready) onSend();
  };
  const sendState: SendState = sending ? "sending" : ready ? "ready" : "disabled";
  // Once the draft is handed over and the field is clear, the composer settles back with a pop.
  const boxRef = useRef<HTMLDivElement>(null);
  const wasSending = useRef(sending);
  useEffect(() => {
    const handedOver = wasSending.current && !sending;
    wasSending.current = sending;
    if (handedOver && boxRef.current !== null) {
      play(boxRef.current, [{ transform: "scale(0.97)" }, { transform: "none" }], springs.pop);
    }
  }, [sending]);
  // A caret remembered in another draft's text is no place in this one's: the field stays as
  // the composer moves to another conversation.
  useEffect(() => {
    const field = fieldRef.current;
    if (field !== null && carets.get(field)?.draftKey !== draftKey) carets.delete(field);
  }, [draftKey, fieldRef]);
  const remember = (element: HTMLElement) => {
    selection.current = fieldSelection(element) ?? selection.current;
    if (selection.current !== null) keepCaret(element, draftKey, selection.current[1]);
  };
  const detach = (key: string) => {
    if (!frozen) onDetachFile?.(key);
  };
  const focusField = () => fieldRef.current?.focus();
  // The passages the text places stand in it; the reply, and any placed nowhere, above it.
  const shownQuotes = draftQuotesShown(quotes, value);
  // The field's chips, in the order of the marks they stand for.
  const chips: ReadonlyArray<FieldChip> = (() => {
    const drawn: Array<FieldChip> = [];
    let file = 0;
    let passage = 0;
    let paged = 0;
    for (const char of value) {
      if (char === FILE_MARK) {
        const each = files[file];
        file += 1;
        if (each === undefined) continue;
        drawn.push({
          key: each.key,
          content: (
            <DraftFileChip
              file={each}
              arriving={!restored.has(each.key)}
              onRemove={onDetachFile ? () => detach(each.key) : undefined}
              onOpen={onOpenFile}
              unavailable={frozen}
            />
          ),
        });
      } else if (char === PAGE_MARK) {
        const index = paged;
        paged += 1;
        const page = pages[index];
        if (page === undefined) continue;
        drawn.push({
          key: pageKey(page),
          mark: char,
          copy: pageOpens(page),
          content: (
            <InlineDraftPage
              page={page}
              unavailable={frozen}
              onRemove={() => {
                onUnask?.(index);
                focusField();
              }}
            />
          ),
        });
      } else if (char === QUOTE_MARK) {
        const placed = shownQuotes.placed[passage];
        passage += 1;
        if (placed === undefined) continue;
        const { quote, index } = placed;
        drawn.push({
          key: quoteKey(quote),
          mark: char,
          copy: quote.quoted._tag === "passage" ? `“${quote.quoted.text}”` : "",
          content: (
            <InlineDraftQuote
              quote={quote}
              unavailable={frozen}
              onRemove={() => {
                onUnquote?.(index);
                focusField();
              }}
              onComment={
                onCommentQuote === undefined
                  ? undefined
                  : (comment) => {
                      onCommentQuote(index, comment);
                      focusField();
                    }
              }
            />
          ),
        });
      }
    }
    return drawn;
  })();
  // Text being dragged out of the field, with the mentions in it, which a drop back in moves.
  const dragged = useRef<DraggedText | null>(null);
  const mention = useMentionPicker({
    draftKey,
    value,
    mentions,
    onValueChange,
    field: fieldRef,
    choices: frozen ? undefined : mentionable,
  });
  const prompt = usePromptPicker({
    draftKey,
    value,
    onValueChange: (text) => onValueChange(text, []),
    field: fieldRef,
    menu: frozen ? undefined : prompts,
  });
  const offered =
    suggestion !== null &&
    draftTakesReply({ text: value, files, quotes }, suggestion) &&
    dictation.phase === "idle" &&
    !frozen &&
    !mention.open &&
    !prompt.open &&
    prompt.chosen === null
      ? suggestion.text
      : null;
  // Follows an edit of the field, with the mentions and files that still stand after it.
  const follow = (change: FieldChange) => {
    // A space already typed, as by a keyboard whose edits cannot be stopped (`onBeforeInput`).
    if (offered !== null && takesSuggestion(change.text) && coarsePointer()) {
      takeSuggestion(offered);
      return;
    }
    setNotTaken(false);
    dictation.edited(change.text, change.selection[1]);
    const edit: FieldInput = {
      before: value,
      after: change.text,
      inputType: change.inputType,
      data: change.data,
      selection: selection.current,
      now: change.selection,
    };
    const reordered =
      change.order.length !== chips.length ||
      change.order.some((key, index) => chips[index]?.key !== key);
    onValueChange(
      change.text,
      followFieldInput(edit, mentions, dragged.current),
      reordered ? change.order : undefined,
    );
    selection.current = change.selection;
    if (fieldRef.current !== null) {
      keepCaret(fieldRef.current, draftKey, change.selection[1]);
    }
    mention.follow(change.text, change.selection);
    prompt.edited();
  };
  // Where the caret goes once files attached at it are in the text: after them.
  const caretAfter = useRef<{ readonly marks: number; readonly at: number } | null>(null);
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (field === null) return;
    // A page asked about from the browser, put where the caret was in this draft: the operator is
    // taken there, also to a composer that opened for it.
    const asked = askedCarets.get(draftKey);
    if (asked !== undefined && allMarks(value) === asked.marks) {
      askedCarets.delete(draftKey);
      field.focus();
      selectInField(field, asked.at);
      selection.current = [asked.at, asked.at];
      keepCaret(field, draftKey, asked.at);
      return;
    }
    // A passage Quote put at the caret.
    const quoted = caretsAfter.get(field);
    if (quoted !== undefined && allMarks(value) === quoted.marks) {
      caretsAfter.delete(field);
      if (field.ownerDocument.activeElement !== field) return;
      selectInField(field, quoted.at);
      selection.current = [quoted.at, quoted.at];
      keepCaret(field, draftKey, quoted.at);
      return;
    }
    const pending = caretAfter.current;
    if (pending === null || markCount(value) !== pending.marks) return;
    caretAfter.current = null;
    if (field.ownerDocument.activeElement !== field) return;
    selectInField(field, pending.at);
    selection.current = [pending.at, pending.at];
  }, [draftKey, fieldRef, value]);
  const attach = (list: FileList | null, at?: number) => {
    if (!onAttachFiles || list === null || list.length === 0) return;
    setNotTaken(frozen);
    if (frozen) return;
    const place = at ?? selection.current?.[0];
    if (place !== undefined) {
      caretAfter.current = { marks: markCount(value) + list.length, at: place + list.length };
    }
    onAttachFiles([...list], place);
  };
  // The suggestion becomes the draft, with the caret after it, to send or change.
  const takeSuggestion = (text: string) => {
    const field = fieldRef.current;
    if (field === null) return;
    field.focus();
    // Over whatever the field holds, as the space that took it.
    selectInField(field, 0, fieldText(field).length);
    // Written as the browser's own edit, which the field follows, so undo takes it back. Where the
    // browser does not write it, the field draws it.
    if (!field.ownerDocument.execCommand("insertText", false, text)) {
      caretAfter.current = { marks: 0, at: text.length };
    }
    onValueChange(
      text,
      mentionable === undefined
        ? []
        : writtenMentions(text, mentionable.candidates, mentionable.everyone),
    );
  };
  // The notice leaves with the button that was pressed: the focus goes back to the text.
  const answerReplaced = (answer: () => void) => {
    answer();
    focusField();
  };
  // Each read in vain is a new alert, so it is announced again though the words are the same.
  const [failedReads, setFailedReads] = useState(0);
  const retryRead = (onRetry: () => Promise<boolean>) =>
    void onRetry().then((read) => {
      if (read) focusField();
      else setFailedReads((count) => count + 1);
    });
  const failures = files.flatMap((file) =>
    file._tag === "failed"
      ? [
          {
            key: file.key,
            text: t("composer.file.failed", {
              name: file.name,
              reason: fileProblemText(file.problem, i18n),
            }),
          },
        ]
      : [],
  );
  // Files just dropped and not taken come first: the operator is waiting on them now.
  const alert = notTaken
    ? t("composer.waitToAttach")
    : problem === null
      ? null
      : messageProblemText(problem, i18n);
  // What the composer says inside itself, the most pressing first. A file that cannot go is
  // announced once, above; its chip marks it.
  const notes: ReadonlyArray<ComposerNote> = [
    ...(alert === null ? [] : [{ key: "alert", text: alert, tone: "blocked" } as const]),
    ...failures.map((failure) => ({ ...failure, tone: "blocked" }) as const),
    ...(prompt.cut ? [{ key: "cut", text: t("prompt.cut"), tone: "muted" } as const] : []),
    // Over a draft written before, which hides the placeholder that says it.
    ...(paused !== null && value !== ""
      ? [{ key: "paused", text: paused, tone: "muted" } as const]
      : []),
    // Quiet: it clears by itself once the device keeps the draft.
    ...(notSaved
      ? [{ key: "notSaved", text: t("composer.notSaved"), tone: "muted" } as const]
      : []),
  ];
  return (
    <form
      data-slot="composer"
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      onKeyDown={(event) => {
        dictation.onKeyDown(event);
      }}
      onDragOver={(event) => {
        if (onAttachFiles && event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        // Files dropped on the field go where they were dropped; the field took them.
        if (event.defaultPrevented) return;
        if (!onAttachFiles || event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        attach(event.dataTransfer.files);
      }}
    >
      {/* Drafts that load say nothing: it takes a moment. Drafts that could not be read say so until read. */}
      <div key={draftKey} className="-mb-1.5">
        <Fold>
          {unread && !loading && (
            <div className="flex flex-wrap items-center justify-end gap-x-2 ps-3 pe-1 pb-1.5 text-xs text-muted-foreground">
              <p key={failedReads} role="alert" className="me-auto py-1">
                {t("composer.unread")}
              </p>
              <Button variant="ghost" size="sm" onClick={() => retryRead(unread.onRetry)}>
                {t("composer.unread.retry")}
              </Button>
            </div>
          )}
        </Fold>
        <Fold>
          {replaced && (
            <div className="flex flex-wrap items-center justify-end gap-x-2 ps-3 pe-1 pb-1.5 text-xs text-muted-foreground">
              <p className="me-auto py-1">{t("composer.replaced")}</p>
              <div className="flex gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (!frozen) answerReplaced(replaced.onRestore);
                  }}
                  aria-disabled={frozen}
                >
                  {t("composer.restore")}
                </Button>
                <Button
                  variant="ghost-muted"
                  size="sm"
                  onClick={() => answerReplaced(replaced.onDismiss)}
                >
                  {t("composer.dismiss")}
                </Button>
              </div>
            </div>
          )}
        </Fold>
      </div>
      {/* Replaced text is announced each time newer text is replaced: a new node, though the words are the same. */}
      <p role="status" className="sr-only">
        {replaced && <span key={replaced.revision}>{t("composer.replaced")}</span>}
      </p>
      {/* A file that cannot go is announced; progress is there to see, not to hear. */}
      <p role="status" className="sr-only">
        {failures.map((failure) => failure.text).join(" ")}
      </p>
      {/* Over the conversation, not in the composer's flow, so nothing above it moves. */}
      {mention.open && (
        <div className="relative">
          <MentionList
            id={mention.listId}
            options={mention.options}
            candidates={mentionable?.candidates ?? []}
            label={
              mentionable?.everyone === false ? t("mention.labelConversation") : t("mention.label")
            }
            active={mention.active}
            optionId={mention.optionId}
            onPick={mention.pick}
          />
        </div>
      )}
      {prompt.open && (
        <div className="relative">
          <PromptList
            id={prompt.listId}
            options={prompt.options}
            active={prompt.active}
            optionId={prompt.optionId}
            onPick={prompt.pick}
          />
        </div>
      )}
      {prompt.chosen !== null && (
        <PromptForm
          chosen={prompt.chosen}
          onFill={prompt.fill}
          onUse={prompt.use}
          onCancel={prompt.cancel}
        />
      )}
      <div
        ref={boxRef}
        {...(paused === null ? {} : { "data-paused": "" })}
        className="flex min-w-0 flex-col rounded-composer border border-input bg-surface p-1 shadow-raised transition-[border-color,box-shadow,background-color,color] duration-(--duration-state) focus-within:border-(--tint) focus-within:shadow-[0_0_0_3px_color-mix(in_oklab,var(--tint)_22%,transparent)] data-paused:border-transparent data-paused:bg-muted data-paused:text-muted-foreground data-paused:shadow-none"
      >
        {/* What the composer says about the draft: inside it, over the text, never under it. */}
        <Fold key={draftKey}>
          {notes.length > 0 && (
            <ul aria-hidden className="flex flex-col px-2 pt-1 text-xs">
              {notes.map((note) => (
                <li
                  key={note.key}
                  title={note.text}
                  className={cn(
                    "truncate tabular-nums",
                    note.tone === "blocked" ? "text-blocked" : "text-muted-foreground",
                  )}
                >
                  {note.text}
                </li>
              ))}
            </ul>
          )}
        </Fold>
        {dictation.offered && <DictationNotice key={draftKey} dictation={dictation} />}
        {onUnquote !== undefined && (
          <DraftQuoteChips
            quotes={shownQuotes.above}
            unavailable={frozen}
            onRemove={(index) => {
              onUnquote(index);
              focusField();
            }}
            onComment={
              onCommentQuote === undefined
                ? undefined
                : (index, comment) => {
                    onCommentQuote(index, comment);
                    focusField();
                  }
            }
          />
        )}
        <div className="@container flex items-end gap-1">
          {onAttachFiles && (
            <>
              {onRecordScreen === undefined ? (
                <Button
                  variant="ghost-muted"
                  size="icon-pill"
                  onClick={() => {
                    if (!frozen) pickerRef.current?.click();
                  }}
                  aria-disabled={frozen}
                  aria-label={t("composer.attach")}
                >
                  <Icon icon={PlusIcon} />
                </Button>
              ) : (
                <Menu defaultOpen={addMenuOpen}>
                  <MenuTrigger
                    disabled={frozen}
                    render={
                      <Button
                        variant="ghost-muted"
                        size="icon-pill"
                        aria-label={t("composer.add")}
                      />
                    }
                  >
                    <Icon icon={PlusIcon} />
                  </MenuTrigger>
                  <MenuPopup>
                    <MenuItem
                      icon={<Icon icon={PaperclipIcon} />}
                      onClick={() => pickerRef.current?.click()}
                    >
                      {t("composer.attach.files")}
                    </MenuItem>
                    <MenuItem icon={<Icon icon={MonitorDotIcon} />} onClick={onRecordScreen}>
                      {t("composer.recordScreen")}
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              )}
              <input
                ref={pickerRef}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                  attach(event.currentTarget.files);
                  // The same file can be picked again after it was removed.
                  event.currentTarget.value = "";
                }}
              />
            </>
          )}
          <ChipField
            ref={fieldRef}
            draftKey={draftKey}
            value={value}
            chips={chips}
            runs={mentionRuns(value, mentions, mentionable)}
            readOnly={frozen}
            // Taken before the space is typed, so one undo takes the reply back.
            onBeforeInput={(event) => {
              if (offered === null || !takesSuggestion(event.data) || !coarsePointer()) return;
              if (!event.cancelable) return;
              event.preventDefault();
              takeSuggestion(offered);
            }}
            onChange={follow}
            onSelect={(event) => {
              const field = event.currentTarget;
              remember(field);
              const at = fieldSelection(field);
              if (at !== null) mention.follow(fieldText(field), at);
            }}
            onFocus={(event) => {
              const field = event.currentTarget;
              remember(field);
              const at = fieldSelection(field);
              if (at !== null) mention.follow(fieldText(field), at);
              prompt.follow();
            }}
            onBlur={() => {
              mention.leave();
              prompt.leave();
            }}
            onCut={(event) => remember(event.currentTarget)}
            onDragStart={(event) => {
              dragged.current = draggedText(
                value,
                fieldSelection(event.currentTarget) ?? [0, 0],
                mentions,
              );
            }}
            onDragEnd={() => {
              dragged.current = null;
            }}
            onDrop={(event) => {
              const field = event.currentTarget;
              remember(field);
              if (!onAttachFiles || event.dataTransfer.files.length === 0) return;
              event.preventDefault();
              const at = dropOffset(field, event.clientX, event.clientY);
              attach(event.dataTransfer.files, at ?? undefined);
            }}
            onKeyDown={(event) => {
              remember(event.currentTarget);
              if (mention.onKeyDown(event) || prompt.onKeyDown(event)) return;
              const plainKey = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
              if (offered !== null && plainKey && !event.nativeEvent.isComposing) {
                if (event.key === "Tab") {
                  event.preventDefault();
                  takeSuggestion(offered);
                  return;
                }
                if (event.key === "Escape" && suggestion !== null && onSetAside !== undefined) {
                  // Taken here, so the shell does not close the details as well.
                  event.preventDefault();
                  onSetAside(suggestion.after);
                  return;
                }
              }
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send();
              }
            }}
            onPaste={(event) => {
              remember(event.currentTarget);
              if (!onAttachFiles || event.clipboardData.files.length === 0) return;
              event.preventDefault();
              attach(event.clipboardData.files);
            }}
            placeholder={paused ?? label}
            suggestion={
              offered === null
                ? undefined
                : {
                    text: offered,
                    key: <SuggestionKey field={fieldRef} onTake={() => takeSuggestion(offered)} />,
                  }
            }
            aria-label={label}
            aria-describedby={
              paused !== null ? pausedId : offered === null ? undefined : suggestionId
            }
            {...mention.fieldProps}
            {...prompt.fieldProps}
            data-composer=""
            data-dictating={dictation.phase === "idle" ? undefined : ""}
            className={cn(
              "max-h-(--layout-composer-max-height) min-h-9 flex-1 overflow-y-auto overscroll-contain px-1 py-1.75 text-base pointer-coarse:min-h-(--layout-touch-target) pointer-coarse:py-2.5 pointer-coarse:text-lg",
              // No caret where nothing can be typed.
              paused !== null && "caret-transparent",
            )}
          />
          {/* A dictation under way needs the room, and the microphone. */}
          {onOpenScreen !== undefined && dictation.phase === "idle" && (
            <Hint
              label={t("composer.useScreen", { name: recipient })}
              shortcut={screenShortcut}
              side="top"
            >
              <Button
                variant="ghost-muted"
                size="icon-pill"
                // The field keeps the focus, for when the operator comes back to it.
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (paused === null) onOpenScreen();
                }}
                aria-disabled={paused !== null}
                aria-label={t("composer.useScreen", { name: recipient })}
              >
                <Icon icon={PointerIcon} />
              </Button>
            </Hint>
          )}
          {dictation.offered && <DictationControl dictation={dictation} unavailable={!settled} />}
          <Button
            type="submit"
            variant="ghost"
            size="icon-pill"
            data-send={sendState}
            className={sendButton}
            aria-disabled={!ready}
            aria-label={t("composer.send")}
            aria-describedby={uploading ? waitingId : undefined}
          >
            {/* Keyed by its state, so the arrow pops in when the message can go and flies off with it. */}
            <Icon
              icon={ArrowUpIcon}
              className={
                sendState === "ready" ? "pop-in" : sendState === "sending" ? "send-off" : ""
              }
              key={sendState}
            />
          </Button>
        </div>
      </div>
      <span id={waitingId} hidden>
        {t("composer.stillUploading")}
      </span>
      <span id={suggestionId} hidden>
        {offered !== null && t("composer.suggestion", { text: offered })}
      </span>
      <span id={pausedId} hidden>
        {paused}
      </span>
      {/* The notes' words, announced as they come: a problem at once, the rest politely. */}
      <p role="status" className="sr-only">
        {notes.flatMap((note) => (note.tone === "muted" ? [note.text] : [])).join(" ")}
      </p>
      <p role="alert" className="sr-only">
        {alert}
      </p>
    </form>
  );
}

/**
 * A file in the draft, where it stands in the text: its image or its kind,
 * its name, how its upload goes or that it cannot go, and a way out. Once
 * uploaded, a click opens it. A screen recording whose voice is being
 * written down first shows the voice instead of its kind, and how far that
 * has come.
 */
function DraftFileChip({
  file,
  arriving,
  onRemove,
  onOpen,
  unavailable,
}: {
  file: DraftFile;
  /** Attached since the draft was shown: it settles in. */
  arriving: boolean;
  onRemove: (() => void) | undefined;
  onOpen: ((attachment: Attachment) => void) | undefined;
  /** The draft takes no change: the file cannot be removed meanwhile. */
  unavailable: boolean;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const name = draftFileName(file);
  const detail = draftFileDetail(file, i18n, { progress: true });
  const ready = file._tag === "ready" ? file.attachment : null;
  const image = useAttachmentImage(ready);
  const mediaType = file._tag === "ready" ? file.attachment.mediaType : file.mediaType;
  const transcribing = file._tag === "uploading" ? file.transcribing : undefined;
  return (
    <span
      title={detail}
      className={cn(
        "relative mx-0.5 inline-flex h-6 max-w-[min(--spacing(56),calc(100%-(--spacing(1))))] items-center gap-1 overflow-hidden rounded-md border align-middle text-xs leading-none select-none",
        arriving && "arrive",
        file._tag === "failed"
          ? "border-blocked/40 bg-blocked-surface text-blocked"
          : "border-border bg-muted text-foreground",
      )}
    >
      <button
        type="button"
        tabIndex={-1}
        disabled={ready === null || onOpen === undefined}
        // The field keeps the focus and its caret.
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          if (ready !== null) onOpen?.(ready);
        }}
        aria-label={t("file.open", { name })}
        className="flex h-full min-w-0 items-center gap-1 ps-0.5 pe-1 enabled:cursor-pointer"
      >
        {image?._tag === "shown" ? (
          <img src={image.url} alt="" className="size-5 shrink-0 rounded-sm object-cover" />
        ) : (
          <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
            {transcribing === undefined ? (
              <FileKindIcon mediaType={mediaType} />
            ) : (
              <Icon icon={AudioLinesIcon} />
            )}
          </span>
        )}
        <span className="truncate font-medium">{name}</span>
        <span className="sr-only">{detail}</span>
      </button>
      {onRemove && (
        <button
          type="button"
          tabIndex={-1}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            if (!unavailable) onRemove();
          }}
          aria-disabled={unavailable}
          aria-label={t("composer.file.remove", { name })}
          className="flex h-full shrink-0 items-center pe-1 text-muted-foreground hover:text-foreground aria-disabled:opacity-50"
        >
          <Icon icon={XIcon} size="sm" />
        </button>
      )}
      {file._tag === "uploading" && (
        <span
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-(--tint) transition-transform duration-(--duration-fast)"
          style={{
            transform: `scaleX(${transcribing ?? (file.size === 0 ? 0 : file.sent / file.size)})`,
          }}
        />
      )}
    </span>
  );
}

/**
 * What the composer needs to offer mentions: whether the list is open, what
 * it offers and which option is active, and the field's handlers that follow
 * the caret and the keys. Without `members` it never opens.
 */
function useMentionPicker({
  draftKey,
  value,
  mentions,
  onValueChange,
  field,
  choices,
}: {
  draftKey: string;
  value: string;
  mentions: ReadonlyArray<DraftMention>;
  onValueChange: (value: string, mentions: ReadonlyArray<DraftMention>) => void;
  field: RefObject<HTMLDivElement | null>;
  choices: MentionChoices | undefined;
}) {
  const listId = useId();
  // Where the caret is while the field has focus; null while it has none.
  const [caret, setCaret] = useState<number | null>(null);
  // The `@` the operator closed the list on, which reopens only at another one.
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  // Where the caret goes once a pick has reached the field.
  const placeCaret = useRef<number | null>(null);
  // Another draft's caret says nothing about this one: it is followed again from the next edit.
  const [caretFor, setCaretFor] = useState(draftKey);
  if (caretFor !== draftKey) {
    setCaretFor(draftKey);
    setCaret(null);
    setDismissed(null);
  }

  const query =
    choices === undefined || caret === null ? null : mentionQuery(value, caret, mentions);
  const options =
    query === null || choices === undefined
      ? []
      : mentionOptions(query.query, choices.candidates, choices.everyone);
  const open = query !== null && query.start !== dismissed && options.length > 0;
  // A new query starts at the first option.
  const queryKey = query === null ? null : `${query.start}:${query.query}`;
  const [activeFor, setActiveFor] = useState(queryKey);
  if (activeFor !== queryKey) {
    setActiveFor(queryKey);
    setActive(0);
  }
  const current = Math.min(active, Math.max(options.length - 1, 0));
  const optionId = (index: number) => `${listId}-${index}`;

  useLayoutEffect(() => {
    const at = placeCaret.current;
    const element = field.current;
    if (at === null || element === null || fieldText(element) !== value) return;
    placeCaret.current = null;
    selectInField(element, at);
    setCaret(at);
  }, [field, value]);

  const pick = (option: MentionOption) => {
    if (query === null || caret === null) return;
    const next = insertMention(value, caret, mentions, query, option);
    const element = field.current;
    // A pick that leaves the text as it was changes nothing in the field: the caret moves now.
    if (next.text === value && element !== null) {
      selectInField(element, next.caret);
      setCaret(next.caret);
    } else {
      placeCaret.current = next.caret;
    }
    onValueChange(next.text, next.mentions);
  };

  return {
    open,
    options,
    active: current,
    listId,
    optionId,
    pick,
    /** Follows the caret of the field after an edit, a move or a focus. */
    follow: (text: string, [start, end]: readonly [number, number]) => {
      setCaret(start === end ? start : null);
      if (dismissed !== null && mentionQuery(text, start, mentions)?.start !== dismissed) {
        setDismissed(null);
      }
    },
    leave: () => setCaret(null),
    /** Handles the key when the list is open; true when it took it. */
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (!open || query === null || event.nativeEvent.isComposing) return false;
      const option = options[current];
      // Arrows with a modifier belong to the shell, which moves through the roster with them.
      const modified = event.altKey || event.ctrlKey || event.metaKey;
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !modified) {
        setActive(movedOption(current, event.key === "ArrowDown" ? 1 : -1, options.length));
      } else if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && option) {
        pick(option);
      } else if (event.key === "Escape") {
        setDismissed(query.start);
      } else {
        return false;
      }
      event.preventDefault();
      return true;
    },
    fieldProps:
      choices === undefined
        ? {}
        : ({
            role: "combobox",
            "aria-multiline": true,
            "aria-autocomplete": "list",
            "aria-expanded": open,
            "aria-controls": open ? listId : undefined,
            "aria-activedescendant": open ? optionId(current) : undefined,
          } as const),
  };
}

/**
 * Each pick that counts as the draft stands, drawn as its chip in the field,
 * so what the field shows is what goes: in a room, each member it addresses;
 * in a bot's conversation, each bot and room it mentions (`namedMentions`).
 * `@everyone`, and what is no longer offered, stay text.
 */
function mentionRuns(
  value: string,
  mentions: ReadonlyArray<DraftMention>,
  choices: MentionChoices | undefined,
): ReadonlyArray<FieldRun> {
  if (choices === undefined) return [];
  const { candidates } = choices;
  const counted = choices.everyone
    ? standingMentions(value, mentions)
    : namedMentions(value, mentions, candidates);
  return counted.flatMap((mention): ReadonlyArray<FieldRun> => {
    if (mention._tag === "everyone") return [];
    const at = mention.position;
    const text = `@${mention.label}`;
    if (mention._tag === "bot") {
      const bot = candidates.find(
        (candidate) => candidate._tag === "bot" && candidate.id === mention.botId,
      );
      if (bot?._tag !== "bot") return [];
      return [
        {
          at,
          text,
          content: <MentionChip avatar={bot.avatar} seed={bot.id} name={mention.label} />,
        },
      ];
    }
    const room = candidates.find(
      (candidate) => candidate._tag === "room" && candidate.id === mention.roomId,
    );
    if (room?._tag !== "room") return [];
    return [{ at, text, content: <RoomMentionChip members={room.members} name={mention.label} /> }];
  });
}

/** What the operator can mention, above the composer: bots, rooms or `@everyone`. */
export function MentionList({
  id,
  options,
  candidates,
  label,
  active,
  optionId,
  onPick,
}: {
  id: string;
  options: ReadonlyArray<MentionOption>;
  candidates: ReadonlyArray<MentionCandidate>;
  /** What the list is for, as a screen reader names it. */
  label: string;
  active: number;
  optionId: (index: number) => string;
  onPick: (option: MentionOption) => void;
}) {
  const { t } = useI18n();
  const listRef = useRef<HTMLUListElement>(null);
  const activeId = optionId(active);
  // The active option stays in view as the keys move through a list longer than it shows.
  useEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    for (const option of list.children) {
      if (option.id === activeId) option.scrollIntoView({ block: "nearest" });
    }
  }, [activeId]);
  return (
    <ul
      ref={listRef}
      id={id}
      role="listbox"
      aria-label={label}
      className="absolute start-0 bottom-0 z-10 flex max-h-60 w-full max-w-72 flex-col overflow-y-auto overscroll-contain rounded-lg border border-border bg-surface p-1 shadow-overlay"
    >
      {options.map((option, index) => {
        const candidate =
          option._tag === "everyone"
            ? undefined
            : candidates.find((one) => one._tag === option._tag && one.id === option.id);
        const avatar = candidate?._tag === "bot" ? candidate.avatar : undefined;
        return (
          <li
            key={option._tag === "everyone" ? EVERYONE : `${option._tag}:${option.id}`}
            id={optionId(index)}
            role="option"
            aria-selected={index === active}
            // The field keeps the focus, so the keyboard stays up on a touch screen.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onPick(option)}
            // A bot's option, active, takes a tint of its color, as its mention does.
            className={cn(
              "flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm pointer-coarse:min-h-(--layout-touch-target)",
              avatar === undefined
                ? "aria-selected:bg-muted"
                : [tintOf(avatar), "aria-selected:bg-(--tint-bubble)"],
            )}
          >
            {option._tag === "everyone" ? (
              <>
                <Icon icon={UsersIcon} size="lg" className="text-muted-foreground" />
                <span>@{EVERYONE}</span>
                <span className="min-w-0 truncate text-xs text-muted-foreground">
                  {t("mention.everyone")}
                </span>
              </>
            ) : (
              <>
                {candidate?._tag === "bot" && (
                  <BotAvatar
                    avatar={candidate.avatar}
                    seed={candidate.id}
                    state="idle"
                    size={20}
                    still
                  />
                )}
                {candidate?._tag === "room" && <RoomAvatar members={candidate.members} size={20} />}
                {candidate?._tag === "bot" && candidate.title !== "" ? (
                  <span className="flex min-w-0 flex-col py-1 leading-tight">
                    <span className="truncate">{option.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {candidate.title}
                    </span>
                  </span>
                ) : (
                  <span className="min-w-0 truncate">{option.name}</span>
                )}
                {option._tag === "room" && (
                  <span className="ms-auto shrink-0 text-xs text-muted-foreground">
                    {t("mention.room")}
                  </span>
                )}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
