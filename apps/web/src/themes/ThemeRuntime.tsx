// SPDX-License-Identifier: AGPL-3.0-or-later
import { shownTheme, type ThemeChoice, themePalettes } from "@j3-bots/client-runtime/presentation";
import type { IntentResult } from "@j3-bots/client-runtime";
import type { Appearance, ThemeId, ThemeLibrary } from "@j3-bots/contracts";
import type { Palette } from "@j3-bots/design-tokens";
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  forgetThemeId,
  keepThemeId,
  showAppearance,
  showLook,
  usePreferences,
} from "../preferences/preferences";
import type { ThemesIntents, ThemesView } from "../shell/data";
import { applyBackground } from "./look";
import { lookOf } from "./lookOf";

/**
 * Each picture a theme names, as a URL this page can draw, by theme and
 * revision. A picture is fetched once: a later revision is another key.
 */
const pictures = new Map<string, Promise<string | null>>();

const pictureOf = (choice: ThemeChoice, load: ThemesIntents["background"]) => {
  const background = choice.background;
  if (background === null) return Promise.resolve(null);
  const key = `${choice.id}@${background.revision}`;
  let picture = pictures.get(key);
  if (picture === undefined) {
    picture = load(choice.id, background).then((result) =>
      result._tag === "done"
        ? URL.createObjectURL(new Blob([result.value.bytes], { type: result.value.mediaType }))
        : null,
    );
    pictures.set(key, picture);
    // A picture that could not be had is asked for again next time.
    void picture.then((url) => {
      if (url === null) pictures.delete(key);
    });
  }
  return picture;
};

/** The picture of `choice` as a URL to draw, once it has arrived; null without one. */
export function useThemePicture(
  choice: ThemeChoice | null,
  load: ThemesIntents["background"],
): string | null {
  const [drawn, setDrawn] = useState<{ readonly key: string; readonly url: string | null }>({
    key: "",
    url: null,
  });
  const background = choice?.background ?? null;
  const key = choice === null || background === null ? "" : `${choice.id}@${background.revision}`;
  useEffect(() => {
    if (choice === null || key === "") return;
    let current = true;
    void pictureOf(choice, load).then((url) => {
      if (current) setDrawn({ key, url });
    });
    return () => {
      current = false;
    };
  }, [choice, key, load]);
  return drawn.key === key ? drawn.url : null;
}

/** The server's themes and the one the person's devices show, for what offers or picks one. */
export interface ShownThemes {
  readonly themes: ThemesView;
  readonly intents: ThemesIntents;
  /** The person's theme; null while the library it may be in is on its way. */
  readonly shown: ThemeChoice | null;
}

const ShownThemesContext = createContext<ShownThemes | null>(null);

/** Gives the themes to what is under it without showing any on the page, as the gallery does. */
export function ShownThemesProvider({
  value,
  children,
}: {
  readonly value: ShownThemes;
  readonly children: ReactNode;
}) {
  return <ShownThemesContext value={value}>{children}</ShownThemesContext>;
}

/** The themes, under `ThemeRuntime`; null outside one, where nothing offers a theme. */
export const useShownThemes = (): ShownThemes | null => use(ShownThemesContext);

/**
 * The colors of the theme this device shows, in `appearance`, for what draws
 * its own document, as a bot's visual or a connector's app does. Undefined,
 * the stock colors, outside a `ThemeRuntime` or while the theme is on its way.
 */
export function useShownPalette(appearance: "light" | "dark"): Palette | undefined {
  const shown = use(ShownThemesContext)?.shown ?? null;
  return shown === null ? undefined : themePalettes(shown.definition)[appearance];
}

const DONE: IntentResult = { _tag: "done", value: undefined };

/** Whether `library` holds the person's theme, which every device shows over its own pick. */
const holdsTheme = (library: ThemeLibrary | null): boolean =>
  library !== null && library.theme !== undefined && library.theme !== null;

/**
 * Picks `themeId` for the person (decision 0149): this page shows it at once,
 * and every other device once the server has it, which the client runtime
 * sees to, through a restart too. A server that keeps no look leaves it this
 * browser's own, kept here while the server holds no theme of the person's.
 * Answers whether the server took it.
 */
export function usePickTheme(): (themeId: ThemeId) => Promise<IntentResult> {
  const themes = use(ShownThemesContext);
  const held = holdsTheme(themes?.themes.library ?? null);
  const pick = themes?.intents.pickTheme;
  return useCallback(
    (themeId: ThemeId) => {
      if (!held) keepThemeId(themeId);
      return pick === undefined ? Promise.resolve(DONE) : pick(themeId);
    },
    [held, pick],
  );
}

/**
 * Picks `appearance` for the person (decision 0149): this page shows it at
 * once, and every other device once the server has it. A server that keeps
 * no look leaves it this browser's own.
 */
export function usePickAppearance(): (appearance: Appearance) => void {
  const themes = use(ShownThemesContext);
  const pick = themes?.intents.pickAppearance;
  return useCallback(
    (appearance: Appearance) => {
      showAppearance(appearance);
      if (pick !== undefined) void pick(appearance);
    },
    [pick],
  );
}

/**
 * Shows on this page the person's look, which every device of theirs shows
 * (decisions 0104 and 0149): their theme, with its picture behind the
 * conversation, and light, dark or the system's, and gives the theme to
 * everything under it. Until the person picks each, which the server then
 * keeps, this browser shows its own: the theme it picked, else the server's
 * default, and the appearance it kept. Both are kept, so the next page starts
 * in them. While the library is on its way, the page keeps the look it
 * started with. Once the server holds the person's theme, this browser's own
 * pick is forgotten: nothing reads it again.
 */
export function ThemeRuntime({
  themes,
  intents,
  children,
}: {
  readonly themes: ThemesView;
  readonly intents: ThemesIntents;
  readonly children: ReactNode;
}) {
  const own = usePreferences().themeId;
  const held = holdsTheme(themes.library);
  useEffect(() => {
    if (held) forgetThemeId();
  }, [held]);
  const themeId = themes.look?.theme ?? own;
  const appearance = themes.look?.appearance ?? null;
  const shown = useMemo(
    () => shownTheme(themeId, themes.library, themes.known),
    [themeId, themes.library, themes.known],
  );
  useEffect(() => {
    if (shown !== null) showLook(lookOf(shown, true));
  }, [shown]);
  useEffect(() => {
    if (appearance !== null) showAppearance(appearance);
  }, [appearance]);
  const picture = useThemePicture(shown, intents.background);
  useEffect(() => {
    applyBackground(picture);
  }, [picture]);
  const value = useMemo(() => ({ themes, intents, shown }), [themes, intents, shown]);
  return <ShownThemesContext value={value}>{children}</ShownThemesContext>;
}
