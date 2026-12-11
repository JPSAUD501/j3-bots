// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { iconArt } from "../appIconArt.ts";
import { botPalette } from "../botPalette.ts";
import { mixOklab, parseColor, toSrgb8 } from "../color.ts";
import { nativeIconFiles } from "./nativeIcons.ts";
import { readPng } from "./readPng.ts";

const icons = fileURLToPath(new URL("../../generated/icons/", import.meta.url));

// Run `pnpm --filter @j3-bots/design-tokens generate` when these fail.
describe("generated icons", () => {
  it("are exactly the files the generator writes", () => {
    const committed = NodeFS.readdirSync(icons, { recursive: true, encoding: "utf8" }).filter(
      (path) => NodeFS.statSync(NodePath.join(icons, path)).isFile(),
    );
    expect(committed.sort()).toEqual(nativeIconFiles.map(([path]) => path).sort());
  });

  it.each(nativeIconFiles)("%s is regenerated after every token change", (path, body) => {
    const generated = body();
    const bytes = typeof generated === "string" ? new TextEncoder().encode(generated) : generated;
    expect(Buffer.compare(NodeFS.readFileSync(NodePath.join(icons, path)), bytes)).toBe(0);
  });
});

describe("Android's adaptive icon", () => {
  const layer = (name: string) => {
    const png = nativeIconFiles.find(([path]) => path === name)?.[1]();
    if (!(png instanceof Uint8Array)) throw new Error(`${name} is a PNG.`);
    return readPng(png);
  };

  it("keeps every eye and light inside the 66 dp circle every mask shows", () => {
    const { width, rgba } = layer("adaptive-foreground.png");
    const lit = (color: "mint" | "iris") =>
      toSrgb8(parseColor(mixOklab(botPalette[color].dark, "#ffffff", 1 - iconArt.lit)));
    const marks = [[255, 255, 255], lit("mint"), lit("iris")];
    let reach = 0;
    for (let y = 0; y < width; y++) {
      for (let x = 0; x < width; x++) {
        const p = rgba(x, y);
        if ((p[3] ?? 0) < 128) continue;
        const close = marks.some(
          (mark) => Math.hypot(...[0, 1, 2].map((c) => (p[c] ?? 0) - (mark[c] ?? 0))) < 20,
        );
        if (close) reach = Math.max(reach, Math.hypot(x + 0.5 - width / 2, y + 0.5 - width / 2));
      }
    }
    expect(reach).toBeGreaterThan(0);
    expect(reach).toBeLessThan((33 / 108) * width);
  });

  it("runs the bodies, in color and in the themed icon, to the bottom edge of the layer, past any mask", () => {
    for (const name of ["adaptive-foreground.png", "adaptive-monochrome.png"]) {
      const { width, rgba } = layer(name);
      const bottom = Array.from({ length: width }, (_, x) => rgba(x, width - 1)[3] ?? 0);
      expect(bottom.filter((alpha) => alpha === 255).length).toBeGreaterThan(width * 0.3);
    }
  });
});
