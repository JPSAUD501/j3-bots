// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { iconArt, type IconArt } from "../appIconArt.ts";
import { botPalette } from "../botPalette.ts";
import { browserIconArt } from "../browserIconArt.ts";
import { mixOklab, parseColor, toSrgb8 } from "../color.ts";
import { colors } from "../tokens.ts";
import {
  desktopIcon,
  maskableIcon,
  renderAppIcon,
  renderTrayIcon,
  type AppIcon,
} from "./appIcon.ts";
import { readPng } from "./readPng.ts";

const rgb = (value: string) => toSrgb8(parseColor(value));
const near = (pixel: ReadonlyArray<number>, color: ReadonlyArray<number>, within = 40) =>
  Math.hypot(...[0, 1, 2].map((c) => (pixel[c] ?? 0) - (color[c] ?? 0))) < within;
const WHITE = [255, 255, 255];

/** Every pixel of a PNG, with where it is. */
const pixelsOf = (png: Uint8Array<ArrayBuffer>) => {
  const { width, height, rgba } = readPng(png);
  return Array.from({ length: width * height }, (_, i) => {
    const x = i % width;
    const y = Math.floor(i / width);
    return { x, y, rgba: rgba(x, y) };
  });
};

const opaque = (p: { readonly rgba: ReadonlyArray<number> }) => (p.rgba[3] ?? 0) > 127;

/** The plate over the whole image, its square the image's own. */
const onSquare = (size: number): AppIcon => ({
  size,
  plate: { kind: "square" },
  framing: "plate",
  width: 1,
});

/** The pair alone, its plate's square the image's own. */
const alone = (size: number): AppIcon => ({ ...onSquare(size), plate: { kind: "none" } });

const SIZES = [16, 24, 32, 48, 64, 256] as const;

/** A light lit on the plate: its bot's color, part of the way to white. */
const litLight = (color: "mint" | "iris") =>
  rgb(mixOklab(botPalette[color].dark, "#ffffff", 1 - iconArt.lit));

/** Whether a pixel is a lens or a lit light: what a mask must never cut. */
const faceOrLight = (pixel: ReadonlyArray<number>) =>
  near(pixel, WHITE, 30) || near(pixel, litLight("mint"), 20) || near(pixel, litLight("iris"), 20);

describe("J3 Bots' icon", () => {
  it.each(SIZES)("at %i px, shows both faces: an eye on each side of the plate", (size) => {
    const lens = pixelsOf(renderAppIcon(desktopIcon(size))).filter(
      (p) => opaque(p) && near(p.rgba, WHITE, 30),
    );
    // The bean's eye stands left of the middle and the dome's right of it,
    // so the bot in front never hides the face of the one behind.
    expect(lens.filter((p) => p.x < size * 0.45).length).toBeGreaterThan(0);
    expect(lens.filter((p) => p.x > size * 0.55).length).toBeGreaterThan(0);
  });

  it.each(SIZES)("at %i px, brings both bots in over the plate's bottom edge", (size) => {
    const { rgba } = readPng(renderAppIcon(onSquare(size)));
    const bottom = Array.from({ length: size }, (_, x) => rgba(x, size - 1));
    expect(bottom.some((p) => near(p, rgb(botPalette.mint.dark)))).toBe(true);
    expect(bottom.some((p) => near(p, rgb(botPalette.iris.dark)))).toBe(true);
  });

  it.each([16, 64, 256])(
    "at %i px, leaves the plate's outline as the plate alone draws it, its edge no harder",
    (size) => {
      const alpha = (mark?: "none") =>
        pixelsOf(renderAppIcon({ ...desktopIcon(size), ...(mark ? { mark } : {}) })).map(
          (p) => p.rgba[3],
        );
      expect(alpha()).toEqual(alpha("none"));
    },
  );

  it("glows around the lights in the large drawing, over the plate", () => {
    const unlit: IconArt = {
      ...iconArt,
      drawings: [
        iconArt.drawings[0],
        ...iconArt.drawings.slice(1).map((drawing) => ({ ...drawing, glow: false })),
      ],
    };
    const glowing = pixelsOf(renderAppIcon(onSquare(256)));
    const plain = pixelsOf(renderAppIcon(onSquare(256), unlit));
    const brighter = glowing.filter((p, i) => {
      const before = plain[i]?.rgba ?? [];
      return (
        near(before, rgb(iconArt.plate.top), 30) &&
        (p.rgba[0] ?? 0) + (p.rgba[1] ?? 0) + (p.rgba[2] ?? 0) >
          (before[0] ?? 0) + (before[1] ?? 0) + (before[2] ?? 0) + 30
      );
    });
    expect(brighter.length).toBeGreaterThan(200);
  });

  it("as a silhouette, is white wherever it is drawn, with its eyes and smiles cut out", () => {
    const size = 256;
    const silhouette = pixelsOf(renderAppIcon({ ...alone(size), mark: "silhouette" }));
    const colored = pixelsOf(renderAppIcon(alone(size)));
    expect(silhouette.filter(opaque).every((p) => near(p.rgba, WHITE))).toBe(true);
    // What the colors draw in a lens or a smile, inside a body, the silhouette leaves clear.
    const cut = colored.filter(
      (p, i) => (p.rgba[3] ?? 0) === 255 && (silhouette[i]?.rgba[3] ?? 0) === 0,
    );
    expect(cut.length).toBeGreaterThan(size * size * 0.02);
  });

  it("spans the share asked with the pair alone, centered, where the pair is framed", () => {
    const size = 200;
    const drawn = pixelsOf(
      renderAppIcon({ ...alone(size), framing: "pair", width: 0.5, mark: "silhouette" }),
    ).filter(opaque);
    const xs = drawn.map((p) => p.x);
    const ys = drawn.map((p) => p.y);
    const [left, right, top, bottom] = [
      Math.min(...xs),
      Math.max(...xs) + 1,
      Math.min(...ys),
      Math.max(...ys) + 1,
    ];
    // The longer side spans 100 px, and the shorter is centered in them.
    expect(Math.abs(Math.max(right - left, bottom - top) - 100)).toBeLessThanOrEqual(1);
    expect(Math.abs((left + right) / 2 - 100)).toBeLessThanOrEqual(1);
    expect(Math.abs((top + bottom) / 2 - 100)).toBeLessThanOrEqual(1);
  });

  it("shades the plate across its own square, and keeps its end colors past it", () => {
    // An adaptive icon's background: a 108 px layer whose plate is the middle 72.
    const { rgba } = readPng(
      renderAppIcon({
        size: 108,
        plate: { kind: "square" },
        framing: "plate",
        width: 72 / 108,
        mark: "none",
      }),
    );
    const top = [...rgb(iconArt.plate.top), 255];
    const bottom = [...rgb(iconArt.plate.bottom), 255];
    expect([rgba(54, 0), rgba(54, 17)]).toEqual([top, top]);
    expect([rgba(54, 91), rgba(54, 107)]).toEqual([bottom, bottom]);
    const middle = rgba(54, 54)[0] ?? 0;
    expect(middle).toBeLessThan(top[0] ?? 0);
    expect(middle).toBeGreaterThan(bottom[0] ?? 0);
  });

  it("in a maskable icon, keeps every eye and light inside the 80% circle, and runs the bodies to its bottom edge", () => {
    const size = 200;
    const drawn = pixelsOf(renderAppIcon({ ...maskableIcon(size), plate: { kind: "none" } }));
    const faces = drawn.filter((p) => opaque(p) && faceOrLight(p.rgba));
    expect(faces.length).toBeGreaterThan(0);
    const reach = (p: { readonly x: number; readonly y: number }) =>
      Math.hypot(p.x + 0.5 - size / 2, p.y + 0.5 - size / 2);
    expect(Math.max(...faces.map(reach))).toBeLessThan(0.4 * size);
    // Whatever the mask, its bottom edge cuts the bodies.
    expect(drawn.some((p) => opaque(p) && p.y === size - 1)).toBe(true);
  });

  it("fills a small desktop icon with its plate, and leaves a margin around a large one", () => {
    const alpha = (size: number, x: number, y: number) =>
      readPng(renderAppIcon(desktopIcon(size))).rgba(x, y)[3];
    // 16 px: the plate reaches the edge, and only its rounded corner is clear.
    expect([alpha(16, 8, 0), alpha(16, 0, 8), alpha(16, 0, 0)]).toEqual([255, 255, 0]);
    // 64 px: a sixteenth, 4 px, is clear on every edge.
    expect([alpha(64, 32, 2), alpha(64, 2, 32), alpha(64, 32, 5)]).toEqual([0, 0, 255]);
  });
});

describe("renderTrayIcon", () => {
  describe.each([16, 24])("at %s px", (size) => {
    describe.each(["light", "dark"] as const)("in %s", (theme) => {
      const rest = pixelsOf(renderTrayIcon(false, theme, size));
      const attention = pixelsOf(renderTrayIcon(true, theme, size));
      const waiting = rgb(colors.waiting[theme]);
      const lit = (pixels: typeof rest) =>
        pixels.filter((p) => opaque(p) && near(p.rgba, waiting, 30));

      it("lights both bots' lights in the waiting color while something waits, and neither at rest", () => {
        expect(lit(rest)).toEqual([]);
        const lights = lit(attention);
        expect(lights.filter((p) => p.x < size / 2).length).toBeGreaterThan(0);
        expect(lights.filter((p) => p.x >= size / 2).length).toBeGreaterThan(0);
      });

      it("keeps the bodies where they were", () => {
        const below = (pixels: typeof rest) => pixels.filter((p) => p.y >= size * 0.85);
        expect(below(attention)).toEqual(below(rest));
      });
    });
  });

  it("takes the drawing of its size on screen, on a screen of two pixels to the px", () => {
    const smallest: IconArt = { ...iconArt, drawings: [iconArt.drawings[0]] };
    const doubled = renderTrayIcon(false, "dark", 16, 2);
    expect(Buffer.compare(doubled, renderTrayIcon(false, "dark", 32, 1, smallest))).toBe(0);
    expect(Buffer.compare(doubled, renderTrayIcon(false, "dark", 32))).not.toBe(0);
  });
});

describe("J3 Browser's icon", () => {
  /** How much of the icon is light: the window's page and bar, and little else. */
  const lightShare = (art?: IconArt) => (size: number) => {
    const pixels = pixelsOf(renderAppIcon(desktopIcon(size), art));
    const light = pixels.filter(
      (p) => opaque(p) && (p.rgba[0] ?? 0) + (p.rgba[1] ?? 0) + (p.rgba[2] ?? 0) > 600,
    );
    return light.length / pixels.length;
  };

  it.each(SIZES)("at %i px, reads as a light window where J3 Bots' icon reads dark", (size) => {
    const browser = lightShare(browserIconArt)(size);
    expect(browser).toBeGreaterThan(0.18);
    expect(browser).toBeGreaterThan(3.5 * lightShare()(size));
  });

  it.each(SIZES)("at %i px, keeps the pair inside the window's page", (size) => {
    const drawing = browserIconArt.drawings.findLast((d) => size >= d.from);
    const window = drawing?.window;
    if (window === undefined) throw new Error("Every J3 Browser drawing has a window.");
    const side = size < 64 ? size : size * (7 / 8);
    const at = (size - side) / 2;
    const unit = side / 100;
    const outside = (p: { readonly x: number; readonly y: number }) =>
      p.x + 1 < at + window.x * unit ||
      p.x > at + (window.x + window.width) * unit ||
      p.y > at + (window.y + window.height) * unit;
    const hues = [botPalette.mint.light, botPalette.iris.light].map(rgb);
    const strays = pixelsOf(renderAppIcon(desktopIcon(size), browserIconArt)).filter(
      (p) => outside(p) && opaque(p) && hues.some((hue) => near(p.rgba, hue, 60)),
    );
    expect(strays).toEqual([]);
  });
});
