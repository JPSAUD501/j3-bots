// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MicrophoneListener } from "../components/Dictation";
import type { MicrophoneFailure } from "../components/microphoneFailure";
import { PCM_CAPTURE } from "./pcmCapture";
import worklet from "./pcmCapture.worklet.ts?worker&url";

// The microphone for dictation in a browser and in the desktop app, opened
// in the same way as T3 Code's web capture (v0.1.13,
// apps/web/src/speech/browserPcmCapture.ts, MIT): `getUserMedia`, then an
// audio worklet that hands the page mono samples at the voice socket's rate.

/** Opens the microphone, and hands over its track beside the samples of it. */
export type OpenTrack = (
  listener: MicrophoneListener,
) => Promise<
  | { readonly _tag: "open"; readonly track: MediaStreamTrack; readonly stop: () => void }
  | { readonly _tag: "failed"; readonly reason: MicrophoneFailure }
>;

/** Why the microphone did not open, from the error `getUserMedia` or the audio graph threw. */
const failureOf = (error: unknown): MicrophoneFailure => {
  if (!(error instanceof DOMException)) return "failed";
  switch (error.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "no-microphone";
    default:
      return "failed";
  }
};

/**
 * Opens the microphone, mono with the system's echo cancellation and noise
 * suppression, and records until `stop`: the track stopped and the audio
 * context closed, so the system's microphone indicator goes out at once.
 */
export const openMicrophone: OpenTrack = async (listener) => {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
  } catch (error) {
    return { _tag: "failed", reason: failureOf(error) };
  }
  const [track] = stream.getAudioTracks();
  if (track === undefined) return { _tag: "failed", reason: "no-microphone" };
  const context = new AudioContext();
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    track.stop();
    void context.close();
  };
  const lost = () => {
    if (stopped) return;
    stop();
    listener.lost();
  };
  try {
    await context.audioWorklet.addModule(worklet);
    const node = new AudioWorkletNode(context, PCM_CAPTURE, { channelCount: 1 });
    node.port.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (!stopped && event.data instanceof Float32Array) listener.samples(event.data);
    });
    node.port.start();
    node.addEventListener("processorerror", lost);
    track.addEventListener("ended", lost);
    context.createMediaStreamSource(stream).connect(node);
    // The worklet writes no output: connected, the graph runs, and nothing is heard.
    node.connect(context.destination);
    await context.resume();
  } catch (error) {
    stop();
    return { _tag: "failed", reason: failureOf(error) };
  }
  return { _tag: "open", track, stop };
};
