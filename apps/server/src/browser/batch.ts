// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BatchRan,
  type BotId,
  type BrowserActDid,
  type BrowserAction,
  type BrowserBatchPage,
  type BrowserBatchResult,
  type BrowserPageState,
  type BrowserTabRef,
  DEFAULT_BROWSER_TIMEOUT_MS,
} from "@j3-bots/contracts";
import { BATCH_NOTES, BROWSER_NOTES, type BrowserToolInput } from "@j3-bots/prompts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { BrowserToolRefused, BrowserTools } from "./Browser.ts";

/** One step of a batch, its arguments checked as its own tool checks them. */
export type BatchPlanStep = { readonly snapshot: boolean } & (
  | {
      readonly _tag: "navigate";
      readonly input: Omit<BrowserToolInput<"browser_navigate">, "tab">;
    }
  | { readonly _tag: "act"; readonly action: BrowserAction }
  | { readonly _tag: "wait"; readonly input: Omit<BrowserToolInput<"browser_wait_for">, "tab"> }
  | { readonly _tag: "dialog"; readonly input: Omit<BrowserToolInput<"browser_dialog">, "tab"> }
);

/** The tools a batch's steps go through, and the read of the page after. */
export type BatchTools = Pick<BrowserTools, "navigate" | "act" | "waitFor" | "dialog" | "snapshot">;

/** The tab a batch runs on, found once before its first step. */
export interface BatchTab {
  readonly ref: BrowserTabRef;
  /** The person holds the tab now: their input took it, or they asked the bots to wait. */
  readonly personHolds: Effect.Effect<boolean>;
  /** The page of `ref`, this tab or one its page opened, as the server knows it, without asking its host. */
  readonly page: (ref: BrowserTabRef) => Effect.Effect<BrowserPageState>;
  /**
   * The tab this one's page opened that no step's result told of, as one that came after its
   * step: the bot's current tab then. Null for none, and again once it was asked.
   */
  readonly opened: Effect.Effect<BrowserTabRef | null>;
}

/**
 * What a batch did: its result as the bot reads it, how far it got, and what
 * each of its actions that ran did, by the step's number from 1, for its
 * step in the conversation.
 */
export interface BatchDone {
  readonly result: BrowserBatchResult;
  readonly ran: BatchRan;
  readonly acts: ReadonlyArray<{ readonly step: number; readonly did: BrowserActDid }>;
}

/** Why a batch stops short, as its server says it. */
type BatchStopped = Exclude<NonNullable<BatchRan["stopped"]>, "unknown">;

/** The least time a step starts with: less, and the batch stops before it. */
const LEAST_FOR_A_STEP = Duration.seconds(2);

/** A step's own wait, held to what the batch has left. */
const within = (given: number | undefined, left: number) =>
  Math.max(1, Math.min(given ?? DEFAULT_BROWSER_TIMEOUT_MS, left));

/** An action with its own wait held to `left`; a key or a scroll has none. */
const actionWithin = (action: BrowserAction, left: number): BrowserAction => {
  switch (action.action) {
    case "press":
    case "scroll":
      return action;
    default:
      return { ...action, timeoutMs: within(action.timeoutMs, left) };
  }
};

/** What a step is called in its line: its action, as the conversation names it too. */
const nameOf = (step: BatchPlanStep): string => {
  switch (step._tag) {
    case "navigate":
      return step.input.go ?? "navigate";
    case "act":
      return step.action.action;
    case "wait":
    case "dialog":
      return step._tag;
  }
};

/** The page in a step's line: where it is, and what keeps it from the bot. */
const pageLine = (page: BrowserPageState): string => {
  const at = page.title === "" ? page.url : `${page.url} (${page.title})`;
  const failed =
    page.loadError === null ? "" : `, which did not load: ${page.loadError.description}`;
  const dialog = page.dialog === null ? "" : `; a ${page.dialog.kind} dialog waits`;
  return `at ${at}${failed}${dialog}`;
};

/** A snapshot result as a batch carries it: no picture, no notice. */
const batchPage = <P extends BrowserBatchPage>({
  tab,
  url,
  title,
  loading,
  loadError,
  dialog,
  tree,
  truncated,
  viewport,
}: P): BrowserBatchPage => ({
  tab,
  url,
  title,
  loading,
  loadError,
  dialog,
  ...(tree === undefined ? {} : { tree }),
  ...(truncated === undefined ? {} : { truncated }),
  ...(viewport === undefined ? {} : { viewport }),
});

/**
 * Runs `steps` in order on `tab` as `botId`'s, each through the tool it
 * stands for, so it waits for the tab and holds the bot's lease as that tool
 * does. Stops at the first step that fails, before a step while the person
 * holds the tab, before a step once `end` (a time in milliseconds) is near,
 * and once the page opened a new tab, whichever step it came of, since the
 * steps left were planned for one page; nothing after runs. Then reads the page
 * once, the new tab's when there is one: the bot's work goes on there.
 */
export const runBatch = Effect.fnUntraced(function* (
  tools: BatchTools,
  botId: BotId,
  tab: BatchTab,
  steps: ReadonlyArray<BatchPlanStep>,
  end: number,
) {
  const lines: Array<string> = [];
  const snapshots: Array<BrowserBatchPage & { readonly after: number }> = [];
  const notices = new Set<string>();
  const acts: Array<{ readonly step: number; readonly did: BrowserActDid }> = [];
  let stop: { readonly why: BatchStopped; readonly text: string } | undefined;
  let done = 0;
  const noticed = <A extends { readonly notice?: string }>(value: A): A => {
    if (value.notice !== undefined) notices.add(value.notice);
    return value;
  };
  /** The tab the page opened, and whether it asked for a window no tab has come of. */
  let opened: BrowserTabRef | null = null;
  let opening = false;
  const stepOpened = (done: {
    readonly opened?: { readonly tab: BrowserTabRef };
    readonly opening?: true;
  }) => {
    opened = done.opened?.tab ?? null;
    opening = done.opening === true;
  };
  const read = Effect.suspend(() => {
    const ref = opened ?? tab.ref;
    return tools.snapshot(botId, { tab: ref }).pipe(
      Effect.map((snapshot) => batchPage(noticed(snapshot))),
      Effect.catchTag("BrowserToolRefused", (refused) =>
        Effect.map(tab.page(ref), (page): BrowserBatchPage => ({ ...page, unread: refused.text })),
      ),
    );
  });

  for (const [i, step] of steps.entries()) {
    const n = i + 1;
    const name = nameOf(step);
    if (i > 0 && (yield* tab.personHolds)) {
      stop = {
        why: "person",
        text: BATCH_NOTES.stopped(n, steps.length, BROWSER_NOTES.personHolds),
      };
      break;
    }
    const left = end - (yield* Clock.currentTimeMillis);
    if (left < Duration.toMillis(LEAST_FOR_A_STEP)) {
      stop = { why: "time", text: BATCH_NOTES.stopped(n, steps.length, BATCH_NOTES.outOfTime) };
      break;
    }
    const run: Effect.Effect<string, BrowserToolRefused> = (() => {
      switch (step._tag) {
        case "navigate":
          return Effect.map(
            tools.navigate(botId, {
              ...step.input,
              tab: tab.ref,
              timeoutMs: within(step.input.timeoutMs, left),
            }),
            (page) => pageLine(noticed(page)),
          );
        case "act":
          return Effect.map(tools.act(botId, tab.ref, actionWithin(step.action, left)), (done) => {
            const { selected, did } = noticed(done);
            stepOpened(done);
            if (did !== undefined) acts.push({ step: n, did });
            return selected === undefined ? "done" : `selected ${selected.join(", ") || "nothing"}`;
          });
        case "wait":
          return tools
            .waitFor(botId, {
              ...step.input,
              tab: tab.ref,
              timeoutMs: within(step.input.timeoutMs, left),
            })
            .pipe(Effect.map(noticed), Effect.as("done"));
        case "dialog":
          return Effect.map(tools.dialog(botId, { ...step.input, tab: tab.ref }), (page) => {
            stepOpened(page);
            return pageLine(noticed(page));
          });
      }
    })();
    const ran = yield* run.pipe(Effect.timeoutOption(Duration.millis(left)), Effect.result);
    // Of any step, also one that failed: the page the bot planned it for may be behind the new tab.
    opened ??= yield* tab.opened;
    if (Result.isFailure(ran)) {
      // The person kept the step from running; anything else is the step's own failure.
      if (yield* tab.personHolds) {
        stop = { why: "person", text: BATCH_NOTES.stopped(n, steps.length, ran.failure.text) };
        break;
      }
      lines.push(`${n}. ${name}: failed. ${ran.failure.text}`);
      stop = { why: "failed", text: BATCH_NOTES.failed(n, steps.length) };
      break;
    }
    if (Option.isNone(ran.success)) {
      lines.push(`${n}. ${name}: did not finish in time.`);
      stop = { why: "time", text: BATCH_NOTES.unfinished(n, steps.length) };
      break;
    }
    lines.push(`${n}. ${name}: ${ran.success.value}`);
    done = n;
    if (step.snapshot) {
      snapshots.push({ after: n, ...(yield* read) });
      // One that came while the page was read: the next step is not run on the page before it.
      opened ??= yield* tab.opened;
    }
    if (opened !== null || opening) {
      const text = (opened === null ? BATCH_NOTES.openingTab : BATCH_NOTES.openedTab)(
        n,
        steps.length,
      );
      if (n < steps.length) stop = { why: "new-tab", text };
      else notices.add(text);
      break;
    }
  }

  // One that stopped for another reason says of the new tab beside it.
  if (opened !== null && stop !== undefined && stop.why !== "new-tab")
    notices.add(BATCH_NOTES.newTab);
  const page = yield* read;
  const result: BrowserBatchResult = {
    steps: lines,
    ...(stop === undefined ? {} : { stopped: stop.text }),
    ...(snapshots.length === 0 ? {} : { snapshots }),
    page,
    ...(notices.size === 0 ? {} : { notice: [...notices].join(" ") }),
  };
  return {
    result,
    ran: stop === undefined ? { done } : { done, stopped: stop.why },
    acts,
  } satisfies BatchDone;
});
