// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LicenseSection } from "@j3-bots/client-runtime/licenses";

const sections: ReadonlyArray<LicenseSection> = [
  {
    title: "J3 Bots: LICENSE",
    text: "GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3, 19 November 2007",
  },
  {
    title: "react 19.2.0",
    text: "In web/\nLicense: MIT\n\nCopyright (c) Meta Platforms, Inc. and affiliates.",
  },
];

/** What Settings' Licenses shows of a packaged app, cut short. */
export const sampleLicenses = JSON.stringify({ sections });
