// SPDX-License-Identifier: AGPL-3.0-or-later
import { deferred } from "../lib/deferred";

/** The bar's first yes: it shows once on a computer, so no other time loads its code. */
export const screenConsent = deferred(() =>
  import("./ScreenConsent").then((module) => module.ScreenConsent),
);
