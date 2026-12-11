// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * `@j3-bots/design-tokens/raster`: avatars and the app's icons as PNG
 * images. Kept apart from the package's root, so a client that only reads the
 * tokens and draws avatars with its own renderer never loads the PNG encoder.
 */
export { hexColor, parseColor, toSrgb8, type LinearRgb } from "../color.ts";
export {
  desktopIcon,
  maskableIcon,
  renderAppIcon,
  renderTrayIcon,
  type AppIcon,
  type AppIconPlate,
} from "./appIcon.ts";
export {
  ADAPTIVE_ICON_FACE,
  drawAvatar,
  renderAvatarIcon,
  renderRoomIcon,
  renderStillAvatar,
  renderStillRoomAvatar,
  type AvatarBox,
} from "./avatarRaster.ts";
export { Canvas, type Rgb } from "./canvas.ts";
export { icoFile } from "./ico.ts";
