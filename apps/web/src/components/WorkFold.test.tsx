// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BatchRan,
  EntryId,
  EntryOrder,
  LittleOneId,
  type LittleOne,
  type TurnWork,
  type WorkFoldEntry,
  type WorkStep,
  WorkStepId,
} from "@j3-bots/contracts";
import { at, bot } from "@j3-bots/client-runtime/testing";
import { renderTestMarkup } from "../app/testRoot";
import { describe, expect, it, vi } from "vite-plus/test";
import { RosterProvider } from "../app/context";
import { WorkFold } from "./WorkFold";

// The stored preferences follow the system's theme, which a page reads off `window` as it loads.
vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));

const started = at("2026-11-20T10:00:00Z");
const scout = bot("Scout", {
  _tag: "working",
  since: started,
  stalled: false,
  typing: false,
  retrying: false,
  activity: null,
  activityKind: null,
  tool: null,
  littleOnes: 2,
});

const little = (label: string, status: LittleOne["status"]): LittleOne => ({
  id: LittleOneId.make(label),
  label,
  status,
  startedAt: started,
  finishedAt: status === "working" ? null : at("2026-11-20T10:01:00Z"),
});

const work: TurnWork = {
  plan: {
    steps: [
      { text: "Read the brief", status: "done" },
      { text: "Compare the vendors", status: "running" },
    ],
  },
  littleOnes: {
    ones: [
      little("Checking prices", "working"),
      little("Reading reviews", "done"),
      little("Looking into support", "working"),
    ],
    working: 5,
    total: 6,
  },
};

const fold = (turn: TurnWork, live: boolean, ended = !live): WorkFoldEntry => ({
  _tag: "work-fold",
  id: EntryId.make("fold"),
  order: EntryOrder.make(10),
  author: { _tag: "bot", botId: scout.id },
  createdAt: at("2026-11-20T10:00:05Z"),
  turnStartedAt: started,
  stepCount: 3,
  apps: [],
  work: turn,
  status: !ended
    ? { _tag: "running" }
    : {
        _tag: "finished",
        finishedAt: at("2026-11-20T10:02:00Z"),
        ending: "completed",
      },
});

/** Scout after its reply: its turn is over, whatever its little ones still do. */
const resting = { ...scout, state: { _tag: "idle" } } as const;

const row = (turn: TurnWork, live: boolean, ended = !live) =>
  renderTestMarkup(
    <RosterProvider
      roster={[
        {
          _tag: "bot",
          bot: live ? scout : resting,
          lastEntry: null,
          lastActivityAt: null,
          unread: false,
        },
      ]}
      engine={null}
    >
      <WorkFold
        fold={fold(turn, live, ended)}
        live={live ? { bot: scout, lastEntry: null } : null}
        steps={null}
        onOpenChange={() => {}}
        onOpenImage={() => {}}
      />
    </RosterProvider>,
  );

describe("a turn's row", () => {
  it("shows a running turn's plan step by step, and a line for each little one at work", () => {
    const html = row(work, true);
    expect(html).toContain("Read the brief");
    expect(html).toContain("Compare the vendors");
    expect(html).toContain("Checking prices");
    expect(html).toContain("Looking into support");
    // One that ended before it was seen is never drawn, and the ones not listed are counted.
    expect(html).not.toContain("Reading reviews");
    expect(html).toContain("+3 more");
  });

  it("keeps the little ones an ended turn handed off under the bot's face, still working", () => {
    const html = row(work, false);
    // The plan folds into its line as the turn ends; the row stays with the bot.
    expect(html).toContain("Plan, 1 of 2 done");
    expect(html).toContain("Working");
    expect(html).not.toContain("Worked");
    expect(html).toContain("Checking prices");
    expect(html).toContain("Looking into support");
    expect(html).toContain("+3 more");
  });

  it("keeps the family when the bot's state tells of the turn's end before its fold does", () => {
    const html = row(work, false, false);
    expect(html).toContain("Working");
    expect(html).toContain("Checking prices");
  });

  it("folds an ended turn into its line once none of its little ones works", () => {
    const html = row(
      {
        plan: work.plan,
        littleOnes: {
          ones: work.littleOnes.ones.map((one) => ({
            ...one,
            status: "done",
            finishedAt: at("2026-11-20T10:03:00Z"),
          })),
          working: 0,
          total: 6,
        },
      },
      false,
    );
    // Under the reply, a quiet way into the steps, with no count.
    expect(html).toContain("See what it did");
    expect(html).not.toContain("3 steps");
    expect(html).not.toContain("Checking prices");
  });

  it("does not draw a plan of one step as a plan, though its line says the step", () => {
    const html = row(
      {
        plan: { steps: [{ text: "Reply to the question", status: "running" }] },
        littleOnes: work.littleOnes,
      },
      true,
    );
    expect(html).not.toContain("plan-step");
    expect(html).toContain("Reply to the question");
    expect(html).toContain("Checking prices");
  });
});

describe("a browser batch's line", () => {
  const batch = (ran: BatchRan): WorkStep => ({
    id: WorkStepId.make("batch"),
    kind: "tool",
    tool: "browser",
    label: "Used the browser",
    status: "completed",
    startedAt: started,
    finishedAt: at("2026-11-20T10:01:00Z"),
    browser: {
      action: "batch",
      steps: [
        { action: "navigate", site: "shop.example" },
        { action: "click" },
        { action: "type" },
        { action: "press" },
      ],
      ran,
    },
  });
  const opened = (step: WorkStep) =>
    renderTestMarkup(
      <RosterProvider roster={[]} engine={null}>
        <WorkFold
          fold={fold({ plan: null, littleOnes: { ones: [], working: 0, total: 0 } }, false)}
          live={null}
          steps={[step]}
          defaultOpen
          onOpenChange={() => {}}
          onOpenImage={() => {}}
        />
      </RosterProvider>,
    );

  it("says what it did and where, and why it stopped short", () => {
    const failed = opened(batch({ done: 2, stopped: "failed" }));
    expect(failed).toContain("Used the browser");
    expect(failed).toContain("shop.example");
    expect(failed).toContain("didn’t work");
    expect(opened(batch({ done: 1, stopped: "person" }))).toContain(
      "stopped when you used the tab",
    );
  });

  it("says nothing of a stop when every step ran", () => {
    const html = opened(batch({ done: 4 }));
    expect(html).toContain("Used the browser");
    expect(html).not.toContain("didn’t work");
    expect(html).not.toContain("stopped");
  });
});
