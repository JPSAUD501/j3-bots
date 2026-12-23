// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  SCREEN_QUESTION_MARGIN,
  type ScreenBar as ScreenBarState,
  type ScreenBarCue,
  type ScreenBarSaid,
} from "@j3-bots/desktop-bridge/screen";
import { useReadable } from "@j3-bots/client-runtime/react";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useI18n } from "../app/context";
import type { DesktopScreen } from "../live/desktopScreen";
import { makeEars } from "./ears";
import { type Eyes, openEyes } from "./eyes";
import { openHeldMicrophone } from "./heldMicrophone";
import { heardBefore, microphoneOff, toldPointsOnly } from "./kept";
import { useSeeThroughPage } from "./page";
import { standsBeside } from "./question";
import { offerCall } from "./realtime";
import { ScreenBar } from "./ScreenBar";

const noEyes: Promise<Eyes | null> = Promise.resolve(null);

/**
 * Tells the app the room the bar needs, as it changes: the window is no
 * larger than what it shows. `beside` is whether that is a question which
 * stands beside what it is about.
 */
function useSize(
  root: RefObject<HTMLDivElement | null>,
  app: DesktopScreen,
  shown: boolean,
  beside: boolean,
) {
  useEffect(() => {
    const element = root.current;
    if (element === null || !shown) return;
    const observer = new ResizeObserver(() => {
      // The first yes is still on its way (`consent.ts`): the window would show with nothing in it.
      if (element.childElementCount === 0) return;
      const { offsetWidth: width, offsetHeight: height } = element;
      if (width > 0 && height > 0) app.said({ _tag: "size", width, height, beside });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [root, app, shown, beside]);
}

/**
 * The page of the bar at the top of the person's screen while a bot is on it
 * (decision 0192). It shows what the app says, tells it what the person
 * does, and is the bot's eyes and ears: it holds the screen's stream while
 * the app names one, and the microphone while the person has it on
 * (decision 0195).
 */
export function ScreenBarLive({ app }: { readonly app: DesktopScreen }) {
  useSeeThroughPage();
  const { locale } = useI18n();
  const [bar, setBar] = useState<ScreenBarState | null>(null);
  const [focus, setFocus] = useState(0);
  const [told, setTold] = useState(toldPointsOnly.get);
  const root = useRef<HTMLDivElement>(null);
  const eyes = useRef(noEyes);
  const source = bar?.source ?? null;
  useEffect(() => {
    if (source === null) return;
    const blind = () => app.said({ _tag: "blind" });
    let wanted = true;
    const opening = openEyes(source, blind).catch(() => {
      if (wanted) blind();
      return null;
    });
    eyes.current = opening;
    return () => {
      wanted = false;
      eyes.current = noEyes;
      void opening.then((opened) => opened?.close());
    };
  }, [app, source]);

  const [ears] = useState(() =>
    makeEars({
      open: openHeldMicrophone,
      call: offerCall,
      say: app.said,
      off: microphoneOff,
      before: heardBefore,
    }),
  );
  const hearing = useReadable(ears.state);
  const { live = null, phrases = null } = bar?.hears ?? {};
  const running = (bar?.hears ?? null) !== null;
  const opening = !running && bar?.phase._tag === "opening";
  useEffect(() => {
    if (opening) ears.expect(locale);
    else ears.hearing(running ? { live, phrases } : null, locale);
  }, [ears, opening, running, live, phrases, locale]);
  useEffect(() => ears.close, [ears]);

  const said = (what: ScreenBarSaid) => {
    // Agreed to, or asked past: the person has read that the bot only points here.
    const past = what._tag === "agree" || what._tag === "write";
    if (past && bar?.acts === false && !told) {
      setTold(true);
      toldPointsOnly.set(true);
    }
    // The consent named what hears them: the first run opens the microphone as soon as any other does.
    if (what._tag === "agree" && bar?.phase._tag === "consent" && bar.phase.hears !== null) {
      const { hears } = bar.phase;
      heardBefore.set(hears.live !== null || hears.phrases !== null);
    }
    app.said(what);
  };

  const beside = bar !== null && standsBeside(bar);
  useSize(root, app, bar !== null, beside);

  const cued = useEffectEvent((cue: ScreenBarCue) => {
    switch (cue._tag) {
      case "focus":
        setFocus((times) => times + 1);
        return;
      case "hush":
      case "listening":
      case "worded":
      case "deaf":
        ears.cue(cue);
        return;
      case "look":
        void eyes.current
          .then((open) => open?.look(cue.settled) ?? null)
          .catch(() => null)
          .then((picture) => app.looked({ id: cue.id, picture }));
        return;
      case "same":
        void eyes.current
          .then((open) => open?.same(cue.at) ?? false)
          .catch(() => false)
          .then((same) => app.same({ id: cue.id, same }));
        return;
    }
  });
  useEffect(() => {
    const stops = [
      // Drawn before the next cue is read, which may ask for a picture of the source this one names.
      app.onBar((next) => flushSync(() => setBar(next))),
      app.onCue(cued),
    ];
    // Listening now: the app says what to show.
    app.said({ _tag: "wanted" });
    return () => {
      for (const stop of stops) stop();
    };
  }, [app]);

  // Laid out at its own width whatever the window's is meanwhile, from the middle of its top. The
  // room around it is the bar's shadow's, and a question's beak's: the window ends there.
  return (
    <div
      ref={root}
      className="fixed top-0 left-1/2 w-max -translate-x-1/2"
      style={{ padding: beside ? SCREEN_QUESTION_MARGIN : "8px 12px 16px" }}
    >
      {bar !== null && (
        <ScreenBar
          bar={bar}
          ears={hearing}
          onMicrophone={ears.toggle}
          onWrote={ears.forget}
          focus={focus}
          tellsPointsOnly={!bar.acts && !told}
          said={said}
        />
      )}
    </div>
  );
}
