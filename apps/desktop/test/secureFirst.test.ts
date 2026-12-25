// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { checkEnds } from "./checkEnds.ts";
import { STEP } from "./electron.ts";

// What a plain address asked for securely first comes to (src/browser/secureFirst.ts), where it
// turns on what Chromium tells of the site and when: one that has the person sign in past the
// time it has to answer, one whose service worker answers, and one of a private network typed
// with no scheme. Run by Electron alone (secureFirst.main.ts). The window, and the way on, are
// browserSafePages.test.ts's. Needs a display (`xvfb-run`).

it.live(
  "a site that answers is never said to have no secure connection, and a private one typed opens either way",
  () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* checkEnds("secureFirst.main.ts"), {
        "signs in": "https://files.example.org/",
        "signs in to the proxy": "https://behind.example.org/",
        "a worker answers": { came: "https://worker.example.org/page", left: false },
        "typed, secure alone": "https://nas.example.com/",
        "typed, plain alone": "http://old.example.com/",
        "typed, a certificate of its own": "http://own.lan/",
        "typed, a certificate of its own alone": {
          url: "https://vault.lan/",
          code: -202,
          unsecured: false,
        },
        "typed, a certificate of its own at a port": {
          url: "https://own.lan:8443/",
          code: -202,
          unsecured: false,
        },
        "written plain": "http://own.lan/",
        "public, plain alone": { url: "http://plain.example.org/", code: -20, unsecured: true },
        "typed, silent": "http://silent.lan/",
        "typed, secure alone and tried again": {
          first: { url: "http://late.lan/", code: -324, unsecured: false },
          again: "https://late.lan/",
        },
        "in clear": [
          "http://old.example.com/",
          "http://own.lan/",
          "http://vault.lan/",
          "http://own.lan/",
          "http://silent.lan/",
          "http://late.lan/",
        ],
      });
    }),
  STEP * 4,
);
