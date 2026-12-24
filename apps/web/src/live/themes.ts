// SPDX-License-Identifier: AGPL-3.0-or-later
import type { J3Client } from "@j3-bots/client-runtime";
import { useReadable } from "@j3-bots/client-runtime/react";
import { useMemo } from "react";
import type { ThemesIntents, ThemesView } from "../shell/data";

/** The server's themes as the shell reads them, from the client runtime. */
export function useThemesView(j3: J3Client): ThemesView {
  const supported = useReadable(j3.themes.supported);
  const library = useReadable(j3.themes.state);
  const listed = useReadable(j3.roster)._tag === "ready";
  const look = useReadable(j3.themes.look);
  const value = supported && library._tag === "ready" ? library.value : null;
  const known = listed && (!supported || library._tag === "ready");
  return useMemo(
    () => ({ supported, library: value, known, look: supported ? look : null }),
    [supported, value, known, look],
  );
}

/** A window's changes to the server's themes, carried out by the client runtime; the shell adds deleting one. */
export const themesIntents = (j3: J3Client): ThemesIntents => ({
  save: j3.themes.save,
  remove: null,
  pickTheme: j3.themes.pickTheme,
  pickAppearance: j3.themes.pickAppearance,
  background: j3.themes.background,
});
