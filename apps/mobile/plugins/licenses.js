// SPDX-License-Identifier: AGPL-3.0-or-later
const { withAppBuildGradle } = require("expo/config-plugins");

// A release build carries its licenses among its assets, where Settings reads
// them (src/settings/Licenses.tsx): plugins/licenses.gradle finds what is in
// the APK, which only Gradle knows, and scripts/android-licenses.ts writes them.
const LINE = 'apply from: "../../plugins/licenses.gradle"';

module.exports = (config) =>
  withAppBuildGradle(config, (next) => {
    if (next.modResults.language !== "groovy")
      throw new Error(
        "app/build.gradle is not Groovy, so the release build cannot be given its licenses.",
      );
    if (!next.modResults.contents.includes(LINE))
      next.modResults.contents += `\n// plugins/licenses.js: the release carries its licenses.\n${LINE}\n`;
    return next;
  });
