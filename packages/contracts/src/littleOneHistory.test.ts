// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { LittleOne } from "./work.ts";

describe("a little one whose history opens, across versions", () => {
  /** A little one as a client from before `opens` decodes it, off the socket's JSON. */
  const Before = Schema.toCodecJson(LittleOne.mapFields(({ opens: _, ...fields }) => fields));
  const Now = Schema.toCodecJson(LittleOne);
  const one = {
    id: "e-one",
    label: "Check the bakery's orders",
    status: "done",
    startedAt: "2026-11-30T10:00:00.000Z",
    finishedAt: "2026-11-30T10:02:00.000Z",
  };

  it("reads as an ordinary little one to an older client", () => {
    const sent = Schema.encodeSync(Now)(Schema.decodeSync(Now)({ ...one, opens: true }));
    assert.deepStrictEqual(Schema.encodeSync(Before)(Schema.decodeSync(Before)(sent)), one);
  });

  it("reads an older server's little one as one whose history does not open", () => {
    const older = Schema.encodeSync(Before)(Schema.decodeSync(Before)(one));
    assert.isUndefined(Schema.decodeSync(Now)(older).opens);
  });
});
