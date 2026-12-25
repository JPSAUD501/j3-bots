// SPDX-License-Identifier: AGPL-3.0-or-later
import { MAX_SCREEN_REQUEST_LENGTH } from "@j3-bots/contracts";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { noDrag } from "../skin/skin";

/**
 * Where the person writes. It says whether they do, while which the bot
 * presses no keys, and that they no longer do when it goes: they do when it
 * has the keys and `holds` for them.
 */
export function BarField({
  id,
  text,
  holds,
  takes,
  onTaken,
  placeholder,
  onText,
  onTyping,
  onPress,
  onLost,
  onSend,
  onLeave,
}: {
  /** The form's, which the bar's Send submits. */
  readonly id: string;
  readonly text: string;
  readonly holds: boolean;
  /** It is to take the keys, which `onTaken` says it did. */
  readonly takes: boolean;
  readonly onTaken: () => void;
  readonly placeholder: string;
  readonly onText: (text: string) => void;
  readonly onTyping: (on: boolean) => void;
  readonly onPress: () => void;
  /** The keys went to another window, or elsewhere on the bar. */
  readonly onLost: () => void;
  readonly onSend: () => void;
  readonly onLeave: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [keys, setKeys] = useState(false);
  const typing = useRef(false);
  const tell = useEffectEvent((on: boolean) => {
    if (typing.current === on) return;
    typing.current = on;
    onTyping(on);
  });
  const taken = useEffectEvent(onTaken);
  useLayoutEffect(() => {
    if (!takes) return;
    const field = input.current;
    field?.focus({ preventScroll: true });
    // What is there already is gone on with.
    field?.setSelectionRange(field.value.length, field.value.length);
    taken();
  }, [takes]);
  const empty = text.trim() === "";
  const writes = keys && holds;
  useEffect(() => tell(writes), [writes]);
  // Taken off the page with the keys still in it, a field tells no blur.
  useEffect(() => () => tell(false), []);
  return (
    <form
      id={id}
      className="swap-in flex"
      onSubmit={(event) => {
        event.preventDefault();
        if (empty) return;
        // The keys go back to the window they were in before.
        input.current?.blur();
        tell(false);
        onSend();
      }}
    >
      <input
        ref={input}
        value={text}
        maxLength={MAX_SCREEN_REQUEST_LENGTH}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        className={`h-10 w-56 bg-transparent caret-current outline-none placeholder:font-normal placeholder:text-current ${noDrag}`}
        onChange={(event) => onText(event.target.value)}
        onFocus={() => setKeys(true)}
        onPointerDown={onPress}
        onBlur={() => {
          setKeys(false);
          onLost();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onLeave();
        }}
      />
    </form>
  );
}
