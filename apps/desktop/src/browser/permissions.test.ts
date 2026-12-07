// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import type { SiteDecision } from "@j3-bots/desktop-bridge";
import {
  askOf,
  appsOf,
  type AppAsk,
  decisionsOf,
  holds,
  keeps,
  rule,
  ruleAll,
  type Ruling,
  type Situation,
  type Use,
  ruleApp,
  withDecision,
} from "./permissions.ts";

const seen: Situation = { botOn: false, inSight: true, private: false };
const unseen: Situation = { botOn: false, inSight: false, private: false };
const bot: Situation = { botOn: true, inSight: true, private: false };
const privately: Situation = { botOn: false, inSight: true, private: true };

const USES: ReadonlyArray<Use> = [
  "camera",
  "microphone",
  "location",
  "notifications",
  "clipboard",
  "midi",
  "windows",
  "idle",
  "screen",
  "hid",
  "usb",
  "serial",
];

/** How each use is ruled in `situation` with `decision`, as one line per use. */
const table = (
  decision: SiteDecision | undefined,
  situation: Situation,
): Readonly<Record<string, Ruling>> =>
  Object.fromEntries(USES.map((use) => [use, rule(use, decision, situation)]));

describe("what a page of the desktop's browser may have (decision 0115)", () => {
  it("asks the person who sees the tab about what is undecided, and refuses it where they cannot answer", () => {
    assert.deepStrictEqual(table(undefined, seen), {
      camera: "ask",
      microphone: "ask",
      location: "ask",
      notifications: "ask",
      clipboard: "ask",
      midi: "ask",
      windows: "ask",
      idle: "ask",
      screen: "ask",
      hid: "ask",
      usb: "ask",
      serial: "ask",
    });
    for (const situation of [unseen, bot])
      for (const ruling of Object.values(table(undefined, situation)))
        assert.strictEqual(ruling, "refuse");
  });

  it("keeps what the person allowed, except what is chosen each time, and what needs them in sight", () => {
    assert.deepStrictEqual(table("allow", seen), {
      camera: "grant",
      microphone: "grant",
      location: "grant",
      notifications: "grant",
      clipboard: "grant",
      midi: "grant",
      windows: "grant",
      idle: "grant",
      screen: "ask",
      hid: "ask",
      usb: "ask",
      serial: "ask",
    });
    assert.deepStrictEqual(table("allow", unseen), {
      camera: "refuse",
      microphone: "refuse",
      location: "refuse",
      notifications: "grant",
      clipboard: "grant",
      midi: "grant",
      windows: "grant",
      idle: "grant",
      screen: "refuse",
      hid: "refuse",
      usb: "refuse",
      serial: "refuse",
    });
  });

  it("gives a bot's tab none of what lets it see, hear, locate or watch the person, though they allowed it", () => {
    assert.deepStrictEqual(table("allow", bot), {
      camera: "refuse",
      microphone: "refuse",
      location: "refuse",
      notifications: "grant",
      clipboard: "refuse",
      midi: "refuse",
      windows: "grant",
      idle: "refuse",
      screen: "refuse",
      hid: "refuse",
      usb: "refuse",
      serial: "refuse",
    });
  });

  it("sends no notification from a private tab, which the system would keep", () => {
    assert.strictEqual(rule("notifications", "allow", privately), "refuse");
    assert.strictEqual(rule("notifications", undefined, privately), "refuse");
    assert.strictEqual(rule("camera", "allow", privately), "grant");
  });

  it("lets a page keep what it was given only while it would be given it again, out of sight too", () => {
    const kept = (decision: SiteDecision | undefined, botOn: boolean) =>
      Object.fromEntries(USES.map((use) => [use, keeps(use, decision, botOn)]));
    assert.deepStrictEqual(kept("allow", false), {
      camera: true,
      microphone: true,
      location: true,
      notifications: true,
      clipboard: true,
      midi: true,
      windows: true,
      idle: true,
      screen: true,
      hid: true,
      usb: true,
      serial: true,
    });
    // Blocked, or reset: what the site was allowed goes; what was chosen for this page stays.
    for (const decision of ["block", undefined] as const)
      assert.deepStrictEqual(kept(decision, false), {
        camera: false,
        microphone: false,
        location: false,
        notifications: false,
        clipboard: false,
        midi: false,
        windows: false,
        idle: false,
        screen: true,
        hid: true,
        usb: true,
        serial: true,
      });
    assert.deepStrictEqual(kept("allow", true), {
      camera: false,
      microphone: false,
      location: false,
      notifications: true,
      clipboard: false,
      midi: false,
      windows: true,
      idle: false,
      screen: false,
      hid: false,
      usb: false,
      serial: false,
    });
  });

  it("refuses what the person blocked, wherever it is asked", () => {
    for (const situation of [seen, unseen, bot])
      for (const ruling of Object.values(table("block", situation)))
        assert.strictEqual(ruling, "refuse");
  });

  it("rules the camera and the microphone together: one refused refuses both, one undecided asks", () => {
    const decided =
      (camera: SiteDecision | undefined, microphone: SiteDecision | undefined) => (use: Use) =>
        use === "camera" ? camera : use === "microphone" ? microphone : undefined;
    const both: ReadonlyArray<Use> = ["camera", "microphone"];
    assert.strictEqual(ruleAll(both, decided("allow", "allow"), seen), "grant");
    assert.strictEqual(ruleAll(both, decided("allow", undefined), seen), "ask");
    assert.strictEqual(ruleAll(both, decided("allow", "block"), seen), "refuse");
    assert.strictEqual(ruleAll(both, decided(undefined, "block"), seen), "refuse");
    assert.strictEqual(ruleAll([], decided(undefined, undefined), seen), "refuse");
  });

  it("says a page holds only what it would be given without asking", () => {
    assert.isTrue(holds("camera", "allow", seen));
    assert.isFalse(holds("camera", undefined, seen));
    assert.isFalse(holds("camera", "allow", bot));
    assert.isFalse(holds("screen", "allow", seen));
    assert.isTrue(holds("notifications", "allow", bot));
  });

  it("reads what a page asks by Electron's names", () => {
    assert.deepStrictEqual(askOf("fullscreen"), { _tag: "page" });
    assert.deepStrictEqual(askOf("clipboard-sanitized-write"), { _tag: "page" });
    assert.deepStrictEqual(askOf("media", ["video", "audio"]), {
      _tag: "site",
      permissions: ["camera", "microphone"],
    });
    assert.deepStrictEqual(askOf("media", ["audio"]), {
      _tag: "site",
      permissions: ["microphone"],
    });
    // Something besides the camera and the microphone is nothing the person can answer.
    assert.deepStrictEqual(askOf("media", ["video", "unknown"]), { _tag: "never" });
    assert.deepStrictEqual(askOf("media", []), { _tag: "never" });
    assert.deepStrictEqual(askOf("geolocation"), { _tag: "site", permissions: ["location"] });
    assert.deepStrictEqual(askOf("midiSysex"), { _tag: "site", permissions: ["midi"] });
    assert.deepStrictEqual(askOf("openExternal"), { _tag: "never" });
    assert.deepStrictEqual(askOf("window-management"), { _tag: "site", permissions: ["windows"] });
    assert.deepStrictEqual(askOf("idle-detection"), { _tag: "site", permissions: ["idle"] });
    assert.deepStrictEqual(askOf("sensors"), { _tag: "page" });
    // Electron only checks a page's fonts, and never asks: nothing the person could answer.
    assert.deepStrictEqual(askOf("local-fonts"), { _tag: "never" });
  });
});

describe("the decisions kept for the shared tabs", () => {
  it("drops what is not a site's origin, and an origin left with no decision", () => {
    const kept = decisionsOf({
      sites: [
        {
          origin: "https://studio.example",
          rules: [{ permission: "camera", decision: "allow" }],
          apps: [],
        },
        {
          origin: "https://studio.example/path",
          rules: [{ permission: "camera", decision: "allow" }],
          apps: [],
        },
        { origin: "file://", rules: [{ permission: "camera", decision: "allow" }], apps: [] },
        { origin: "https://empty.example", rules: [], apps: [] },
      ],
    });
    assert.deepStrictEqual([...kept.keys()], ["https://studio.example"]);
  });

  it("changes one decision, and keeps the others", () => {
    const origin = "https://studio.example";
    const allowed = withDecision(new Map(), origin, "camera", "allow");
    const both = withDecision(allowed, origin, "microphone", "block");
    assert.deepStrictEqual(both.get(origin), [
      { permission: "camera", decision: "allow" },
      { permission: "microphone", decision: "block" },
    ]);
    const blocked = withDecision(both, origin, "camera", "block");
    assert.deepStrictEqual(blocked.get(origin), [
      { permission: "microphone", decision: "block" },
      { permission: "camera", decision: "block" },
    ]);
  });
});

describe("a page's link for another app", () => {
  const ask = (overrides: Partial<AppAsk>): AppAsk => ({
    scheme: "zoommtg",
    app: () => "Zoom",
    ours: () => false,
    botOn: false,
    personLed: true,
    freshUse: true,
    always: false,
    ...overrides,
  });

  it("asks the person first, after their own use of the page", () => {
    assert.strictEqual(ruleApp(ask({})), "ask");
    assert.strictEqual(ruleApp(ask({ always: true })), "open");
    assert.strictEqual(ruleApp(ask({ scheme: "mailto", app: () => "Mail" })), "open");
  });

  it("never opens one for a bot, whatever the person allowed for the site", () => {
    assert.strictEqual(ruleApp(ask({ botOn: true, always: true })), "refuse");
    assert.strictEqual(ruleApp(ask({ personLed: false, always: true })), "refuse");
    assert.strictEqual(ruleApp(ask({ personLed: false, scheme: "mailto" })), "refuse");
  });

  it("opens one link per use of the page", () => {
    assert.strictEqual(ruleApp(ask({ freshUse: false, always: true })), "refuse");
  });

  it("opens nothing without an app, or in this app itself", () => {
    assert.strictEqual(ruleApp(ask({ app: () => "" })), "refuse");
    assert.strictEqual(ruleApp(ask({ ours: () => true, always: true })), "refuse");
  });

  it("asks the system for the app only for the person's own use", () => {
    let asked = false;
    ruleApp(
      ask({
        botOn: true,
        app: () => {
          asked = true;
          return "Zoom";
        },
      }),
    );
    assert.isFalse(asked);
  });

  it("keeps a site's links only for its origin, and only of schemes an app may open", () => {
    const kept = appsOf({
      sites: [
        { origin: "https://meet.example", rules: [], apps: ["zoommtg", "zoommtg", "file", "x"] },
        { origin: "https://meet.example/path", rules: [], apps: ["zoommtg"] },
        { origin: "https://none.example", rules: [], apps: ["javascript"] },
      ],
    });
    assert.deepStrictEqual([...kept], [["https://meet.example", ["zoommtg"]]]);
  });
});
