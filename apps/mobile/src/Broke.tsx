// SPDX-License-Identifier: AGPL-3.0-or-later
import { Boundary } from "@j3-bots/client-runtime/react/boundary";
import { BROKE } from "@j3-bots/i18n/broke";
import * as SplashScreen from "expo-splash-screen";
import { type ReactNode, useEffect } from "react";
import { View } from "react-native";
import { shownLanguage, usePreferences } from "./preferences.ts";
import { noteError } from "./reports/held.ts";
import { appIsUp } from "./reports/watch.ts";
import { Button, Centered, Title } from "./ui.tsx";

/**
 * In place of what broke: a sentence, and the way to try again. It needs
 * nothing of the tree around it, which may be what broke.
 */
function Broke({
  again,
  tried,
  leave,
  inPanel,
}: {
  readonly again: () => void;
  readonly tried: boolean;
  readonly leave: (() => void) | undefined;
  readonly inPanel: boolean;
}) {
  const { language } = usePreferences();
  const words = BROKE[shownLanguage(language)];
  // What broke may be the first screen, which would have hidden it.
  useEffect(() => SplashScreen.hide(), []);
  const says = (
    <>
      <Title>{words.sentence}</Title>
      <Button
        variant="primary"
        label={words.again}
        onPress={tried && leave !== undefined ? leave : again}
      />
    </>
  );
  // On a panel over another app: as tall as what it says, on the panel's own surface.
  return inPanel ? (
    <View className="items-center gap-4 py-6">{says}</View>
  ) : (
    <Centered>{says}</Centered>
  );
}

const noted = (error: unknown) => noteError(error, "defect");

/** A part of the app that breaks on its own: the rest stays as it was, and usable. */
export function Part({
  children,
  about,
  leave,
  inPanel = false,
}: {
  readonly children: ReactNode;
  /** What it shows, when that changes under it: another is drawn afresh by itself. */
  readonly about?: string;
  /** Leaves what broke, which is what its button does once trying again did not help. */
  readonly leave?: () => void;
  /** It is what a panel over another app holds. */
  readonly inPanel?: boolean;
}) {
  useEffect(appIsUp, []);
  return (
    <Boundary
      about={about}
      renderBroke={(again, tried) => (
        <Broke again={again} tried={tried} leave={leave} inPanel={inPanel} />
      )}
      onCaught={noted}
    >
      {children}
    </Boundary>
  );
}
