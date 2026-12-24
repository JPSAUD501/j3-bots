// SPDX-License-Identifier: AGPL-3.0-or-later
import { type BotColor, speech } from "@j3-bots/design-tokens";
import { XIcon } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { useI18n } from "../app/context";
import { Icon } from "../components/ui/icon";
import { Beak, NOTE_ROOM, noteLook } from "./Speech";

/** Where the bar's eye is along what hangs under it, which `BarBody` says as both move. */
const EYE = "var(--bar-eye)";

/**
 * What the bot said about nothing on the screen, as it says it: a note
 * under the bar, whose beak is at the bot's eye. It opens with the first
 * word and grows only downward, and stays until the person dismisses it or
 * the bot says something else.
 */
export function Balloon({
  name,
  color,
  text,
  writing,
  onDismiss,
}: {
  readonly name: string;
  readonly color: BotColor;
  readonly text: string;
  readonly writing: boolean;
  readonly onDismiss: () => void;
}) {
  const { t } = useI18n();
  const words = useRef<HTMLDivElement>(null);
  // Something else said starts from its beginning, however far the last was scrolled.
  const before = useRef(text);
  useLayoutEffect(() => {
    if (!text.startsWith(before.current)) words.current?.scrollTo({ top: 0 });
    before.current = text;
  }, [text]);
  return (
    <div
      className="arrive-pop relative"
      style={{
        marginTop: speech.reach,
        transformOrigin: `${EYE} ${-speech.reach}px`,
      }}
    >
      <div
        ref={words}
        // A long answer is scrolled with the keys too.
        tabIndex={0}
        role="group"
        aria-label={t("screenBar.said", { name })}
        className="max-h-80 cursor-text overflow-y-auto overscroll-contain break-words whitespace-pre-wrap select-text focus-visible:outline-2"
        style={{
          ...noteLook(color, window.screen.height),
          padding: `${NOTE_ROOM.top}px 40px ${NOTE_ROOM.bottom}px ${NOTE_ROOM.side}px`,
          outlineColor: speech.answer,
        }}
      >
        {text}
      </div>
      {/* Read out once, whole: never word by word as it comes. */}
      <span role="status" className="sr-only">
        {writing ? "" : text}
      </span>
      <span className="absolute top-0" style={{ left: EYE }}>
        <Beak color={color} side="below" at={{ x: 0, y: 0 }} />
      </span>
      <button
        type="button"
        aria-label={t("screenBar.dismiss")}
        title={t("screenBar.dismiss")}
        className="pressable absolute end-2 top-2 flex size-7 items-center justify-center rounded-pill opacity-70 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2"
        style={{ color: speech.ink, outlineColor: speech.answer }}
        onClick={onDismiss}
      >
        <Icon icon={XIcon} size="sm" />
      </button>
    </div>
  );
}
