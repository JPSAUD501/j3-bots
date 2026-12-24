// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from "vite-plus/test";
import { avatarEye } from "./botPalette.ts";
import { botSkin } from "./botSkin.ts";
import { contrastRatio, parseColor } from "./color.ts";
import { botColors } from "./names.ts";

const contrast = (one: string, other: string) => contrastRatio(parseColor(one), parseColor(other));

it.each(botColors)("words, buttons and the eye read on a surface of %s", (color) => {
  const { fill, ink, soft } = botSkin(color);
  expect(contrast(ink, fill)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(ink, soft)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(avatarEye.lens, fill)).toBeGreaterThanOrEqual(3);
});
