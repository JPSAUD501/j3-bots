// SPDX-License-Identifier: AGPL-3.0-or-later
import { generate } from "lean-qr";
import { toPngBuffer } from "lean-qr/extras/node_export";

// The QR code Create QR code gives as a picture, as the browser's window
// draws it: black on white whatever the theme, with the quiet zone the
// standard asks for, and no mark in its middle.

/** Light modules around the code, as the QR standard asks, so a camera finds its edges. */
const QUIET_ZONE = 4;
/** Pixels to a module: the largest code, of 177 modules, is 1,850 pixels wide with its quiet zone. */
const SCALE = 10;

/** The QR code of `text` as a PNG; throws for a text no QR code holds. */
export const qrPng = (text: string): Buffer =>
  Buffer.from(
    toPngBuffer(generate(text), {
      on: [0, 0, 0, 255],
      off: [255, 255, 255, 255],
      pad: QUIET_ZONE,
      scale: SCALE,
    }),
  );
