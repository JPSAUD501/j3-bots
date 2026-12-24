// SPDX-License-Identifier: AGPL-3.0-or-later
// A bot on the person's own screen (decision 0192), as the desktop app's
// bridge gives it to its pages, decoded: the ways in from the main window,
// the bar's page and the marks' page.
import { type HostedBridge, ShortcutChange, ShortcutStatus } from "@j3-bots/desktop-bridge";
import {
  ScreenBar,
  ScreenBarCue,
  ScreenBarSaid,
  ScreenHome,
  ScreenLooked,
  ScreenMarks,
  ScreenNotes,
  type ScreenAsks,
  ScreenOpen,
  ScreenSame,
  ScreenTaken,
} from "@j3-bots/desktop-bridge/screen";
import type { Bot, BotId, DeviceId } from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { ask, following, hostedBridge } from "./desktop";

export interface DesktopScreen {
  /** Which bot the app's shortcut puts on the screen; null when there is none. */
  readonly home: (home: ScreenHome) => void;
  /** Puts a bot on the screen, and answers whether it began on what it was asked. */
  readonly open: (request: ScreenOpen) => Promise<boolean>;
  /** The global shortcut that does it; `null` with no answer the page understands. */
  readonly shortcutStatus: () => Promise<ShortcutStatus | null>;
  readonly setShortcut: (accelerator: string) => Promise<ShortcutChange | null>;
  /** What the person did on the bar. */
  readonly said: (said: ScreenBarSaid) => void;
  readonly looked: (looked: ScreenLooked) => void;
  readonly same: (same: ScreenSame) => void;
  readonly onBar: (listener: (bar: ScreenBar) => void) => () => void;
  readonly onCue: (listener: (cue: ScreenBarCue) => void) => () => void;
  readonly onMarks: (listener: (marks: ScreenMarks) => void) => () => void;
  /** Where the marks' page put each note. */
  readonly notes: (notes: ScreenNotes) => void;
}

const encodeHome = Schema.encodeSync(ScreenHome);
const encodeOpen = Schema.encodeSync(ScreenOpen);
const encodeSaid = Schema.encodeSync(ScreenBarSaid);
const encodeLooked = Schema.encodeSync(ScreenLooked);
const encodeSame = Schema.encodeSync(ScreenSame);
const encodeNotes = Schema.encodeSync(ScreenNotes);
const decodeTaken = Schema.decodeUnknownOption(ScreenTaken);
const decodeShortcut = Schema.decodeUnknownOption(ShortcutStatus);
const decodeShortcutChange = Schema.decodeUnknownOption(ShortcutChange);
const decodeBar = Schema.decodeUnknownOption(ScreenBar);
const decodeCue = Schema.decodeUnknownOption(ScreenBarCue);
const decodeMarks = Schema.decodeUnknownOption(ScreenMarks);

const screenOf = (bridge: HostedBridge): DesktopScreen => ({
  home: (home) => {
    bridge.screenHome(encodeHome(home));
  },
  open: (request) =>
    ask(() => bridge.openScreen(encodeOpen(request)), decodeTaken).then((taken) => taken === true),
  shortcutStatus: () => ask(() => bridge.screenShortcutStatus(), decodeShortcut),
  setShortcut: (accelerator) =>
    ask(() => bridge.setScreenShortcut(accelerator), decodeShortcutChange),
  said: (said) => {
    bridge.screenBarSaid(encodeSaid(said));
  },
  looked: (looked) => {
    bridge.screenLooked(encodeLooked(looked));
  },
  same: (same) => {
    bridge.screenSame(encodeSame(same));
  },
  onBar: following((listener) => bridge.onScreenBar(listener), decodeBar),
  onCue: following((listener) => bridge.onScreenBarCue(listener), decodeCue),
  onMarks: following((listener) => bridge.onScreenMarks(listener), decodeMarks),
  notes: (notes) => {
    bridge.screenNotes(encodeNotes(notes));
  },
});

/** Puts one of `bots`, of the server under `pairing`, on the screen, at what it is asked. */
export const screenOpener =
  (screen: DesktopScreen, bots: ReadonlyArray<Bot>, pairing: DeviceId) =>
  (botId: BotId, asks: ScreenAsks | null): Promise<boolean> => {
    const bot = bots.find((one) => one.id === botId);
    if (bot === undefined) return Promise.resolve(false);
    const { name, avatar } = bot.profile;
    return screen.open({ bot: { id: bot.id, name, avatar }, pairing, asks });
  };

/** The screen's calls, when this page runs in the desktop app. In a browser, `null`. */
export const desktopScreen: DesktopScreen | null =
  hostedBridge === null ? null : screenOf(hostedBridge);
