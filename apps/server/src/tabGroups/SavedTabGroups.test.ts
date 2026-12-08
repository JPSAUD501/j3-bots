// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { MAX_SAVED_TAB_GROUPS, type NewSavedTabGroup, SavedTabGroupId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestDomain from "../testing/domain.ts";
import { command } from "../testing/turns.ts";
import { SavedTabGroups } from "./SavedTabGroups.ts";

const group = (title: string, ...pages: ReadonlyArray<string>): NewSavedTabGroup => ({
  title,
  color: "tomato",
  tabs: pages.map((page) => ({ title: page, url: `https://${page}.example/` })),
});

/** The saved groups as a client is sent them now: each one's name and its tabs' names. */
const listed = Effect.gen(function* () {
  const first = yield* Stream.runHead((yield* SavedTabGroups).changes);
  const { groups } = Option.getOrThrow(first);
  return groups.map((each) => `${each.title}: ${each.tabs.map((tab) => tab.title).join(", ")}`);
});

const refusal = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(effect), (error) =>
    "reason" in error ? `${error._tag}:${String(error.reason)}` : error._tag,
  );

it.effect("keeps each group whole, last of them, until it is changed or forgotten", () =>
  Effect.gen(function* () {
    const saved = yield* SavedTabGroups;
    const trip = yield* saved.save({ commandId: command(), group: group("Trip", "flights") });
    yield* saved.save({ commandId: command(), group: group("Work", "mail", "docs") });
    assert.deepStrictEqual(yield* listed, ["Trip: flights", "Work: mail, docs"]);

    // The open group's tabs change: the saved one becomes what it is now, in its place.
    const again = command();
    const changed = group("Lisbon", "flights", "hotels");
    yield* saved.update({ commandId: again, savedGroupId: trip.id, group: changed });
    // A retry of the same change applies it once.
    yield* saved.update({ commandId: again, savedGroupId: trip.id, group: changed });
    assert.deepStrictEqual(yield* listed, ["Lisbon: flights, hotels", "Work: mail, docs"]);

    yield* saved.remove({ commandId: command(), savedGroupId: trip.id });
    assert.deepStrictEqual(yield* listed, ["Work: mail, docs"]);
    // One saved after another was forgotten still goes last.
    yield* saved.save({ commandId: command(), group: group("Home", "bills") });
    assert.deepStrictEqual(yield* listed, ["Work: mail, docs", "Home: bills"]);
    assert.strictEqual(
      yield* refusal(saved.update({ commandId: command(), savedGroupId: trip.id, group: changed })),
      "NotFound",
    );
    assert.strictEqual(
      yield* refusal(
        saved.remove({ commandId: command(), savedGroupId: SavedTabGroupId.make("nowhere") }),
      ),
      "NotFound",
    );
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("refuses a group past as many as it keeps, and keeps the others", () =>
  Effect.gen(function* () {
    const saved = yield* SavedTabGroups;
    for (let index = 0; index < MAX_SAVED_TAB_GROUPS; index++) {
      yield* saved.save({ commandId: command(), group: group(`Group ${index}`, "page") });
    }
    assert.strictEqual(
      yield* refusal(saved.save({ commandId: command(), group: group("One more", "page") })),
      "Conflict:tab-groups-full",
    );
    assert.strictEqual((yield* listed).length, MAX_SAVED_TAB_GROUPS);
  }).pipe(Effect.provide(TestDomain.layer)),
);
