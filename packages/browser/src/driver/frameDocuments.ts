// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { Frame, JSHandle, Page } from "playwright-core";
import { hostErrorOf } from "./errors.ts";
import { ownDocument, showsStill } from "./pageScripts.ts";
import { parseTree } from "./treeNodes.ts";

/** How long a frame may take to say which document it shows: one that does not is taken to show another. */
const ANSWER_WITHIN = 1_000;

/** A frame's document, as last looked at. */
interface Shown {
  /** How many the frame showed before it. */
  readonly count: number;
  /** The document itself, which ends with it: none where the frame would not give it. */
  readonly mark: JSHandle | undefined;
  /** How many times the frame had navigated by then. */
  readonly navigations: number;
  /** It was asked for its document and has not answered, as one that has none yet does not. */
  readonly silent: boolean;
}

/**
 * Tells the documents of a page's frames apart. Playwright numbers a frame's elements from one
 * again in each document it shows, under the same prefix, so a ref in a frame names its element
 * only while the frame shows the document it was read in. A frame says it navigated also when
 * its script changes only its address, and which it was is asked of the document it showed: that
 * works for a frame in another process too, whose own events a desktop tab's session never gets.
 */
interface FrameDocuments {
  /** Which of `frame`'s documents it shows now, by how many came before it. */
  readonly of: (frame: Frame) => Effect.Effect<number>;
  /** The same of every frame but the page's own. */
  readonly now: Effect.Effect<ReadonlyMap<Frame, number>>;
  /** Whether a frame has still not said which document it shows, as one not loaded yet: a reading of the page waits for it in vain. */
  readonly silent: () => boolean;
  /** The frame behind each prefix `tree` gives the refs of what a frame holds, as `f2`: undefined for one not found. */
  readonly behind: (tree: string) => Effect.Effect<ReadonlyMap<string, Frame | undefined>>;
}

/** The prefix of a ref Playwright gave, as `f2` of `f2e5`: the page's own frame has one too, from its second document on. */
export const prefixOf = (ref: string): string => /^f\d+/.exec(ref)?.[0] ?? "";

export const makeFrameDocuments = (options: {
  readonly page: Page;
  /** Hears that a document of `frame` is gone, or the frame itself. */
  readonly gone: (frame: Frame) => void;
}): Effect.Effect<FrameDocuments, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { page, gone } = options;
    const navigations = new Map<Frame, number>();
    const shown = new Map<Frame, Shown>();
    /** A prefix is one frame's for as long as the frame is there. */
    const prefixes = new Map<string, Frame>();

    const onNavigated = (frame: Frame) => {
      if (frame !== page.mainFrame()) navigations.set(frame, (navigations.get(frame) ?? 0) + 1);
    };
    const onDetached = (frame: Frame) => {
      navigations.delete(frame);
      shown.delete(frame);
      for (const [prefix, of] of prefixes) if (of === frame) prefixes.delete(prefix);
      gone(frame);
    };
    page.on("framenavigated", onNavigated);
    page.on("framedetached", onDetached);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        page.off("framenavigated", onNavigated);
        page.off("framedetached", onDetached);
      }),
    );

    /** What a frame answers: undefined when it does not, or its document went meanwhile. */
    const asked = <A>(ask: () => Promise<A>): Effect.Effect<A | undefined> =>
      Effect.tryPromise({ try: ask, catch: hostErrorOf }).pipe(
        Effect.timeoutOrElse({ duration: ANSWER_WITHIN, orElse: () => Effect.undefined }),
        Effect.orElseSucceed(() => undefined),
      );

    const of = Effect.fnUntraced(function* (frame: Frame) {
      const known = shown.get(frame);
      // Read first: a navigation that comes while the frame is asked is asked about the next time.
      const at = navigations.get(frame) ?? 0;
      if (known?.navigations === at) return known.count;
      const mark = known?.mark;
      if (known !== undefined && mark !== undefined) {
        if ((yield* asked(() => mark.evaluate(showsStill))) === true) {
          shown.set(frame, { ...known, navigations: at });
          return known.count;
        }
        void mark.dispose().catch(() => undefined);
      }
      let silent = true;
      const answer = frame.evaluateHandle(ownDocument).finally(() => (silent = false));
      const given = yield* asked(() => answer);
      const next: Shown = {
        count: known === undefined ? 0 : known.count + 1,
        mark: given,
        navigations: at,
        silent,
      };
      if (!frame.isDetached()) shown.set(frame, next);
      // A document that comes later is its first, or the one it was too busy to give.
      const answered = (late: JSHandle | undefined) => {
        if (shown.get(frame) === next) shown.set(frame, { ...next, mark: late, silent: false });
        else void late?.dispose().catch(() => undefined);
      };
      if (silent)
        void answer.then(answered, () => {
          answered(undefined);
        });
      if (known !== undefined) gone(frame);
      return next.count;
    });

    const now = Effect.suspend(() =>
      Effect.forEach(
        page.frames().filter((frame) => frame !== page.mainFrame()),
        (frame) => Effect.map(of(frame), (count) => [frame, count] as const),
        { concurrency: "unbounded" },
      ),
    ).pipe(Effect.map((each) => new Map(each)));

    const silent = () => [...shown.values()].some((frame) => frame.silent);

    const behind = Effect.fnUntraced(function* (tree: string) {
      const found = new Map<string, Frame | undefined>();
      if (!tree.includes("- iframe ")) return found;
      const { nodes } = parseTree(tree);
      yield* Effect.forEach(
        nodes.filter((node) => node.role === "iframe" && node.ref !== undefined),
        (holder) => {
          // The first ref under a frame's element is of what that frame holds itself.
          const inside = nodes
            .slice(holder.at + 1, holder.end)
            .find((node) => node.ref !== undefined);
          if (inside?.ref === undefined) return Effect.void;
          const prefix = prefixOf(inside.ref);
          const known = prefixes.get(prefix);
          return Effect.map(
            known !== undefined
              ? Effect.succeed(known)
              : asked(async () => {
                  const element = await page
                    .locator(`aria-ref=${holder.ref}`)
                    .elementHandle({ timeout: ANSWER_WITHIN });
                  const frame = await element?.contentFrame();
                  void element?.dispose().catch(() => undefined);
                  return frame ?? undefined;
                }),
            (frame) => {
              found.set(prefix, frame);
              if (frame !== undefined && !frame.isDetached()) prefixes.set(prefix, frame);
            },
          );
        },
        { concurrency: "unbounded", discard: true },
      );
      return found;
    });

    return { of, now, silent, behind };
  });
