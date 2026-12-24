// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { checkEnds } from "./checkEnds.ts";
import { STEP } from "./electron.ts";

// A tab that sleeps gives its page up and gets it back as it was, its `sessionStorage` in place
// before the page's own scripts run, which Electron alone would drop. Run by Electron alone
// (pageSleep.main.ts), with the preload `vp pack` builds. Needs a display (`xvfb-run`).

it.live(
  "a tab sleeps with no page, and wakes as it was once it is used",
  () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* checkEnds("pageSleep.main.ts"), {
        "comes back as it was": {
          slept: true,
          pageGone: true,
          shows: "https://shop.test/cart?9",
          title: "Cart of two, saved",
          everyPage: true,
        },
        "a bot's step wakes it, a link's start does not": {
          named: true,
          resting: true,
          title: "Cart empty",
        },
        "knows what is written in it, in every frame": [true, true, true, true],
        "knows what no one would send it again": { before: false, code: true, after: false },
        "knows a page that may still speak to another": {
          alone: false,
          both: [true, true],
          after: false,
        },
        "takes a file dropped on a page no one clicked for work of someone's": {
          before: false,
          asksFirst: true,
        },
        "wakes at the size it had": "Loaded at 700",
        "of the last run, sleeps until it is used": {
          resting: true,
          url: "https://shop.test/cart",
          heardFrom: "https://shop.test/cart",
          muted: true,
          asleep: false,
        },
        "says why its page failed as it woke": {
          person: "https://shop.test/down",
          bot: "https://shop.test/down",
        },
        "shows what its page asks as it wakes": "Order it again?",
        "sleeps on when it is stopped, or nothing comes": {
          shows: ["https://shop.test/hangs", "https://shop.test/nothing"],
          back: [0, "/shelf", "/hangs", "/cart"],
        },
        "goes elsewhere before its site answers": {
          forward: [2, "/shelf", "/hangs", "/cart"],
          sent: [2, "/shelf", "/hangs", "/wide"],
        },
        "asks for a sign-in as it wakes": "site",
      });
    }),
  STEP * 8,
);
