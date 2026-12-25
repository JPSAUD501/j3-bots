// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- A dying process writes synchronously, and refuses a link with O_NOFOLLOW.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { ClientTelemetryEvent } from "@j3-bots/contracts";
import type { ClientReport } from "@j3-bots/client-runtime/errorReport";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// What went wrong in the app, already reduced to what usage data may hold,
// kept in the app's folder until the main window's page takes it: the page
// alone knows whether usage data is on (apps/web/src/live/reports). With it,
// when the app last started again by itself. How long the app took to start
// is no trouble: it waits for the page in memory, and takes no errors' place.

const Kept = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    startedAgainAt: Schema.NullOr(Schema.Number),
    reports: Schema.Array(ClientTelemetryEvent),
  }),
);
const decodeKept = Schema.decodeUnknownOption(Kept);
const encodeKept = Schema.encodeSync(Kept);
const decodeReport = Schema.decodeUnknownOption(ClientTelemetryEvent);
const encodeReport = Schema.encodeSync(ClientTelemetryEvent);

/** The first say how it began. */
const MOST_KEPT = 5;
const FILE = "crashes.json";

export interface CrashNotes {
  /** When the app last started again by itself after an error, in ms since the epoch. */
  readonly startedAgainAt: () => number | null;
  /** Keeps that it does now, at `at`; whether the next run will know, which a full disk prevents. */
  readonly startsAgain: (at: number) => boolean;
  readonly add: (report: ClientReport) => void;
  /** Hands `page` those kept and each one added from now on; null keeps them. */
  readonly tell: (page: ((report: ClientReport) => void) | null) => void;
}

/** The notes in `folder` of the app at `version`: those of another are of files this one has not. */
export const crashNotes = (folder: string, version: string): CrashNotes => {
  const file = NodePath.join(folder, FILE);
  const read = () => {
    try {
      return Option.getOrNull(decodeKept(NodeFS.readFileSync(file, "utf8")));
    } catch {
      return null;
    }
  };
  const left = read();
  let startedAgainAt = left?.startedAgainAt ?? null;
  let reports = left?.version === version ? left.reports : [];
  let times: ReadonlyArray<ClientTelemetryEvent> = [];
  let page: ((report: ClientReport) => void) | null = null;

  const write = (): boolean => {
    try {
      if (startedAgainAt === null && reports.length === 0) {
        NodeFS.rmSync(file, { force: true });
        return true;
      }
      // Beside it, then in its place: a full disk leaves what was there.
      NodeFS.mkdirSync(folder, { recursive: true });
      const { O_WRONLY, O_CREAT, O_TRUNC, O_NOFOLLOW } = NodeFS.constants;
      const beside = `${file}.new`;
      const fd = NodeFS.openSync(beside, O_WRONLY | O_CREAT | O_TRUNC | (O_NOFOLLOW ?? 0), 0o600);
      try {
        NodeFS.writeFileSync(fd, encodeKept({ version, startedAgainAt, reports }));
      } finally {
        NodeFS.closeSync(fd);
      }
      NodeFS.renameSync(beside, file);
      return true;
    } catch (error) {
      console.error("Keeping what went wrong failed", error);
      return false;
    }
  };

  return {
    startedAgainAt: () => startedAgainAt,
    startsAgain: (at) => {
      startedAgainAt = at;
      return write();
    },
    add: (report) => {
      const decoded = decodeReport(report);
      if (Option.isNone(decoded)) return;
      if (page !== null) page(encodeReport(decoded.value));
      else if (decoded.value.event === "client.timed") times = [...times, decoded.value];
      else if (reports.length < MOST_KEPT) {
        reports = [...reports, decoded.value];
        write();
      }
    },
    tell: (next) => {
      page = next;
      if (next === null) return;
      const taken = [...reports, ...times];
      times = [];
      if (reports.length > 0) {
        reports = [];
        write();
      }
      for (const report of taken) next(encodeReport(report));
    },
  };
};
