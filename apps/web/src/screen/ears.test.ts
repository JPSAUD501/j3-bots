// @vitest-environment happy-dom
// SPDX-License-Identifier: AGPL-3.0-or-later
import { SCREEN_SPEECH_RATE, type ScreenHearing, ScreenListenId } from "@j3-bots/contracts";
import type { ScreenBarSaid, ScreenEarsCue } from "@j3-bots/desktop-bridge/screen";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { MicrophoneListener } from "../components/Dictation";
import type { MicrophoneFailure } from "../components/microphoneFailure";
import { makeEars } from "./ears";
import type { CallListener } from "./realtime";

const both: ScreenHearing = { live: "ChatGPT", phrases: "OpenAI" };
const nth = (at: number) => ScreenListenId.make(at);
const LISTENS = { _tag: "listen", id: nth(1), offer: "offer 1", language: "en" } as const;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** The bar's microphone, with a microphone, calls and an app the test plays. */
const bench = (refused: MicrophoneFailure | null = null) => {
  const said: Array<ScreenBarSaid> = [];
  const microphones: Array<MicrophoneListener & { open: boolean; held: boolean; behind: number }> =
    [];
  const calls: Array<CallListener & { answers: Array<string>; letGo: () => void }> = [];
  let couldHear = false;
  /** How many times something was listened with before this test. */
  let before: number | null = null;
  const ears = makeEars({
    before: {
      get: () => couldHear,
      set: (is) => {
        couldHear = is;
      },
    },
    say: (what) => {
      if (!("id" in what)) {
        said.push(what);
        return;
      }
      before ??= what.id - 1;
      said.push({ ...what, id: nth(what.id - before) });
    },
    open: (listener) => {
      const microphone = { ...listener, open: refused === null, held: true, behind: 0 };
      microphones.push(microphone);
      if (refused !== null) return Promise.resolve({ _tag: "failed", reason: refused });
      return Promise.resolve({
        _tag: "open",
        // Only handed on to the call.
        track: Object.create(null),
        play: () => {
          microphone.held = false;
        },
        hold: () => {
          microphone.held = true;
        },
        drop: () => {},
        behind: () => microphone.behind,
        stop: () => {
          microphone.open = false;
        },
        close: () => {
          microphone.open = false;
        },
      });
    },
    call: (_track, listener) => {
      const hungUp = Promise.withResolvers<void>();
      const call = { ...listener, answers: new Array<string>(), letGo: hungUp.resolve };
      calls.push(call);
      return Promise.resolve({
        offer: `offer ${calls.length}`,
        answered: (answer) => call.answers.push(answer),
        hangUp: () => hungUp.promise,
      });
    },
  });
  const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
  return {
    ears,
    /** The app says `what`, of the times this test listened. */
    cue: (what: ScreenEarsCue) =>
      ears.cue("id" in what ? { ...what, id: nth(what.id + (before ?? 0)) } : what),
    said,
    microphones,
    calls,
    wait,
    /** Speaks for so long, or is silent. */
    sound: async (amplitude: number, seconds: number) => {
      for (let piece = 0; piece < seconds * 10; piece++) {
        microphones
          .at(-1)
          ?.samples(
            Float32Array.from(
              { length: SCREEN_SPEECH_RATE / 10 },
              (_, at) => amplitude * Math.sin(at / 12),
            ),
          );
        await wait(100);
      }
    },
    /** The microphone on, and the live voice hearing it. */
    begun: async (hearing: ScreenHearing = both) => {
      ears.hearing(hearing, "en");
      await wait();
      calls[0]?.began();
    },
  };
};

describe("the bar's microphone", () => {
  it("opens by itself once something can hear, and tells each word as it comes", async () => {
    const { ears, cue, said, calls, wait } = bench();
    ears.hearing({ live: null, phrases: null }, "en");
    await wait();
    expect(ears.state.get()).toEqual({ _tag: "off", why: "nobody" });
    // They signed in to an account meanwhile.
    ears.hearing(both, "en");
    await wait();
    expect(said).toEqual([LISTENS]);
    expect(ears.state.get()).toMatchObject({ _tag: "on", by: null });
    cue({ _tag: "listening", id: nth(1), account: "Work", answer: "answer" });
    expect(calls[0]?.answers).toEqual(["answer"]);
    calls[0]?.began();
    expect(ears.state.get()).toMatchObject({ _tag: "on", by: "Work" });
    calls[0]?.heard("Cli");
    calls[0]?.heard("ck send");
    expect(said.slice(1)).toEqual([
      { _tag: "piece", text: "Cli", behind: 0 },
      { _tag: "piece", text: "ck send", behind: 0 },
    ]);
  });

  it("takes what the person says before it is known what hears them, once something could", async () => {
    const { ears, said, calls, microphones, wait } = bench();
    ears.hearing(both, "en");
    await wait();
    ears.hearing(null, "en");
    calls[0]?.letGo();
    await wait();
    // The next bot is on its way to the screen.
    ears.expect("en");
    await wait();
    expect(ears.state.get()).toMatchObject({ _tag: "on", by: null, takes: true });
    expect(calls).toHaveLength(1);
    ears.hearing(both, "en");
    await wait();
    expect(said.at(-1)).toMatchObject({ _tag: "listen", offer: "offer 2" });
    expect(microphones[1]).toMatchObject({ open: true, held: true });
    calls[1]?.began();
    expect(microphones[1]?.held).toBe(false);
    expect(microphones).toHaveLength(2);
  });

  it("forgets what nothing heard yet once the bot is stopped, and listens on", async () => {
    const { ears, cue, said, sound, wait } = bench();
    ears.expect("en");
    await wait();
    await sound(0.3, 1);
    cue({ _tag: "unsaid" });
    ears.hearing({ live: null, phrases: "OpenAI" }, "en");
    await sound(0.002, 2);
    expect(said).toEqual([{ ...LISTENS, offer: null }]);
    await sound(0.3, 1);
    await sound(0.002, 2);
    expect(said.filter(({ _tag }) => _tag === "phrase")).toHaveLength(1);
  });

  it("goes off at once when the person says so, with their last words still heard, until the next bot", async () => {
    const { ears, said, calls, microphones, sound, wait, begun } = bench();
    await begun();
    await sound(0.002, 1);
    await sound(0.3, 0.5);
    ears.toggle();
    expect(ears.state.get()).toEqual({ _tag: "off", why: null });
    expect(microphones[0]?.open).toBe(false);
    calls[0]?.heard("send it");
    await wait(2_000);
    calls[0]?.letGo();
    await wait();
    expect(said.slice(-3)).toEqual([
      { _tag: "mute" },
      { _tag: "piece", text: "send it", behind: 0 },
      { _tag: "unlisten" },
    ]);
    ears.hearing({ live: "ChatGPT", phrases: null }, "en");
    await wait();
    expect(microphones).toHaveLength(1);
    ears.hearing(null, "en");
    ears.expect("en");
    await wait();
    expect(microphones).toHaveLength(2);
  });

  it("has what was said before anything heard it still heard once it is off", async () => {
    const { ears, said, calls, microphones, sound, wait } = bench();
    ears.hearing(both, "en");
    await wait();
    await sound(0.002, 1);
    await sound(0.3, 1);
    ears.toggle();
    expect(microphones[0]?.open).toBe(false);
    await wait(1_000);
    calls[0]?.began();
    expect(microphones[0]?.held).toBe(false);
    calls[0]?.heard("open the orders");
    await wait(2_000);
    calls[0]?.letGo();
    await wait();
    expect(said.filter(({ _tag }) => _tag !== "voiced").slice(-3)).toEqual([
      { _tag: "mute" },
      { _tag: "piece", text: "open the orders", behind: 0 },
      { _tag: "unlisten" },
    ]);
  });

  it("records what a call that dropped was not given yet", async () => {
    const { calls, microphones, said, sound, wait, begun } = bench();
    await begun();
    calls[0]?.ended();
    await wait(600);
    const [microphone] = microphones;
    if (microphone === undefined) throw new Error("No microphone");
    microphone.behind = 2;
    calls[1]?.began();
    await sound(0.002, 0.5);
    await sound(0.3, 1);
    calls[1]?.ended();
    microphone.behind = 0;
    await wait(600);
    await sound(0.002, 1);
    expect(said.filter(({ _tag }) => _tag === "phrase")).toHaveLength(1);
  });

  it("listens again only once what heard before has let go", async () => {
    const { ears, said, calls, wait, begun } = bench();
    await begun();
    ears.toggle();
    ears.toggle();
    await wait(1_000);
    expect(said).toEqual([LISTENS, { _tag: "mute" }]);
    calls[0]?.letGo();
    await wait();
    expect(said.slice(2)).toEqual([
      { _tag: "unlisten" },
      { ...LISTENS, id: nth(2), offer: "offer 2" },
    ]);
  });

  it("calls again once when a call drops, and then has each phrase written down", async () => {
    const { ears, cue, said, calls, sound, wait, begun } = bench();
    await begun();
    calls[0]?.ended();
    expect(said.at(-1)).toEqual({ _tag: "unlisten" });
    await wait(600);
    expect(said.at(-1)).toEqual({ ...LISTENS, id: nth(2), offer: "offer 2" });
    // Of the call that dropped: it says nothing of this one.
    cue({ _tag: "deaf", id: nth(1), reason: "unavailable" });
    cue({ _tag: "listening", id: nth(1), account: "ChatGPT", answer: "late" });
    expect(calls[1]?.answers).toEqual([]);
    cue({ _tag: "deaf", id: nth(2), reason: "limit" });
    await wait(600);
    expect(said.at(-1)).toEqual({ ...LISTENS, id: nth(3), offer: null });
    expect(ears.state.get()).toMatchObject({ _tag: "on", by: "OpenAI" });
    await sound(0.002, 1);
    await sound(0.3, 1);
    await sound(0.002, 1);
    expect(said.filter(({ _tag }) => _tag === "phrase")).toHaveLength(1);
  });

  it("says why it went off where nothing else can hear, and tries again when asked to", async () => {
    const { ears, cue, calls, wait, begun } = bench();
    await begun({ live: "ChatGPT", phrases: null });
    calls[0]?.ended();
    await wait(600);
    cue({ _tag: "deaf", id: nth(2), reason: "limit" });
    expect(ears.state.get()).toEqual({ _tag: "off", why: "limit" });
    for (const call of calls) call.letGo();
    ears.toggle();
    await wait();
    expect(calls).toHaveLength(3);
  });

  it("does not stay open for nobody", async () => {
    const { ears, calls, microphones, wait, begun } = bench();
    await begun();
    await wait(4 * 60_000);
    calls[0]?.heard("Click");
    await wait(4 * 60_000);
    expect(ears.state.get()._tag).toBe("on");
    await wait(2 * 60_000);
    expect(ears.state.get()).toEqual({ _tag: "off", why: "silence" });
    expect(microphones[0]?.open).toBe(false);
  });

  it("opens for the person alone once it closed with nobody there", async () => {
    const { ears, cue, calls, microphones, wait } = bench();
    // The screen locked before there was anything to hear with.
    cue({ _tag: "hush" });
    ears.hearing(both, "en");
    await wait();
    expect(microphones).toHaveLength(0);
    ears.toggle();
    await wait();
    calls[0]?.began();
    cue({ _tag: "hush" });
    calls[0]?.letGo();
    // The server's accounts went away for a moment.
    ears.hearing({ live: null, phrases: null }, "en");
    ears.hearing(both, "en");
    await wait();
    expect(microphones).toHaveLength(1);
    ears.toggle();
    await wait();
    expect(microphones).toHaveLength(2);
  });

  it("closes on a room that makes noise and says nothing", async () => {
    const { ears, cue, said, sound, wait, begun } = bench();
    await begun({ live: null, phrases: "OpenAI" });
    const noise = async () => {
      await sound(0.002, 1);
      await sound(0.3, 1);
      await sound(0.002, 1);
    };
    await noise();
    cue({ _tag: "worded", id: nth(1) });
    await wait(4 * 60_000);
    await noise();
    expect(said.filter(({ _tag }) => _tag === "phrase")).toHaveLength(2);
    expect(ears.state.get()._tag).toBe("on");
    await wait(60_000);
    expect(ears.state.get()).toEqual({ _tag: "off", why: "silence" });
  });

  it("says that nothing hears while the call is out of reach, and loses none of what comes of it", async () => {
    const { ears, said, calls, begun } = bench();
    await begun();
    calls[0]?.reached(false);
    expect(ears.state.get()).toMatchObject({ _tag: "on", by: null, takes: false });
    calls[0]?.heard("Click");
    expect(said.at(-1)).toEqual({ _tag: "piece", text: "Click", behind: 0 });
    calls[0]?.reached(true);
    expect(ears.state.get()).toMatchObject({ _tag: "on", by: "ChatGPT" });
  });

  it("does not wait for last words when the bot leaves the screen", async () => {
    const { ears, cue, said, calls, sound, wait, begun } = bench();
    await begun();
    await sound(0.002, 1);
    await sound(0.3, 0.5);
    ears.toggle();
    cue({ _tag: "hush" });
    calls[0]?.letGo();
    await wait();
    expect(said.at(-1)).toEqual({ _tag: "unlisten" });
  });

  it("drops what was being said once the run is over", async () => {
    const { ears, said, calls, sound, begun } = bench();
    await begun();
    await sound(0.3, 0.5);
    ears.hearing(null, "en");
    const before = said.length;
    calls[0]?.heard("send it");
    expect(said).toHaveLength(before);
  });

  it("moves to the microphone that took the place of the one it had", async () => {
    const { ears, calls, microphones, wait, begun } = bench();
    await begun();
    await wait(5_000);
    microphones[0]?.lost();
    calls[0]?.letGo();
    await wait();
    expect(ears.state.get()._tag).toBe("on");
    expect(microphones).toHaveLength(2);
  });

  it("asks once a run for a microphone it may not use", async () => {
    const { ears, microphones, wait } = bench("denied");
    ears.hearing(both, "en");
    await wait();
    expect(ears.state.get()).toEqual({ _tag: "off", why: "denied" });
    ears.hearing({ live: null, phrases: null }, "en");
    ears.hearing(both, "en");
    await wait();
    expect(microphones).toHaveLength(1);
    // It may be allowed by the next one.
    ears.hearing(null, "en");
    ears.hearing(both, "en");
    await wait();
    expect(microphones).toHaveLength(2);
  });
});
