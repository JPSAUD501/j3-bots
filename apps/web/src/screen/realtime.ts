// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// The bar's call to a live voice (decision 0195), which only listens. The
// page offers it, and the answer comes from the server, whose AI account it
// is. The sound goes to it from here, and the words come back beside it, on
// the call's data channel. Whatever it might say aloud is played nowhere.

/** What a call tells as it goes. */
export interface CallListener {
  /** It hears from now on. */
  readonly began: () => void;
  /** Whether it can be reached: a network that goes may come back. */
  readonly reached: (is: boolean) => void;
  /** The next of the words it hears, often a part of one. */
  readonly heard: (text: string) => void;
  /** It ended by itself, or never came to be. */
  readonly ended: () => void;
}

export interface Call {
  /** The page's end of it, to be answered. */
  readonly offer: string;
  readonly answered: (answer: string) => void;
  /** Ends it. Resolves once the other end has let go, or is not waited for any more. */
  readonly hangUp: () => Promise<void>;
}

/** Readies a call that hears `track`. */
export type OfferCall = (track: MediaStreamTrack, listener: CallListener) => Promise<Call>;

/** How long the ways to reach this computer are looked for: those found by then are enough. */
const ROUTES_WITHIN = 3_000;
/** How long a call that cannot be reached is waited for. */
const COMES_BACK_WITHIN = 5_000;
/** How long the other end has to let go. */
const LETS_GO_WITHIN = 5_000;

const Told = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ type: Schema.Literals(["session.started", "session.closed", "error"]) }),
    Schema.Struct({
      type: Schema.Literal("input_transcript.added"),
      item: Schema.optional(Schema.NullOr(Schema.Struct({ text: Schema.optional(Schema.String) }))),
      delta: Schema.optional(Schema.String),
    }),
  ]),
);
const decodeTold = Schema.decodeUnknownOption(Told);

const within = (ms: number, what: Promise<void>): Promise<void> =>
  Promise.race([what, new Promise<void>((resolve) => window.setTimeout(resolve, ms))]);

const routesFound = (peer: RTCPeerConnection): Promise<void> =>
  new Promise((resolve) => {
    const check = () => {
      if (peer.iceGatheringState === "complete") resolve();
    };
    peer.addEventListener("icegatheringstatechange", check);
    check();
  });

export const offerCall: OfferCall = async (track, listener) => {
  const peer = new RTCPeerConnection();
  const channel = peer.createDataChannel("oai-events");
  const closed = Promise.withResolvers<void>();
  const ended = () => {
    closed.resolve();
    listener.ended();
  };
  channel.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
    // It says much else, which is not for the page.
    const told = Option.getOrNull(decodeTold(data));
    switch (told?.type) {
      case "session.started":
        listener.began();
        return;
      case "input_transcript.added": {
        const text = told.item?.text ?? told.delta ?? "";
        if (text !== "") listener.heard(text);
        return;
      }
      case "session.closed":
      case "error":
        ended();
        return;
    }
  });
  channel.addEventListener("close", ended);
  let away: number | undefined;
  peer.addEventListener("connectionstatechange", () => {
    window.clearTimeout(away);
    switch (peer.connectionState) {
      case "connected":
        listener.reached(true);
        return;
      case "disconnected":
        listener.reached(false);
        away = window.setTimeout(ended, COMES_BACK_WITHIN);
        return;
      case "failed":
      case "closed":
        ended();
        return;
    }
  });
  peer.addTrack(track);
  try {
    await peer.setLocalDescription(await peer.createOffer());
    await within(ROUTES_WITHIN, routesFound(peer));
  } catch (error) {
    peer.close();
    throw error;
  }
  return {
    offer: peer.localDescription?.sdp ?? "",
    answered: (sdp) => {
      peer.setRemoteDescription({ type: "answer", sdp }).catch(ended);
    },
    hangUp: async () => {
      // Closing this end alone leaves the other one on, and counting, for a while.
      if (channel.readyState === "open") {
        channel.send(JSON.stringify({ type: "session.close" }));
        await within(LETS_GO_WITHIN, closed.promise);
      }
      peer.close();
    },
  };
};
