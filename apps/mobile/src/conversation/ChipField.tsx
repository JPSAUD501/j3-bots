// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DraftFile } from "@j3-bots/client-runtime";
import {
  draftFileName,
  type IndexedQuote,
  isMark,
  pageKey,
  quoteKey,
  takesSuggestion,
} from "@j3-bots/client-runtime/presentation";
import type { AskedPage, AttachmentId, Avatar, BotId } from "@j3-bots/contracts";
import {
  botBubble,
  fontFamilies,
  layout,
  motion,
  resolveAvatar,
  typeScale,
} from "@j3-bots/design-tokens";
import { hexColor } from "@j3-bots/design-tokens/raster";
import { requireNativeView } from "expo";
import { type ComponentRef, type Ref, useImperativeHandle, useRef, useState } from "react";
import {
  type NativeSyntheticEvent,
  PixelRatio,
  Platform,
  processColor,
  type ViewProps,
} from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useUniwind } from "uniwind";
import { useI18n } from "../i18n.ts";
import { TextInput } from "../text.tsx";
import { useColor } from "../theme.ts";
import { chipsIn, type FieldChip } from "./fieldChips.ts";
import { MENTION_FACE } from "./MentionChip.tsx";
import { mentionFace, roomMentionMark } from "./mentionFace.ts";

/** What the composer does with its field besides typing in it. */
export interface FieldHandle {
  readonly focus: () => void;
  readonly blur: () => void;
  readonly select: (start: number, end: number) => void;
}

/** An edit of the field: its text, each chip as its mark, the chips' order, and the selection after it. */
export interface FieldEdit {
  readonly text: string;
  readonly order: ReadonlyArray<string>;
  readonly selection: readonly [number, number];
}

/**
 * A picked mention the field draws as a chip over its text: where it starts,
 * its text, and what it names, a bot by its face or a room by its mark.
 */
export interface FieldMention {
  readonly at: number;
  readonly text: string;
  readonly of:
    | { readonly _tag: "bot"; readonly botId: BotId; readonly avatar: Avatar }
    | {
        readonly _tag: "room";
        readonly members: ReadonlyArray<{ readonly avatar: Avatar }>;
      };
}

/** What a chip of the field reads, for a passage or a page (`chipWords`). */
export interface ChipWords {
  readonly quote: (quote: IndexedQuote) => string;
  readonly page: (page: AskedPage) => string;
}

interface FieldProps {
  readonly ref: Ref<FieldHandle>;
  /** The draft's text, with a mark where each file, placed passage and page stands. */
  readonly value: string;
  /** The draft's files, in the order of their marks. */
  readonly files: ReadonlyArray<DraftFile>;
  /** The passages the text places, in the order of their marks (`draftQuotesShown`). */
  readonly quotes: ReadonlyArray<IndexedQuote>;
  /** The pages of the browser the draft asks about, in the order of their marks. */
  readonly pages: ReadonlyArray<AskedPage>;
  /** What a passage's chip and a page's chip read. */
  readonly words: ChipWords;
  /** The local images of the draft's files that show as images, by file. */
  readonly images: ReadonlyMap<AttachmentId, string>;
  /** The picked mentions that count, drawn as chips where the field can. */
  readonly mentions: ReadonlyArray<FieldMention>;
  readonly placeholder: string;
  /**
   * A reply shown whole in place of the placeholder, or null. A space typed
   * in the empty field takes it, as an edit that leaves it as the text. The
   * field grows with it past the height at which typed text scrolls, and
   * eases there and back.
   */
  readonly suggestion: string | null;
  readonly editable: boolean;
  readonly label: string;
  readonly onEdit: (edit: FieldEdit) => void;
  readonly onSelection: (selection: readonly [number, number]) => void;
  readonly onFocusChange: (focused: boolean) => void;
  /** A tap on a chip. */
  readonly onPressChip: (chip: FieldChip) => void;
  /** A tap on a chip's way out. */
  readonly onRemoveChip: (chip: FieldChip) => void;
}

/**
 * The composer's field: on Android, editable text in which each file of the
 * draft, each passage it quotes and each page it asks about is a chip where
 * the operator placed it (decisions 0118 and 0123), deleted as one
 * character: a file's image or a page and its name, a passage's quote mark
 * and words, a page's site icon and what was asked about on it, each with a
 * way out; and each picked mention a chip over its text: a bot's face on a
 * tint of its color, or a room's mark on a neutral fill. Words dictation may
 * still change are drawn lighter. Elsewhere, where the app has no such
 * field, the text without its marks, what they place following it.
 */
export function ChipField(props: FieldProps) {
  return Platform.OS === "android" && NativeChipField !== null ? (
    <AndroidField {...props} />
  ) : (
    <PlainField {...props} />
  );
}

interface NativeChange {
  readonly text: string;
  readonly keys: ReadonlyArray<string>;
  readonly start: number;
  readonly end: number;
  readonly eventCount: number;
}

interface NativeFieldProps extends ViewProps {
  /** The native view, whose methods Expo puts on the component it returns. */
  readonly ref?: Ref<unknown>;
  readonly value: {
    readonly text: string;
    readonly keys: ReadonlyArray<string>;
    readonly mentions: ReadonlyArray<{
      readonly start: number;
      readonly end: number;
      readonly text: string;
      readonly face: string;
      readonly fill: number;
    }>;
    readonly eventCount: number;
  };
  readonly chips: ReadonlyArray<{
    readonly key: string;
    readonly kind: FieldChip["_tag"];
    readonly label: string;
    readonly image: string | null;
    /** A page's site icon, a PNG in base64. */
    readonly icon: string | null;
    readonly state: DraftFile["_tag"];
    readonly removable: boolean;
  }>;
  readonly look: {
    readonly textColor: number;
    readonly mutedColor: number;
    readonly chipBackground: number;
    readonly chipBorder: number;
    readonly failedBackground: number;
    readonly failedText: number;
    readonly mentionText: number;
    readonly fontFamily: string;
    readonly fontSize: number;
    readonly paddingHorizontal: number;
    readonly paddingVertical: number;
  };
  readonly placeholder: string;
  readonly suggestion: {
    readonly text: string;
    /** The space bar, as the keyboard names it. */
    readonly key: string;
    /** What taking it is called for a screen reader. */
    readonly action: string;
  } | null;
  readonly editable: boolean;
  readonly label: string;
  readonly onChangeText: (event: NativeSyntheticEvent<NativeChange>) => void;
  readonly onSelectionChange: (
    event: NativeSyntheticEvent<{ readonly start: number; readonly end: number }>,
  ) => void;
  readonly onFocusChange: (event: NativeSyntheticEvent<{ readonly focused: boolean }>) => void;
  readonly onContentHeight: (
    event: NativeSyntheticEvent<{
      readonly height: number;
      /** What stands that tall is the suggestion, not text or the placeholder. */
      readonly suggesting: boolean;
    }>,
  ) => void;
  readonly onChipPress: (event: NativeSyntheticEvent<{ readonly key: string }>) => void;
  readonly onChipRemove: (event: NativeSyntheticEvent<{ readonly key: string }>) => void;
}

interface NativeFieldMethods {
  focus(): Promise<void>;
  blur(): Promise<void>;
  select(start: number, end: number): Promise<void>;
}

/** The app's own field (`modules/chip-field`), on Android only. */
const NativeChipField =
  Platform.OS === "android" ? requireNativeView<NativeFieldProps>("ChipField") : null;

/** An ARGB color as the native field takes it. */
const argb = (color: string): number => {
  const processed = processColor(color);
  if (typeof processed !== "number") throw new Error(`${color} is not a color.`);
  return processed;
};

// The field's text is a message's, and one line of it with its padding is a
// touch target tall: the composer's round buttons are laid out around that line.
const FONT_SIZE = typeScale.lg.touch.size;
const MIN_HEIGHT = layout.touchTarget;
const PADDING_X = 4;
const PADDING_Y = (MIN_HEIGHT - typeScale.lg.touch.lineHeight) / 2;

/** A site icon's PNG, in base64, as the native field decodes it. */
const iconBytes = (icon: string | undefined) =>
  icon === undefined ? null : icon.slice(icon.indexOf(",") + 1);

function AndroidField({
  ref,
  value,
  files,
  quotes,
  pages,
  words,
  images,
  mentions,
  placeholder,
  suggestion,
  editable,
  label,
  onEdit,
  onSelection,
  onFocusChange,
  onPressChip,
  onRemoveChip,
}: FieldProps) {
  const { t } = useI18n();
  const native = useRef<NativeFieldMethods>(null);
  const theme = useUniwind().theme === "dark" ? "dark" : "light";
  // The newest of the field's edits the draft has taken. The field shows
  // `value` only when it has made no edit since, as React Native's own field
  // does: the draft takes each edit as it is told, so a value that answers an
  // older count is one the operator has typed past.
  const [eventCount, setEventCount] = useState(0);
  // How tall what the field shows is, once it has said, and whether that is the suggestion.
  const [content, setContent] = useState<{
    readonly height: number;
    readonly suggesting: boolean;
  } | null>(null);
  // What the field takes of the composer: eased as a suggestion comes and goes, so what is above
  // does not jump, and otherwise the height of its content at once.
  const room = useSharedValue<number>(MIN_HEIGHT);
  const roomStyle = useAnimatedStyle(() => ({ height: room.get() }));
  const follow = (height: number, suggesting: boolean) => {
    const taken = Math.max(
      suggesting ? height : Math.min(height, layout.composerMaxHeight),
      MIN_HEIGHT,
    );
    const eased = content !== null && content.suggesting !== suggesting;
    room.set(eased ? withTiming(taken, { duration: motion.state }) : taken);
    setContent({ height: taken, suggesting });
  };
  useImperativeHandle(ref, () => ({
    focus: () => void native.current?.focus(),
    blur: () => void native.current?.blur(),
    select: (start, end) => void native.current?.select(start, end),
  }));
  const look = {
    textColor: argb(useColor("accent-foreground")),
    mutedColor: argb(useColor("accent-muted-foreground")),
    chipBackground: argb(useColor("accent-muted")),
    chipBorder: argb(useColor("accent-border")),
    failedBackground: argb(useColor("accent-blocked-surface")),
    failedText: argb(useColor("accent-blocked")),
    mentionText: argb(useColor("accent-bubble-bot-foreground")),
    fontFamily: fontFamilies.text,
    fontSize: FONT_SIZE,
    paddingHorizontal: PADDING_X,
    paddingVertical: PADDING_Y,
  };
  const placed = chipsIn(value, files, quotes, pages);
  const chipOf = (key: string) => placed.find((each) => each.key === key)?.chip;
  const Field = NativeChipField;
  if (Field === null) return null;
  return (
    <Animated.View style={[{ flex: 1, overflow: "hidden" }, roomStyle]}>
      <Field
        // The native view's methods, which Expo puts on the component it returns.
        ref={(view: unknown) => {
          native.current = isFieldMethods(view) ? view : null;
        }}
        value={{
          text: value,
          keys: placed.map((each) => each.key),
          mentions: mentions.map(({ at, text, of }) => ({
            start: at,
            end: at + text.length,
            text,
            ...(of._tag === "bot"
              ? {
                  face: mentionFace(of.avatar, of.botId, theme, MENTION_FACE, PixelRatio.get()),
                  fill: argb(hexColor(botBubble(resolveAvatar(of.avatar).color)[theme])),
                }
              : {
                  face: roomMentionMark(of.members, theme, MENTION_FACE, PixelRatio.get()),
                  // A room has no color of its own: its chip takes the neutral fill.
                  fill: look.chipBackground,
                }),
          })),
          eventCount,
        }}
        chips={[
          ...files.map((file) => ({
            key: file.key,
            kind: "file" as const,
            label: draftFileName(file),
            image: file._tag === "ready" ? (images.get(file.attachment.id) ?? null) : null,
            icon: null,
            state: file._tag,
            removable: true,
          })),
          ...quotes.map((quote) => ({
            key: quoteKey(quote.quote),
            kind: "quote" as const,
            label: words.quote(quote),
            image: null,
            icon: null,
            state: "ready" as const,
            removable: true,
          })),
          ...pages.map((page) => ({
            key: pageKey(page),
            kind: "page" as const,
            label: words.page(page),
            image: null,
            icon: iconBytes(page.icon),
            state: "ready" as const,
            removable: true,
          })),
        ]}
        look={look}
        placeholder={placeholder}
        suggestion={
          suggestion === null
            ? null
            : {
                text: suggestion,
                key: t("composer.suggestion.space"),
                action: t("composer.suggestion.useLabel"),
              }
        }
        editable={editable}
        label={label}
        onChangeText={({ nativeEvent }) => {
          setEventCount(nativeEvent.eventCount);
          onEdit({
            text: nativeEvent.text,
            order: nativeEvent.keys,
            selection: [nativeEvent.start, nativeEvent.end],
          });
        }}
        onSelectionChange={({ nativeEvent }) => onSelection([nativeEvent.start, nativeEvent.end])}
        onFocusChange={({ nativeEvent }) => onFocusChange(nativeEvent.focused)}
        onContentHeight={({ nativeEvent }) => follow(nativeEvent.height, nativeEvent.suggesting)}
        onChipPress={({ nativeEvent }) => {
          const chip = chipOf(nativeEvent.key);
          if (chip !== undefined) onPressChip(chip);
        }}
        onChipRemove={({ nativeEvent }) => {
          const chip = chipOf(nativeEvent.key);
          if (chip !== undefined) onRemoveChip(chip);
        }}
        style={{ height: content?.height ?? MIN_HEIGHT }}
      />
    </Animated.View>
  );
}

const isFieldMethods = (view: unknown): view is NativeFieldMethods =>
  typeof view === "object" &&
  view !== null &&
  "focus" in view &&
  typeof view.focus === "function" &&
  "select" in view &&
  typeof view.select === "function";

/**
 * React Native's own field, where the app has no chip field: the text without
 * its marks. The draft then places what they placed after the text, in the
 * marks' order.
 */
function PlainField({
  ref,
  value,
  files,
  quotes,
  pages,
  placeholder,
  suggestion,
  editable,
  label,
  onEdit,
  onSelection,
  onFocusChange,
}: FieldProps) {
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const placeholderColor = useColor("accent-muted-foreground");
  useImperativeHandle(ref, () => ({
    focus: () => field.current?.focus(),
    blur: () => field.current?.blur(),
    select: (start, end) => field.current?.setSelection(start, end),
  }));
  const chars = Array.from(value);
  const shown = chars.filter((char) => !isMark(char)).join("");
  const marks = chars.filter(isMark).join("");
  const order = chipsIn(value, files, quotes, pages).map((each) => each.key);
  return (
    <TextInput
      ref={field}
      multiline
      value={shown}
      editable={editable}
      onChangeText={(typed) => {
        const text = suggestion !== null && takesSuggestion(typed) ? suggestion : typed;
        onEdit({ text: text + marks, order, selection: [text.length, text.length] });
      }}
      onSelectionChange={({ nativeEvent: { selection } }) =>
        onSelection([selection.start, selection.end])
      }
      onFocus={() => onFocusChange(true)}
      onBlur={() => onFocusChange(false)}
      placeholder={suggestion ?? placeholder}
      placeholderTextColor={placeholderColor}
      accessibilityLabel={label}
      style={{ maxHeight: layout.composerMaxHeight }}
      className="min-h-11 flex-1 px-1 py-2.5 text-lg text-foreground"
    />
  );
}
