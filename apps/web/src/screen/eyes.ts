// SPDX-License-Identifier: AGPL-3.0-or-later
import { SCREEN_PICTURE_SIDE } from "@j3-bots/contracts";
import type { ScreenLooked, ScreenSpot } from "@j3-bots/desktop-bridge/screen";
import type { DesktopVideo } from "../record/capture";
import { patchAround, sameLook } from "@j3-bots/desktop-bridge/screenLikeness";
import { type Glance, type OwnPart, settling } from "@j3-bots/desktop-bridge/screenSettling";

// The pictures of the screen a bot sees (decision 0192), out of the screen's
// own stream, which the bar's page holds while a run is open. Nothing is
// drawn or read back between two pictures: the stream plays, and that is all.

type Picture = NonNullable<ScreenLooked["picture"]>;

/** What the app's own bar covers of the screen now; null where it is not known, or nothing. */
export type Own = () => Omit<OwnPart, "columns"> | null;

/** The screen's stream, open. */
export interface Eyes {
  /**
   * A picture of the screen as it is now or, with `settled`, once it has
   * answered what was just done and holds still. Null when there is none.
   * What changes in `own` is no answer, nor keeps it from holding still.
   */
  readonly look: (settled: boolean, own: Own) => Promise<Picture | null>;
  /** Whether the screen around `at` still looks as it did in the last picture. */
  readonly same: (at: ScreenSpot) => boolean;
  readonly close: () => void;
}

/** The largest stream asked for, on either side: a 4K screen as it is, a larger one scaled to it. */
const LARGEST = 3840;
const FRAMES_PER_SECOND = 30;
const QUALITY = 0.8;
/** The longest side of a glance: a typed character still covers several of its pixels. */
const GLANCE_SIDE = 640;

interface Size {
  readonly width: number;
  readonly height: number;
}

/** `size` with its longest side at most `side`, in whole pixels, never larger than it is. */
const within = (size: Size, side: number): Size => {
  const scale = Math.min(1, side / Math.max(size.width, size.height));
  return {
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  };
};

/** The gray of each pixel of `image`, one byte each. */
const grayOf = ({ data }: ImageData): Uint8Array => {
  const gray = new Uint8Array(data.length / 4);
  for (let pixel = 0; pixel < gray.length; pixel++) {
    const at = pixel * 4;
    // The eye's weights, in 256ths.
    gray[pixel] =
      ((data[at] ?? 0) * 77 + (data[at + 1] ?? 0) * 150 + (data[at + 2] ?? 0) * 29) >> 8;
  }
  return gray;
};

const canvasOf = ({ width, height }: Size) => {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (context === null) throw new Error("This page has no 2D canvas.");
  context.imageSmoothingQuality = "high";
  return { canvas, context };
};

/**
 * Opens the stream of the screen the system calls `source`. `lost` is called
 * once if it ends by itself, as when its display is unplugged. Rejects when
 * the system gives none.
 */
export async function openEyes(source: string, lost: () => void): Promise<Eyes> {
  const constraints: DesktopVideo = {
    mandatory: {
      chromeMediaSource: "desktop",
      chromeMediaSourceId: source,
      maxWidth: LARGEST,
      maxHeight: LARGEST,
      maxFrameRate: FRAMES_PER_SECOND,
    },
  };
  const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: constraints });
  const video = document.createElement("video");
  video.muted = true;
  video.srcObject = stream;

  let closed = false;
  /** What to call when a picture still waited for will not come. */
  const waiting = new Set<() => void>();
  const close = () => {
    if (closed) return;
    closed = true;
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
    for (const give of waiting) give();
  };
  for (const track of stream.getVideoTracks()) {
    // A stop of ours fires no `ended`.
    track.addEventListener("ended", () => {
      close();
      lost();
    });
  }
  try {
    await video.play();
  } catch (error) {
    close();
    throw error;
  }

  const now = () => ({ width: video.videoWidth, height: video.videoHeight });
  let glances: ReturnType<typeof canvasOf> | null = null;
  const glance = (): Glance => {
    const size = within(now(), GLANCE_SIDE);
    if (glances?.canvas.width !== size.width || glances.canvas.height !== size.height)
      glances = canvasOf(size);
    const { context } = glances;
    context.imageSmoothingQuality = "low";
    context.drawImage(video, 0, 0, size.width, size.height);
    return grayOf(context.getImageData(0, 0, size.width, size.height));
  };

  /** Waits for the picture to give: true once the video shows it, false when the stream closed. */
  const settle = (settled: boolean, own: Own) =>
    new Promise<boolean>((resolve) => {
      const covers = (): OwnPart | null => {
        const part = own();
        return part === null ? null : { ...part, columns: within(now(), GLANCE_SIDE).width };
      };
      const wait = settling(performance.now(), settled, settled ? glance() : null, covers());
      let frame = 0;
      let timer = 0;
      const end = (seen: boolean) => {
        video.cancelVideoFrameCallback(frame);
        window.clearTimeout(timer);
        waiting.delete(gone);
        resolve(seen);
      };
      const gone = () => end(false);
      const check = () => {
        const at = performance.now();
        if (wait.ready(at)) {
          end(true);
          return;
        }
        window.clearTimeout(timer);
        timer = window.setTimeout(check, wait.next() - at);
      };
      const follow = () => {
        frame = video.requestVideoFrameCallback((shown, { captureTime }) => {
          wait.saw(glance(), captureTime ?? shown, covers());
          follow();
          check();
        });
      };
      waiting.add(gone);
      follow();
      check();
    });

  /** The last picture given, before it was made a JPEG. */
  let last: ReturnType<typeof canvasOf> | null = null;

  return {
    look: async (settled, own) => {
      if (closed || !(await settle(settled, own)) || video.videoWidth === 0) return null;
      const size = within(now(), SCREEN_PICTURE_SIDE);
      const picture = canvasOf(size);
      picture.context.drawImage(video, 0, 0, size.width, size.height);
      last = picture;
      const blob = await picture.canvas.convertToBlob({ type: "image/jpeg", quality: QUALITY });
      return { ...size, jpeg: new Uint8Array(await blob.arrayBuffer()) };
    },
    same: (at) => {
      if (closed || last === null) return false;
      const size = { width: last.canvas.width, height: last.canvas.height };
      const patch = patchAround(at, window.screen, size);
      if (patch === null) return false;
      const { x, y, width, height } = patch;
      const { context } = canvasOf({ width, height });
      // The whole screen at the picture's scale, moved so that the patch is what shows.
      context.drawImage(video, -x, -y, size.width, size.height);
      return sameLook(
        grayOf(last.context.getImageData(x, y, width, height)),
        grayOf(context.getImageData(0, 0, width, height)),
      );
    },
    close,
  };
}
