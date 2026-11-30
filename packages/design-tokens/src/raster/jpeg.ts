// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * A canvas as a baseline JPEG (JFIF), for where an image must be one, as a
 * Telegram bot's profile photo must. Each color keeps its full resolution
 * (4:4:4), since an avatar's edges are sharp and saturated, where halving the
 * color would blur them. The tables are the ones the JPEG standard gives as
 * examples (ITU-T T.81, Annex K), the quantization scaled by quality as the
 * IJG's library does. Apart from `canvas.ts`, so that only what needs a JPEG
 * loads this.
 */
import type { Canvas } from "./canvas.ts";

/** The order a block's 64 coefficients are written in, as indexes of their natural order: along the diagonals, back and forth. */
const ZIGZAG = (() => {
  const order: Array<number> = [];
  for (let sum = 0; sum < 15; sum++) {
    const cells: Array<number> = [];
    for (let row = Math.max(0, sum - 7); row <= Math.min(7, sum); row++) {
      cells.push(row * 8 + (sum - row));
    }
    // Even diagonals run up and to the right, odd ones down and to the left.
    order.push(...(sum % 2 === 0 ? cells.reverse() : cells));
  }
  return order;
})();

// prettier-ignore
const LUMA_QUANT = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];

// prettier-ignore
const CHROMA_QUANT = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
];

/** A Huffman table as a JPEG file carries it: how many codes of each length, 1 to 16 bits, and the symbols in code order. */
interface HuffmanSpec {
  readonly counts: ReadonlyArray<number>;
  readonly symbols: ReadonlyArray<number>;
}

const DC_SYMBOLS = Array.from({ length: 12 }, (_, i) => i);

const LUMA_DC: HuffmanSpec = {
  counts: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  symbols: DC_SYMBOLS,
};

const CHROMA_DC: HuffmanSpec = {
  counts: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0],
  symbols: DC_SYMBOLS,
};

// prettier-ignore
const LUMA_AC: HuffmanSpec = {
  counts: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d],
  symbols: [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
    0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
    0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
    0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
    0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
    0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
    0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
    0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
    0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
    0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
    0xf9, 0xfa,
  ],
};

// prettier-ignore
const CHROMA_AC: HuffmanSpec = {
  counts: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77],
  symbols: [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
    0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
    0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
    0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
    0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
    0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
    0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
    0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
    0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
    0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
    0xf9, 0xfa,
  ],
};

/** Each symbol's code and its length in bits, as a table's counts assign them: shortest first, counting up. */
function huffmanCodes(
  spec: HuffmanSpec,
): ReadonlyMap<number, readonly [code: number, length: number]> {
  const codes = new Map<number, readonly [number, number]>();
  let code = 0;
  let next = 0;
  spec.counts.forEach((count, i) => {
    for (let n = 0; n < count; n++) {
      const symbol = spec.symbols[next++];
      if (symbol !== undefined) codes.set(symbol, [code++, i + 1]);
    }
    code <<= 1;
  });
  return codes;
}

/** A table scaled to `quality` as the IJG's library scales it, each step kept from 1 to 255. */
const scaled = (table: ReadonlyArray<number>, quality: number): Array<number> => {
  const factor = quality < 50 ? 5000 / quality : 200 - quality * 2;
  return table.map((step) => Math.min(255, Math.max(1, Math.floor((step * factor + 50) / 100))));
};

/** `cos((2x + 1)uπ / 16)` for the 8 × 8 of `x` and `u`, with the DCT's scale for `u` folded in. */
const COSINES = Float64Array.from({ length: 64 }, (_, i) => {
  const u = i >> 3;
  const x = i & 7;
  return (u === 0 ? Math.SQRT1_2 : 1) * 0.5 * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
});

/** The block's 2-D DCT, in place, as two passes of the 1-D one: along the rows, then the columns. */
function dct(block: Float64Array, scratch: Float64Array) {
  for (let row = 0; row < 8; row++) {
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let x = 0; x < 8; x++) sum += (COSINES[u * 8 + x] ?? 0) * (block[row * 8 + x] ?? 0);
      scratch[row * 8 + u] = sum;
    }
  }
  for (let column = 0; column < 8; column++) {
    for (let v = 0; v < 8; v++) {
      let sum = 0;
      for (let y = 0; y < 8; y++) sum += (COSINES[v * 8 + y] ?? 0) * (scratch[y * 8 + column] ?? 0);
      block[v * 8 + column] = sum;
    }
  }
}

/** Bits written high first into bytes, each 0xff followed by a 0, as entropy-coded data must be. */
class BitWriter {
  readonly bytes: Array<number> = [];
  private bits = 0;
  private count = 0;

  write(value: number, length: number) {
    for (let i = length - 1; i >= 0; i--) {
      this.bits = (this.bits << 1) | ((value >> i) & 1);
      if (++this.count === 8) this.flushByte();
    }
  }

  /** The last byte, filled out with 1 bits. */
  finish() {
    if (this.count > 0) this.write(0xff, 8 - this.count);
  }

  private flushByte() {
    this.bytes.push(this.bits);
    if (this.bits === 0xff) this.bytes.push(0);
    this.bits = 0;
    this.count = 0;
  }
}

/** How many bits `value`'s magnitude takes: its category in a Huffman symbol. */
const category = (value: number): number => {
  let magnitude = Math.abs(value);
  let bits = 0;
  while (magnitude > 0) {
    bits++;
    magnitude >>= 1;
  }
  return bits;
};

/** `value`'s bits after its category: as it is when positive, one less than it, in `bits` bits, when negative. */
const amplitude = (value: number, bits: number): number =>
  value < 0 ? value + (1 << bits) - 1 : value;

interface Component {
  readonly quant: ReadonlyArray<number>;
  readonly dc: ReadonlyMap<number, readonly [number, number]>;
  readonly ac: ReadonlyMap<number, readonly [number, number]>;
  previousDc: number;
}

function writeCode(
  out: BitWriter,
  codes: ReadonlyMap<number, readonly [number, number]>,
  symbol: number,
) {
  const code = codes.get(symbol);
  // Every symbol a baseline block can make has a code in the standard's tables.
  if (code === undefined) throw new RangeError(`No Huffman code for the symbol ${symbol}.`);
  out.write(code[0], code[1]);
}

/** One block, its DCT taken, quantized and written: its DC as the change from the block before, its ACs as runs of zeros. */
function encodeBlock(out: BitWriter, block: Float64Array, component: Component) {
  const quantized = ZIGZAG.map((at, i) => Math.round((block[at] ?? 0) / (component.quant[i] ?? 1)));
  const dc = quantized[0] ?? 0;
  const change = dc - component.previousDc;
  component.previousDc = dc;
  const size = category(change);
  writeCode(out, component.dc, size);
  if (size > 0) out.write(amplitude(change, size), size);

  let run = 0;
  for (let i = 1; i < 64; i++) {
    const value = quantized[i] ?? 0;
    if (value === 0) {
      run++;
      continue;
    }
    for (; run > 15; run -= 16) writeCode(out, component.ac, 0xf0);
    const bits = category(value);
    writeCode(out, component.ac, (run << 4) | bits);
    out.write(amplitude(value, bits), bits);
    run = 0;
  }
  // The rest are zeros: end of block.
  if (run > 0) writeCode(out, component.ac, 0x00);
}

function segment(marker: number, body: ReadonlyArray<number>): Array<number> {
  const length = body.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...body];
}

const huffmanTable = (tableClass: number, id: number, spec: HuffmanSpec): Array<number> => [
  (tableClass << 4) | id,
  ...spec.counts,
  ...spec.symbols,
];

/**
 * `canvas` as a baseline JPEG, at `quality` from 1 to 100. A JPEG has no
 * transparency, so every pixel must be opaque, as on a canvas painted a
 * background first; a `RangeError` says when one is not, or when `quality`
 * is out of its range.
 */
export function jpegFile(canvas: Canvas, quality: number): Uint8Array<ArrayBuffer> {
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
    throw new RangeError(`A JPEG's quality is a whole number from 1 to 100, not ${quality}.`);
  }
  const { width, height, pixels } = canvas;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] !== 255) {
      throw new RangeError("A JPEG has no transparency: paint the canvas a background first.");
    }
  }

  const luma = scaled(LUMA_QUANT, quality);
  const chroma = scaled(CHROMA_QUANT, quality);
  const components: ReadonlyArray<Component> = [
    { quant: zigzagged(luma), dc: huffmanCodes(LUMA_DC), ac: huffmanCodes(LUMA_AC), previousDc: 0 },
    {
      quant: zigzagged(chroma),
      dc: huffmanCodes(CHROMA_DC),
      ac: huffmanCodes(CHROMA_AC),
      previousDc: 0,
    },
    {
      quant: zigzagged(chroma),
      dc: huffmanCodes(CHROMA_DC),
      ac: huffmanCodes(CHROMA_AC),
      previousDc: 0,
    },
  ];

  const out = new BitWriter();
  const blocks = [new Float64Array(64), new Float64Array(64), new Float64Array(64)] as const;
  const scratch = new Float64Array(64);
  for (let top = 0; top < height; top += 8) {
    for (let left = 0; left < width; left += 8) {
      for (let i = 0; i < 64; i++) {
        // Past the image's edge, a block repeats its last row and column.
        const x = Math.min(left + (i & 7), width - 1);
        const y = Math.min(top + (i >> 3), height - 1);
        const at = (y * width + x) * 4;
        const r = pixels[at] ?? 0;
        const g = pixels[at + 1] ?? 0;
        const b = pixels[at + 2] ?? 0;
        // JFIF's YCbCr, each shifted to center on 0.
        blocks[0][i] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
        blocks[1][i] = -0.168736 * r - 0.331264 * g + 0.5 * b;
        blocks[2][i] = 0.5 * r - 0.418688 * g - 0.081312 * b;
      }
      blocks.forEach((block, c) => {
        const component = components[c];
        if (component === undefined) return;
        dct(block, scratch);
        encodeBlock(out, block, component);
      });
    }
  }
  out.finish();

  const bytes = [
    0xff,
    0xd8,
    // JFIF 1.01, no units, a square pixel, no thumbnail.
    ...segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...segment(0xdb, [0, ...zigzagged(luma), 1, ...zigzagged(chroma)]),
    // Baseline, 8 bits, three components at full resolution (1 × 1): Y on table 0, Cb and Cr on 1.
    // prettier-ignore
    ...segment(0xc0, [
      8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3,
      1, 0x11, 0,
      2, 0x11, 1,
      3, 0x11, 1,
    ]),
    ...segment(0xc4, [
      ...huffmanTable(0, 0, LUMA_DC),
      ...huffmanTable(1, 0, LUMA_AC),
      ...huffmanTable(0, 1, CHROMA_DC),
      ...huffmanTable(1, 1, CHROMA_AC),
    ]),
    ...segment(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]),
  ];
  const file = new Uint8Array(bytes.length + out.bytes.length + 2);
  file.set(bytes);
  file.set(out.bytes, bytes.length);
  file.set([0xff, 0xd9], bytes.length + out.bytes.length);
  return file;
}

/** A table in natural order, in the order a file carries it. */
const zigzagged = (table: ReadonlyArray<number>): Array<number> =>
  ZIGZAG.map((at) => table[at] ?? 1);
