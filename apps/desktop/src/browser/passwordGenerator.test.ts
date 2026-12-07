// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import { strongPassword, SUGGESTED_LENGTH } from "./passwordGenerator.ts";

describe("the strong password suggested for a new password field", () => {
  it("has every kind of character, none easily mistaken, at the length the field takes", () => {
    for (let round = 0; round < 200; round += 1) {
      const password = strongPassword(null);
      if (password === null) return assert.fail("no password for a field with no limit");
      assert.strictEqual(password.length, SUGGESTED_LENGTH);
      assert.match(password, /[a-z]/);
      assert.match(password, /[A-Z]/);
      assert.match(password, /[2-9]/);
      assert.match(password, /[-_.!]/);
      assert.notMatch(password, /[lIoO01]/);
    }
    assert.strictEqual(strongPassword(8)?.length, 8);
    assert.strictEqual(strongPassword(64)?.length, SUGGESTED_LENGTH);
    assert.isNull(strongPassword(3));
  });

  it("is a new one each time", () => {
    const made = new Set(Array.from({ length: 100 }, () => strongPassword(null)));
    assert.strictEqual(made.size, 100);
  });
});
