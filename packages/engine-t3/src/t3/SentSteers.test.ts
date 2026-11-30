// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { SessionId } from "../ids.ts";
import { makeSentSteers } from "./SentSteers.ts";

const session = SessionId.make("session-1");
const other = SessionId.make("session-2");

describe("SentSteers", () => {
  it("holds a run's end while its steer has no answer, at any sequence", () => {
    const steers = makeSentSteers();
    steers.send(session, "run-1");
    assert.deepStrictEqual([...steers.held(session, 1_000)], ["run-1"]);
    assert.deepStrictEqual([...steers.held(other, 1_000)], []);
  });

  it("holds it for a stream behind the sequence the steer was applied through", () => {
    const steers = makeSentSteers();
    steers.send(session, "run-1")(30);
    assert.deepStrictEqual([...steers.held(session, 29)], ["run-1"]);
    assert.deepStrictEqual([...steers.held(session, 30)], []);
  });

  it("lets the end go once nothing of the steer is known to apply", () => {
    const steers = makeSentSteers();
    const answer = steers.send(session, "run-1");
    steers.send(session, "run-2");
    answer(null);
    assert.deepStrictEqual([...steers.held(session, 0)], ["run-2"]);
  });

  it("holds nothing of a forgotten session", () => {
    const steers = makeSentSteers();
    steers.send(session, "run-1");
    steers.forget(session);
    assert.deepStrictEqual([...steers.held(session, 0)], []);
  });
});
