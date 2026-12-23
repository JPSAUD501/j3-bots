// SPDX-License-Identifier: AGPL-3.0-or-later
import { HELD_VOICE, HeldVoice, type HeldVoiceAsk, type HeldVoiceTold } from "./heldVoice";

// What an AudioWorkletGlobalScope has, which TypeScript's DOM library does not describe.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: new () => AudioWorkletProcessor & {
    process(
      inputs: ReadonlyArray<ReadonlyArray<Float32Array>>,
      outputs: ReadonlyArray<ReadonlyArray<Float32Array>>,
    ): boolean;
  },
): void;

const NOTHING = new Float32Array();

/** The microphone on its way to a call, held until there is one ({@link HeldVoice}). */
class HeldVoiceProcessor extends AudioWorkletProcessor {
  private readonly voice = new HeldVoice(sampleRate);
  private behind = false;

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<HeldVoiceAsk>) => {
      if (data === "hold") this.voice.hold();
      else this.voice.play();
    };
  }

  process(
    inputs: ReadonlyArray<ReadonlyArray<Float32Array>>,
    outputs: ReadonlyArray<ReadonlyArray<Float32Array>>,
  ): boolean {
    const out = outputs[0]?.[0];
    if (out === undefined) return true;
    // There is no input once the microphone is let go: what is kept still goes out.
    this.voice.pass(inputs[0]?.[0] ?? NOTHING, out);
    if (this.voice.behind !== this.behind) {
      this.behind = this.voice.behind;
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worklet answers only the page that made it, and takes no target
      this.port.postMessage({ behind: this.behind } satisfies HeldVoiceTold);
    }
    return true;
  }
}

registerProcessor(HELD_VOICE, HeldVoiceProcessor);
