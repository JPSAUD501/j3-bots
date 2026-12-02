// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IntentResult, Look, ThemesClient } from "@j3-bots/client-runtime";
import { shownTheme, type ThemeChoice } from "@j3-bots/client-runtime/presentation";
import { useJ3Client, useReadable } from "@j3-bots/client-runtime/react";
import type { Appearance, ThemeId, ThemeLibrary } from "@j3-bots/contracts";
import { createContext, type ReactNode, use, useCallback, useEffect, useMemo } from "react";
import { forgetThemeId, keepThemeId, showAppearance, usePreferences } from "../preferences.ts";
import { showTheme } from "./look.ts";

/** The server's themes and the person's look, for what offers or picks one. */
export interface ShownThemes {
  /** Whether the server keeps themes: without, only the built-ins can be shown. */
  readonly supported: boolean;
  /** The saved themes and the default; null while on its way, or where the server keeps none. */
  readonly library: ThemeLibrary | null;
  /** Whether the library is known, so a theme missing from it is gone. */
  readonly known: boolean;
  /**
   * The person's look, which every device shows (decision 0149), with this
   * phone's picks on their way; null until the library loads, and from a
   * server without themes.
   */
  readonly look: Look | null;
  /** The person's theme; null while the library it may be in is on its way. */
  readonly shown: ThemeChoice | null;
  readonly client: ThemesClient;
}

const ShownThemesContext = createContext<ShownThemes | null>(null);

/** The themes, under `ThemeRuntime`; null outside one, where nothing offers a theme. */
export const useShownThemes = (): ShownThemes | null => use(ShownThemesContext);

const DONE: IntentResult = { _tag: "done", value: undefined };

/** Whether `library` holds the person's theme, which every device shows over its own pick. */
const holdsTheme = (library: ThemeLibrary | null): boolean =>
  library !== null && library.theme !== undefined && library.theme !== null;

/**
 * Picks `themeId` for the person (decision 0149): this phone shows it at
 * once, and every other device once the server has it, which the client
 * runtime sees to, through a restart too. A server that keeps no look leaves
 * it this phone's own, kept here while the server holds no theme of the
 * person's. Answers whether the server took it.
 */
export function usePickTheme(): (themeId: ThemeId) => Promise<IntentResult> {
  const themes = use(ShownThemesContext);
  const held = holdsTheme(themes?.library ?? null);
  const pick = themes?.client.pickTheme;
  return useCallback(
    (themeId: ThemeId) => {
      if (!held) keepThemeId(themeId);
      return pick === undefined ? Promise.resolve(DONE) : pick(themeId);
    },
    [held, pick],
  );
}

/**
 * Picks `appearance` for the person (decision 0149): this phone shows it at
 * once, and every other device once the server has it. A server that keeps
 * no look leaves it this phone's own.
 */
export function usePickAppearance(): (appearance: Appearance) => void {
  const themes = use(ShownThemesContext);
  const pick = themes?.client.pickAppearance;
  return useCallback(
    (appearance: Appearance) => {
      showAppearance(appearance);
      if (pick !== undefined) void pick(appearance);
    },
    [pick],
  );
}

/**
 * Shows on this phone the person's look, which every device of theirs shows
 * (decisions 0104 and 0149): their theme, and light, dark or the system's,
 * and gives the themes to everything under it. Until the person picks each,
 * which the server then keeps, the phone shows its own: the theme it picked,
 * else the server's default, and the appearance it kept. Both are kept for
 * the next launch. While the library is on its way, the app keeps the look it
 * started with. Once the server holds the person's theme, this phone's own
 * pick is forgotten: nothing reads it again.
 */
export function ThemeRuntime({ children }: { readonly children: ReactNode }) {
  const client = useJ3Client();
  const themes = client.themes;
  const supported = useReadable(themes.supported);
  const state = useReadable(themes.state);
  const serverLook = useReadable(themes.look);
  const listed = useReadable(client.roster)._tag === "ready";
  const library = supported && state._tag === "ready" ? state.value : null;
  const known = listed && (!supported || state._tag === "ready");
  const look = supported ? serverLook : null;
  const own = usePreferences().themeId;
  const held = holdsTheme(library);
  useEffect(() => {
    if (held) forgetThemeId();
  }, [held]);
  const themeId = look?.theme ?? own;
  const appearance = look?.appearance ?? null;
  const shown = useMemo(() => shownTheme(themeId, library, known), [themeId, library, known]);
  useEffect(() => {
    if (shown !== null) showTheme(shown);
  }, [shown]);
  useEffect(() => {
    if (appearance !== null) showAppearance(appearance);
  }, [appearance]);
  const value = useMemo(
    () => ({ supported, library, known, look, shown, client: themes }),
    [supported, library, known, look, shown, themes],
  );
  return <ShownThemesContext value={value}>{children}</ShownThemesContext>;
}
