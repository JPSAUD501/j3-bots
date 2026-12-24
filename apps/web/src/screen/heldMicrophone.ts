// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MicrophoneListener } from "../components/Dictation";
import type { MicrophoneFailure } from "../components/microphoneFailure";
import { openMicrophone } from "../live/microphone";
import { HELD_VOICE, type HeldVoiceAsk, type HeldVoiceTold } from "./heldVoice";
import worklet from "./heldVoice.worklet.ts?worker&url";

/** A microphone whose sound waits for something to hear it (decision 0195). */
export interface HeldMicrophone {
  readonly _tag: "open";
  /** What the call hears: silence, until it is told to `play`. */
  readonly track: MediaStreamTrack;
  /** Gives the track what was said since it was held, and then what is said now. */
  readonly play: () => void;
  /** Keeps what is said from now on, and gives none of it. */
  readonly hold: () => void;
  /** Forgets what was said and not given yet. */
  readonly drop: () => void;
  /** How far what the track gives is behind what is said now, in seconds. */
  readonly behind: () => number;
  /** Lets the microphone go: the track goes on with what was said until then. */
  readonly stop: () => void;
  /** Ends the track too. */
  readonly close: () => void;
}

export type OpenHeld = (
  listener: MicrophoneListener,
) => Promise<HeldMicrophone | { readonly _tag: "failed"; readonly reason: MicrophoneFailure }>;

export const openHeldMicrophone: OpenHeld = async (listener) => {
  const microphone = await openMicrophone(listener);
  if (microphone._tag === "failed") return microphone;
  const context = new AudioContext();
  const close = () => {
    microphone.stop();
    void context.close();
  };
  try {
    await context.audioWorklet.addModule(worklet);
    const node = new AudioWorkletNode(context, HELD_VOICE, {
      channelCount: 1,
      outputChannelCount: [1],
    });
    let behind = 0;
    node.port.onmessage = ({ data }: MessageEvent<HeldVoiceTold>) => {
      ({ behind } = data);
    };
    const call = context.createMediaStreamDestination();
    context
      .createMediaStreamSource(new MediaStream([microphone.track]))
      .connect(node)
      .connect(call);
    await context.resume();
    const [track] = call.stream.getAudioTracks();
    if (track === undefined) throw new Error("The call's end has no track");
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worklet is reached only by the page that made it, and takes no target
    const ask = (what: HeldVoiceAsk) => node.port.postMessage(what);
    return {
      _tag: "open",
      track,
      play: () => {
        // All of it, until the worklet says how much that is.
        behind = Number.POSITIVE_INFINITY;
        ask("play");
      },
      hold: () => ask("hold"),
      drop: () => ask("drop"),
      behind: () => behind,
      stop: microphone.stop,
      close,
    };
  } catch {
    close();
    return { _tag: "failed", reason: "failed" };
  }
};
