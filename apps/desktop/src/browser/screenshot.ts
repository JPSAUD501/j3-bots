// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserHostError } from "@j3-bots/contracts";
import type { ScreenshotArea } from "@j3-bots/desktop-bridge/screenshot";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { WebContents } from "electron";

// A picture of a tab's page, as the person asks for one: what the tab shows,
// as Chromium draws it, or the whole page, which Chromium lays out past the
// tab's edge to draw, through the tab's debugger (`Page.captureScreenshot`
// with `captureBeyondViewport`, as DevTools' "Capture full size screenshot").

/**
 * The widest and tallest a whole-page picture is, in CSS pixels: a longer
 * page is cut there (**Assumed**: Chromium draws no bigger surface).
 */
const LARGEST = 16_384;

const decodeMetricsOf = Schema.decodeUnknownEffect(
  Schema.Struct({
    cssContentSize: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
  }),
);
const decodeCapturedOf = Schema.decodeUnknownEffect(Schema.Struct({ data: Schema.String }));

const failed = (cause: unknown) =>
  new BrowserHostError({ reason: "page", detail: String(cause).slice(0, 500) });

/** What the debugger answered, read as `decode` says, or what it failed with. */
const decoded =
  <A, E>(decode: (raw: unknown) => Effect.Effect<A, E>) =>
  (raw: unknown) =>
    decode(raw).pipe(Effect.mapError(failed));

const send = (contents: WebContents, method: string, params?: object) =>
  Effect.tryPromise({
    try: (): Promise<unknown> => contents.debugger.sendCommand(method, params),
    catch: failed,
  });

/** The page's picture as a PNG: what the tab shows, or the whole page. */
export const screenshotOf = (
  contents: WebContents,
  area: ScreenshotArea,
): Effect.Effect<Buffer, BrowserHostError> =>
  Effect.gen(function* () {
    if (area === "visible") {
      const image = yield* Effect.tryPromise({ try: () => contents.capturePage(), catch: failed });
      if (image.isEmpty()) return yield* failed("The page drew nothing.");
      return image.toPNG();
    }
    if (!contents.debugger.isAttached()) return yield* failed("The page has no debugger.");
    const metrics = yield* send(contents, "Page.getLayoutMetrics").pipe(
      Effect.flatMap(decoded(decodeMetricsOf)),
    );
    const size = (length: number) => Math.max(1, Math.min(LARGEST, Math.ceil(length)));
    const captured = yield* send(contents, "Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: {
        x: 0,
        y: 0,
        width: size(metrics.cssContentSize.width),
        height: size(metrics.cssContentSize.height),
        scale: 1,
      },
    }).pipe(Effect.flatMap(decoded(decodeCapturedOf)));
    return Buffer.from(captured.data, "base64");
  });
