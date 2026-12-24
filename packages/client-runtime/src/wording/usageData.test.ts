// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { context, plain } from "../../test/fixtures.ts";
import { sentEventLines } from "./usageData.ts";

const ctx = context("2026-11-20T02:30:00Z");

describe("sentEventLines", () => {
  it("lists an event of a newer server, and one it cannot read, beside those it knows", () => {
    const sent = (event: string) => ({
      uuid: `id-${event}`,
      event,
      timestamp: "2026-11-19T12:00:00.000Z",
      properties: { $ip: "0.0.0.0" },
    });
    const known = sent("turn.finished");
    const newer = sent("moon.landed");
    const lines = sentEventLines([JSON.stringify(known), JSON.stringify(newer), "{cut"], ctx);
    expect(lines.map(({ title, time }) => [title, time === null ? null : plain(time)])).toEqual([
      ["A bot finished working", "9:00 AM"],
      ["Something this app doesn’t know yet", "9:00 AM"],
      ["Something this app doesn’t know yet", null],
    ]);
    expect(lines.map(({ json }) => json)).toEqual([
      JSON.stringify(known, null, 2),
      JSON.stringify(newer, null, 2),
      "{cut",
    ]);
  });

  it("says how a bot's turn ended, and which requests a report is of", () => {
    const line = (event: string, properties: object) =>
      sentEventLines(
        [JSON.stringify({ uuid: "id", event, timestamp: "2026-11-19T12:00:00.000Z", properties })],
        ctx,
      )[0]?.title;
    expect([
      line("turn.finished", { outcome: "completed" }),
      line("turn.finished", { outcome: "stopped" }),
      line("turn.finished", { outcome: "failed" }),
      line("rpc.timed", { request: null }),
      line("rpc.timed", { request: "message.send" }),
    ]).toEqual([
      "A bot finished working",
      "A bot was stopped while it worked",
      "A bot couldn’t finish its work",
      "How fast the server answered",
      "How fast the server answered: message.send",
    ]);
  });
});
