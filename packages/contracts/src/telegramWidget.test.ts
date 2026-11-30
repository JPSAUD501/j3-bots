// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { WidgetLink } from "./telegramWidget.ts";

const taken = (link: string) => Exit.isSuccess(Schema.decodeExit(WidgetLink)(link));

describe("a widget's link", () => {
  it("is an https address Telegram's openLink opens", () => {
    assert.isTrue(taken("https://example.com/flights?from=LIS"));
  });

  it("is refused where openLink refuses it: another scheme, a user, Telegram's own hosts and theirs, or too long", () => {
    for (const link of [
      "http://example.com/",
      "javascript:alert(1)",
      "example.com",
      "https://user:secret@example.com/",
      "https://t.me/somebot",
      "https://TELEGRAM.me/x",
      "https://telegram.dog/x",
      "https://www.t.me/x",
      `https://example.com/${"a".repeat(240)}`,
    ]) {
      assert.isFalse(taken(link), link);
    }
  });
});
