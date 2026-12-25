// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BatchRan,
  type BrowserActDid,
  type BrowserActOutcome,
  type BrowserAction,
  type BrowserBatchResult,
  type BrowserPageAfter,
  type BrowserPageState,
  type BrowserTabRef,
  DEFAULT_BROWSER_TIMEOUT_MS,
} from "@j3-bots/contracts";
import { BATCH_NOTES, type BrowserToolInput } from "@j3-bots/prompts";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { BrowserToolRefused, BrowserTools, Noticed, Opened, PageReader } from "./Browser.ts";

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

/** What each step of a batch goes through, as its own tool does it, and the read of the page after. */
export interface BatchTools {
  readonly navigate: (
    reader: PageReader,
    input: BrowserToolInput<"browser_navigate">,
  ) => ReturnType<BrowserTools["navigate"]>;
  readonly waitFor: (
    reader: PageReader,
    input: BrowserToolInput<"browser_wait_for">,
  ) => ReturnType<BrowserTools["waitFor"]>;
  readonly act: (
    reader: PageReader,
    tab: BrowserTabRef,
    action: BrowserAction,
  ) => Effect.Effect<Noticed<Omit<BrowserActOutcome, "opened"> & Opened>, BrowserToolRefused>;
  readonly dialog: (
    reader: PageReader,
    input: BrowserToolInput<"browser_dialog">,
  ) => Effect.Effect<Noticed<BrowserPageState & Opened>, BrowserToolRefused>;
  /** The page once it is done with the steps so far, with what changed since the session last read it, or its tree. */
  readonly read: (
    reader: PageReader,
    tab: BrowserTabRef,
  ) => Effect.Effect<Noticed<BrowserPageAfter>, BrowserToolRefused>;
}

/** The tab a batch runs on, found once before its first step. */
export interface BatchTab {
  readonly ref: BrowserTabRef;
  /** The person holds the tab, or used it since the batch began: the steps left were planned before. */
  readonly personCame: Effect.Effect<boolean>;
  /**
   * The page of `ref`, this tab or one its page opened, as the server knows it, without asking its
   * host: this tab's once `ref` has closed.
   */
  readonly page: (ref: BrowserTabRef) => Effect.Effect<BrowserPageState>;
  /**
   * The tab this one's page opened since the batch began, whichever step it came of or after, its
   * page loaded or given time to: null for none, and for one that has closed.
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

/** What an action did, in its line: what a select has now, or how a scroll went. */
const didLine = ({ selected, scrolled }: Omit<BrowserActOutcome, "opened">): string => {
  if (selected !== undefined) return `selected ${selected.join(", ") || "nothing"}`;
  if (scrolled === undefined) return "done";
  if (!scrolled.moved) return scrolled.end ? "nothing moved: at the end" : "nothing moved";
  const what = scrolled.outer === true ? "scrolled what is around it" : "scrolled";
  return scrolled.end ? `${what} to the end` : what;
};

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
  const plain = page.notSecure === true ? ", over a connection that is not secure" : "";
  const dialog = page.dialog === null ? "" : `; a ${page.dialog.kind} dialog waits`;
  return `at ${at}${failed}${plain}${dialog}`;
};

/**
 * Runs `steps` in order on `tab` as `reader`'s bot's, each through the tool it
 * stands for, so it waits for the tab and holds the bot's lease as that tool
 * does. Stops at the first step that fails, before a step once the person used
 * the tab, before a step once `end` (a time in milliseconds) is near,
 * and once the page opened a new tab, whichever step it came of, since the
 * steps left were planned for one page; nothing after runs. Then reads the page
 * once, the new tab's while that is open: the bot's work goes on there.
 */
export const runBatch = Effect.fnUntraced(function* (
  tools: BatchTools,
  reader: PageReader,
  tab: BatchTab,
  steps: ReadonlyArray<BatchPlanStep>,
  end: number,
) {
  const lines: Array<string> = [];
  const snapshots: Array<BrowserPageAfter & { readonly after: number }> = [];
  /** What the batch says beside its page. Its steps say nothing: the server adds the tab's news. */
  let notice: string | undefined;
  const acts: Array<{ readonly step: number; readonly did: BrowserActDid }> = [];
  let stop: { readonly why: BatchStopped; readonly text: string } | undefined;
  let done = 0;
  /** The tab the page opened, and whether it asked for a window no tab has come of. */
  let opened: BrowserTabRef | null = null;
  let opening = false;
  /** The step the batch ended at for a new tab, or for a window no tab has come of. */
  let endedAt: number | undefined;
  const stepOpened = (done: {
    readonly opened?: { readonly tab: BrowserTabRef };
    readonly opening?: true;
  }) => {
    opened = done.opened?.tab ?? null;
    opening = done.opening === true;
  };
  const read = Effect.suspend(() => {
    const ref = opened ?? tab.ref;
    return tools.read(reader, ref).pipe(
      Effect.catchTag("BrowserToolRefused", (refused) =>
        Effect.map(tab.page(ref), (page): BrowserPageAfter => ({
          ...page,
          unread: refused.text,
        })),
      ),
    );
  });

  for (const [i, step] of steps.entries()) {
    const n = i + 1;
    const name = nameOf(step);
    if (i > 0 && (yield* tab.personCame)) {
      stop = { why: "person", text: BATCH_NOTES.stopped(n, steps.length, BATCH_NOTES.personCame) };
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
            tools.navigate(reader, {
              ...step.input,
              tab: tab.ref,
              timeoutMs: within(step.input.timeoutMs, left),
            }),
            pageLine,
          );
        case "act":
          return Effect.map(tools.act(reader, tab.ref, actionWithin(step.action, left)), (done) => {
            const { did } = done;
            stepOpened(done);
            if (did !== undefined) acts.push({ step: n, did });
            return didLine(done);
          });
        case "wait":
          return tools
            .waitFor(reader, {
              ...step.input,
              tab: tab.ref,
              timeoutMs: within(step.input.timeoutMs, left),
            })
            .pipe(Effect.as("done"));
        case "dialog":
          return Effect.map(tools.dialog(reader, { ...step.input, tab: tab.ref }), (page) => {
            stepOpened(page);
            return pageLine(page);
          });
      }
    })();
    const ran = yield* run.pipe(Effect.timeoutOption(Duration.millis(left)), Effect.result);
    // Of any step, also one that failed: the page the bot planned it for may be behind the new tab.
    opened ??= yield* tab.opened;
    if (Result.isFailure(ran)) {
      // The person kept the step from running; anything else is the step's own failure.
      if (ran.failure.person === true) {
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
    // The page of a step that asked for a window no tab has come of is the one read at the end.
    if (step.snapshot && (opened !== null || !opening)) {
      snapshots.push({ after: n, ...(yield* read) });
      // One that came while the page was read: the next step is not run on the page before it.
      opened ??= yield* tab.opened;
    }
    if (opened !== null || opening) {
      endedAt = n;
      break;
    }
  }

  let page = yield* read;
  // The window a step asked for may come while the page is read: the bot's work goes on in its tab.
  if (opening && endedAt !== undefined && opened === null) {
    opened = yield* tab.opened;
    if (opened !== null) {
      // The session has read the page before it now: what a later answer says changed there is since.
      snapshots.push({ after: endedAt, ...page });
      page = yield* read;
    }
  }
  // The new tab may close while it is read: the bot is then on the page before it again.
  const closed = opened !== null && (yield* tab.page(opened)).tab !== opened;
  if (closed) {
    opened = null;
    page = yield* read;
  }
  if (endedAt !== undefined) {
    const say = closed
      ? BATCH_NOTES.closedTab
      : opened === null
        ? BATCH_NOTES.openingTab
        : BATCH_NOTES.openedTab;
    const text = say(endedAt, steps.length);
    if (endedAt < steps.length) stop = { why: "new-tab", text };
    else notice = text;
  } else if (opened !== null) {
    // One that stopped for another reason says of the new tab beside it.
    notice = BATCH_NOTES.newTab;
  }
  const result: BrowserBatchResult = {
    steps: lines,
    ...(stop === undefined ? {} : { stopped: stop.text }),
    ...(snapshots.length === 0 ? {} : { snapshots }),
    page,
    ...(notice === undefined ? {} : { notice }),
  };
  return {
    result,
    ran: stop === undefined ? { done } : { done, stopped: stop.why },
    acts,
  } satisfies BatchDone;
});
