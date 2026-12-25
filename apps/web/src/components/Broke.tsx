// SPDX-License-Identifier: AGPL-3.0-or-later
import { resolveLocale } from "@j3-bots/i18n";
import { BROKE } from "@j3-bots/i18n/broke";
import { usePreferences } from "../preferences/preferences";
import { buttonLook, secondaryLook } from "./ui/buttonLook";

// Every window loads this with its entry, for when the rest of it breaks. So
// it draws with the page's stylesheet alone: a component of `ui/` would bring
// its code into the first load of all of them, and could be what broke.

/** What says that something broke, in the language the page shows. */
export const useBrokeWords = () => {
  const { language } = usePreferences();
  return BROKE[language === "system" ? resolveLocale(navigator.languages) : language];
};

/** The `StateMark` of `ui/empty` with Lucide's RefreshCw, as `Icon` draws it at `xl`. */
const mark = (
  <span className="appear flex size-14 items-center justify-center rounded-pill bg-muted text-muted-foreground">
    <svg
      aria-hidden
      className="size-6"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5" />
    </svg>
  </span>
);

/**
 * In place of what broke: a sentence, and the way to try again. It needs
 * nothing of the tree around it, not even the language's sentences, which may
 * be what did not load. It lies on the surface it is on.
 */
export function Broke({
  again,
  tried = false,
  id,
  room = "pane",
}: {
  readonly again: () => void;
  /** The person just tried, to no avail: the keyboard stays on the button. */
  readonly tried?: boolean;
  /** The sentence's own, where it names the dialog it is in. */
  readonly id?: string | undefined;
  /** The room what broke leaves: a pane's, or a line's. */
  readonly room?: "pane" | "line";
}) {
  "use no memo"; // It hardly draws twice, and what the compiler adds would weigh on every first load.
  const words = useBrokeWords();
  const line = room === "line";
  return (
    <div
      role="alert"
      className={`flex h-full min-h-0 flex-1 items-center justify-center text-center ${
        line ? "gap-3 px-3" : "flex-col gap-4 overflow-y-auto px-5 py-10"
      }`}
    >
      {!line && mark}
      <p
        id={id}
        className={line ? "truncate text-sm" : "display-type max-w-xs text-xl text-balance"}
      >
        {words.sentence}
      </p>
      <button
        type="button"
        className={`pressable ${buttonLook} ${secondaryLook} ${line ? "h-8 px-3 text-xs" : "h-9 px-4 text-sm"}`}
        autoFocus={tried}
        onClick={again}
      >
        {words.again}
      </button>
    </div>
  );
}

/** A whole window that says it broke. */
export function WindowBroke({ again }: { readonly again: () => void }) {
  return (
    <div className="flex h-full flex-col bg-background pt-[max(var(--inset-top),var(--controls-height))] pb-[env(safe-area-inset-bottom)]">
      <Broke again={again} />
    </div>
  );
}
