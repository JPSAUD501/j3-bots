// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BookmarkId,
  type BrowserHostError,
  type LinkedBookmarkChange,
  LinkedBookmarkId,
  type LinkedBookmarks as BrowserBookmarks,
  type LinkedBookmarksEvent,
  type LinkedBookmarksWritten,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { transactional } from "../persistence/transaction.ts";
import { Bookmarks } from "./Bookmarks.ts";
import { type Pair, type PlanKey, type PlannedPair, planLinkedBookmarks } from "./linkedPlan.ts";

// A linked browser's bookmarks kept in step with J3 Bots' (decision 0171),
// for as long as its link lasts. Each time either side changes, the two are
// brought together from what they agreed on last (`linkedPlan.ts`): J3 Bots'
// side and the pairs in one transaction, then the browser's, then the pairs
// that needed it. A change that never reached the browser leaves its pair
// as it was, so it is tried again; one that reached it but was not answered
// leaves a node made twice, which the next pass takes for the same one. One
// browser is brought together at a time, so two linked browsers never act
// on a library the other is changing.

const PairRow = Schema.Struct({
  browser_id: LinkedBookmarkId,
  bookmark_id: BookmarkId,
  parent_id: BookmarkId,
  position: Schema.Number,
  title: Schema.String,
  url: Schema.NullOr(Schema.String),
});

/** What the sync asks of a linked browser. */
export interface BookmarksLink {
  /** The link's own id, which its pairs are kept under. */
  readonly link: string;
  readonly events: Stream.Stream<LinkedBookmarksEvent, BrowserHostError>;
  readonly write: (
    changes: ReadonlyArray<LinkedBookmarkChange>,
  ) => Effect.Effect<LinkedBookmarksWritten, BrowserHostError>;
}

export class LinkedBookmarks extends Context.Service<
  LinkedBookmarks,
  {
    /**
     * Keeps `link`'s bookmarks in step with the library until its events
     * end. While the person keeps them out (`off`), its pairs are forgotten:
     * turned on again, the two sides are brought together as the first time.
     */
    readonly sync: (link: BookmarksLink) => Effect.Effect<void>;
  }
>()("@j3-bots/server/bookmarks/LinkedBookmarks") {}

export const layer = Layer.effect(
  LinkedBookmarks,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const bookmarks = yield* Bookmarks;
    const oneAtATime = yield* Semaphore.make(1);

    const readPairs = SqlSchema.findAll({
      Request: Schema.String,
      Result: PairRow,
      execute: (link) => sql`
        SELECT browser_id, bookmark_id, parent_id, position, title, url
        FROM linked_bookmarks WHERE link = ${link}
      `,
    });
    const pairsOf = (link: string) =>
      readPairs(link).pipe(
        Effect.orDie,
        Effect.map((rows) =>
          rows.map((row): Pair => ({
            browserId: row.browser_id,
            bookmarkId: row.bookmark_id,
            agreed: {
              parent: row.parent_id,
              position: row.position,
              title: row.title,
              url: row.url,
            },
          })),
        ),
      );

    const drop = (link: string, browserId: string) =>
      sql`DELETE FROM linked_bookmarks WHERE link = ${link} AND browser_id = ${browserId}`.pipe(
        Effect.orDie,
      );
    const keep = (
      link: string,
      browserId: string,
      bookmarkId: BookmarkId,
      agreed: PlannedPair["agreed"],
      parent: BookmarkId,
    ) =>
      sql`
        INSERT INTO linked_bookmarks (link, browser_id, bookmark_id, parent_id, position, title, url)
        VALUES (
          ${link}, ${browserId}, ${bookmarkId}, ${parent}, ${agreed.position}, ${agreed.title},
          ${agreed.url}
        )
        ON CONFLICT (link, browser_id) DO UPDATE SET
          bookmark_id = excluded.bookmark_id, parent_id = excluded.parent_id,
          position = excluded.position, title = excluded.title, url = excluded.url
      `.pipe(Effect.orDie);

    /** A key's bookmark once J3 Bots' side is changed: one made has its new id. */
    const resolver = (made: ReadonlyMap<PlanKey, BookmarkId>) => (key: PlanKey) =>
      made.get(key) ?? (key.startsWith("browser:") ? undefined : BookmarkId.make(key));

    /** Brings `link`'s bookmarks, as the browser last told them, together with the library. */
    const bringTogether = Effect.fn("LinkedBookmarks.bringTogether")(function* (
      link: BookmarksLink,
      browser: BrowserBookmarks,
    ) {
      const { plan, resolve } = yield* bookmarks.linked((library) =>
        Effect.map(pairsOf(link.link), (pairs) => {
          const plan = planLinkedBookmarks({ browser, library: library.bookmarks, pairs });
          return {
            changes: plan.library,
            whenMade: Effect.fnUntraced(function* (made: ReadonlyMap<PlanKey, BookmarkId>) {
              const resolve = resolver(made);
              for (const gone of plan.dropped)
                if (!gone.pending) yield* drop(link.link, gone.browserId);
              for (const pair of plan.pairs) {
                const bookmarkId = resolve(pair.key);
                const parent = resolve(pair.agreed.parent);
                if (pair.pending || pair.browser._tag !== "id") continue;
                if (bookmarkId === undefined || parent === undefined) continue;
                yield* keep(link.link, pair.browser.id, bookmarkId, pair.agreed, parent);
              }
              return { plan, resolve };
            }),
          };
        }),
      );
      if (plan.browser.length === 0) return browser;
      const written = yield* link.write(plan.browser).pipe(
        Effect.tapError((error) =>
          Effect.logDebug("A linked browser's bookmarks could not be written", error),
        ),
        Effect.option,
      );
      if (written._tag === "None") return browser;
      const madeIn = new Map(written.value.made.map(({ ref, id }) => [ref, id]));
      yield* transactional(sql)(
        Effect.gen(function* () {
          for (const gone of plan.dropped) if (gone.pending) yield* drop(link.link, gone.browserId);
          for (const pair of plan.pairs) {
            if (!pair.pending) continue;
            const browserId =
              pair.browser._tag === "id" ? pair.browser.id : madeIn.get(pair.browser.ref);
            const bookmarkId = resolve(pair.key);
            const parent = resolve(pair.agreed.parent);
            if (browserId === undefined || bookmarkId === undefined || parent === undefined)
              continue;
            yield* keep(link.link, browserId, bookmarkId, pair.agreed, parent);
          }
        }),
      );
      return written.value.bookmarks;
    }, oneAtATime.withPermits(1));

    const sync = Effect.fn("LinkedBookmarks.sync")(function* (link: BookmarksLink) {
      /** The browser's bookmarks as it last told them, or `null` while they are off or unknown. */
      let latest: BrowserBookmarks | null = null;
      const nudges = yield* Queue.sliding<void>(1);
      const nudge = Queue.offer(nudges, undefined).pipe(Effect.asVoid);
      const forget = sql`DELETE FROM linked_bookmarks WHERE link = ${link.link}`.pipe(
        Effect.orDie,
        oneAtATime.withPermits(1),
      );

      // The library's changes, whoever made them: the first is the library as it is.
      yield* bookmarks.changes.pipe(
        Stream.runForEach(() => nudge),
        Effect.forkScoped,
      );
      yield* Effect.gen(function* () {
        yield* Queue.take(nudges);
        const browser = latest;
        if (browser === null) return;
        const after = yield* bringTogether(link, browser);
        // Unless the browser told newer meanwhile, what it holds after the write is the newest.
        if (latest === browser) latest = after;
      }).pipe(Effect.forever, Effect.forkScoped);

      yield* link.events.pipe(
        Stream.runForEach((event) => {
          if (event._tag === "off") {
            latest = null;
            return forget;
          }
          latest = event.bookmarks;
          return nudge;
        }),
        Effect.ignore,
      );
    }, Effect.scoped);

    return LinkedBookmarks.of({ sync });
  }),
);
