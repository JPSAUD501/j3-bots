// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The notes are written by a dying process, straight to the disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ClientReport } from "@j3-bots/client-runtime/errorReport";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { crashNotes } from "./notes.ts";

const ended: ClientReport = {
  event: "process.ended",
  properties: { process: "main-window", reason: "oom", ranFor: "1-24h", repeats: "0" },
};
const started: ClientReport = {
  event: "client.timed",
  properties: { measure: "start-app", ms: 810, cold: false },
};

describe("the notes of what went wrong", () => {
  let folder = "";
  beforeEach(() => {
    folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "j3-notes-"));
  });
  afterEach(() => NodeFS.rmSync(folder, { recursive: true, force: true }));

  it("tell the next run that this one started it, the app's folder not made yet", () => {
    const first = NodePath.join(folder, "new");
    expect(crashNotes(first, "1.0.0").startsAgain(5_000)).toBe(true);
    expect(crashNotes(first, "1.0.0").startedAgainAt()).toBe(5_000);
  });

  it("say when the next run will not know, so the app asks rather than starts for ever", () => {
    const file = NodePath.join(folder, "file");
    NodeFS.writeFileSync(file, "");
    expect(crashNotes(NodePath.join(file, "in"), "1.0.0").startsAgain(5_000)).toBe(false);
  });

  it("keep every place for what went wrong, however often the app starts unheard", () => {
    for (let run = 0; run < 6; run += 1) crashNotes(folder, "1.0.0").add(started);
    crashNotes(folder, "1.0.0").add(ended);
    const told: Array<ClientReport> = [];
    const now = crashNotes(folder, "1.0.0");
    now.add(started);
    now.tell((report) => told.push(report));
    expect(told).toEqual([ended, started]);
  });
});
