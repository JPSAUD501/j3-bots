// SPDX-License-Identifier: AGPL-3.0-or-later
const NodeFs = require("node:fs");
const NodePath = require("node:path");
const { AndroidConfig, withAndroidColors, withDangerousMod } = require("expo/config-plugins");
const { iconTint } = require("@j3-bots/design-tokens/icons/colors.json");

// The icon of the notifications the phone's link shows (modules/phone-link,
// Notices.kt), which reads them by these names. Android draws a
// notification's icon from its alpha alone: the launcher icon, which is
// opaque, would show as a white square. 96 pixels is its 24dp at the
// densest screens; Android scales it down for the others. It is tinted with
// the iris of the icon's bot in front, which reads on a light shade and a
// dark one, where the chrome's near-black accent would not.

const ICON = "notification_icon";
const COLOR = "notification_icon_color";

module.exports = (config) => {
  const colored = withAndroidColors(config, (next) => {
    next.modResults = AndroidConfig.Colors.assignColorValue(next.modResults, {
      name: COLOR,
      value: iconTint,
    });
    return next;
  });
  return withDangerousMod(colored, [
    "android",
    (next) => {
      const drawables = NodePath.join(
        next.modRequest.platformProjectRoot,
        "app/src/main/res/drawable-xxxhdpi",
      );
      NodeFs.mkdirSync(drawables, { recursive: true });
      NodeFs.copyFileSync(
        require.resolve("@j3-bots/design-tokens/icons/notification.png"),
        NodePath.join(drawables, `${ICON}.png`),
      );
      return next;
    },
  ]);
};
