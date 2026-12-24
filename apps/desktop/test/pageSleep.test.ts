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
        "gives back what each site it was on kept, unless it was cleared": [
          { slept: [true, true], title: "Cart of two, saved", own: "a name of the storage's own" },
          { slept: [true, true], title: "Cart empty", own: null },
        ],
        "forgets what a site has the browser forget while it sleeps": [
          "Found Ana's",
          "Found undefined",
        ],
        "sleeps though a frame of it crashed": true,
        "a bot's step wakes it, a link's start or a list of tabs does not": {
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
        "knows a key its page takes for itself, where one writes": { shortcut: false },
        "knows what it still sends": { waits: false },
        "stays awake with a video in picture in picture, paused, in a frame": {
          paused: true,
          floating: false,
          after: true,
        },
        "wakes at the size it had": "Loaded at 700",
        "tells the server no content of an address": "data:text/html,…",
        "of the last run, sleeps until it is used": {
          resting: true,
          url: "https://shop.test/cart",
          heardFrom: "https://shop.test/cart",
          muted: true,
          asleep: false,
        },
        "tells the server the page it woke on, however soon it loaded": ["https://shop.test/cart"],
        "says why its page failed as it woke": {
          person: "https://shop.test/down",
          bot: "https://shop.test/down",
        },
        "shows what its page asks as it wakes": "Order it again?",
        "takes the window its page opens as it wakes for a tab": 0,
        "sleeps on when it is stopped, or nothing comes": {
          shows: ["https://shop.test/hangs", "https://shop.test/nothing"],
          back: [0, "/shelf", "/hangs", "/cart"],
        },
        "goes elsewhere before its site answers": {
          forward: [2, "/shelf", "/hangs", "/cart"],
          sent: [2, "/shelf", "/hangs", "/wide"],
        },
        "answers a bot that takes it elsewhere as a tab that never slept": {
          "/wide": {
            answered: ["/wide", "/wide"],
            shows: "awake",
            pages: [2, "/shelf", "/cart", "/wide"],
          },
          "/down": {
            answered: ["/down failed", "/down failed"],
            shows: "awake",
            pages: [2, "/shelf", "/cart", "/down"],
          },
          "/nothing": {
            answered: ["/cart", "/cart"],
            shows: "/cart",
            pages: [1, "/shelf", "/cart", "/cart"],
          },
          "/file": {
            answered: ["page", "page"],
            shows: "/cart",
            pages: [1, "/shelf", "/cart", "/cart"],
          },
          "/hangs": {
            answered: ["timeout", "timeout"],
            shows: "/cart",
            pages: [1, "/shelf", "/cart", "/cart"],
          },
        },
        "answers a bot whose way another takes the place of": "https://shop.test/cart",
        "goes back for a bot before its site answers": {
          url: "https://shop.test/shelf",
          pages: [0, "/shelf", "/hangs", "/cart"],
        },
        "wakes with the pages it had, and no other": {
          ofTheApp: [0, "about:blank"],
          newTab: [0, "about:blank", "/cart"],
          home: [2, "/shelf", "/hangs", "about:blank"],
          moved: [1, "/shelf", "/down", "/cart"],
          full: [50, 49, "/shelf?59", "/wide"],
        },
        "closed as it wakes, is not told as opened": ["closed"],
        "asks for a sign-in as it wakes": "site",
        "knows a file picked for it, in a field a frame never shows": { before: false },
      });
    }),
  STEP * 8,
);
