// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- a tool run by plain Node, outside any Effect program.
import * as NodeFS from "node:fs";
import * as Schema from "effect/Schema";

// What a run measured, as one JSON file: every sample of every metric, with
// its median and 90th percentile, and the machine and commit it ran on, so
// two runs, before a change and after it, can be compared.

const Unit = Schema.Literals(["ms", "B", "count"]);
type Unit = typeof Unit.Type;

const Metric = Schema.Struct({
  unit: Unit,
  median: Schema.Finite,
  p90: Schema.Finite,
  samples: Schema.Array(Schema.Finite),
});
type Metric = typeof Metric.Type;

export const Report = Schema.Struct({
  version: Schema.Literal(1),
  environment: Schema.Struct({
    commit: Schema.String,
    /** Uncommitted changes in the checkout when it ran. */
    dirty: Schema.Boolean,
    branch: Schema.String,
    date: Schema.String,
    cpu: Schema.String,
    cores: Schema.Int,
    memoryGiB: Schema.Finite,
    os: Schema.String,
    node: Schema.String,
    chromium: Schema.String,
  }),
  fixture: Schema.Struct({
    commit: Schema.String,
    bots: Schema.Int,
    rooms: Schema.Int,
    entries: Schema.Int,
  }),
  /** The runs of each profile that finished. */
  runs: Schema.Record(Schema.String, Schema.Int),
  metrics: Schema.Record(Schema.String, Metric),
});
export type Report = typeof Report.Type;

const decodeReport = Schema.decodeUnknownSync(Schema.fromJsonString(Report));
const encodeReport = Schema.encodeSync(Schema.fromJsonString(Report));

export const readReport = (file: string): Report => decodeReport(NodeFS.readFileSync(file, "utf8"));
export const writeReport = (file: string, report: Report) =>
  NodeFS.writeFileSync(file, `${encodeReport(report)}\n`);

const percentile = (sorted: ReadonlyArray<number>, fraction: number) => {
  if (sorted.length === 0) return 0;
  const at = (sorted.length - 1) * fraction;
  const low = sorted[Math.floor(at)] ?? 0;
  const high = sorted[Math.ceil(at)] ?? low;
  return low + (high - low) * (at - Math.floor(at));
};

/** Samples as a run gathers them; a metric that could not be measured this time is left out. */
export class Samples {
  readonly #metrics = new Map<string, { unit: Unit; samples: Array<number> }>();

  add(name: string, unit: Unit, value: number | null) {
    const metric = this.#metrics.get(name) ?? { unit, samples: [] };
    this.#metrics.set(name, metric);
    if (value !== null && Number.isFinite(value)) metric.samples.push(value);
  }

  summary(): Record<string, Metric> {
    const out: Record<string, Metric> = {};
    for (const [name, { unit, samples }] of this.#metrics) {
      if (samples.length === 0) continue;
      const sorted = samples.toSorted((a, b) => a - b);
      out[name] = {
        unit,
        median: percentile(sorted, 0.5),
        p90: percentile(sorted, 0.9),
        samples,
      };
    }
    return out;
  }
}

const show = (value: number, unit: Unit) =>
  unit === "ms"
    ? `${Math.round(value).toLocaleString("en-US")} ms`
    : unit === "B"
      ? value >= 10_240
        ? `${(value / 1024).toFixed(1)} KiB`
        : `${Math.round(value).toLocaleString("en-US")} B`
      : Math.round(value).toLocaleString("en-US");

/** A report's medians as a Markdown table. */
export const table = (report: Report) =>
  [
    `${report.environment.commit}${report.environment.dirty ? " (with changes)" : ""} on ${report.environment.cpu}, Node ${report.environment.node}, Chromium ${report.environment.chromium}`,
    "",
    "| Metric | Median | p90 | Samples |",
    "| --- | ---: | ---: | ---: |",
    ...Object.entries(report.metrics).map(
      ([name, metric]) =>
        `| ${name} | ${show(metric.median, metric.unit)} | ${show(metric.p90, metric.unit)} | ${metric.samples.length} |`,
    ),
  ].join("\n");

/** Two reports' medians side by side, as a Markdown table. */
export const compare = (before: Report, after: Report) => {
  const label = (report: Report) =>
    `${report.environment.commit.slice(0, 8)}${report.environment.dirty ? "+" : ""}`;
  const notes: Array<string> = [];
  if (before.environment.cpu !== after.environment.cpu)
    notes.push(
      `The two ran on different machines (${before.environment.cpu}; ${after.environment.cpu}): compare with care.`,
    );
  if (
    before.fixture.commit !== after.fixture.commit ||
    before.fixture.entries !== after.fixture.entries
  )
    notes.push("The two ran on different fixtures: compare with care.");
  const names = [
    ...Object.keys(before.metrics),
    ...Object.keys(after.metrics).filter((name) => !(name in before.metrics)),
  ];
  const rows = names.map((name) => {
    const was = before.metrics[name];
    const now = after.metrics[name];
    if (was === undefined || now === undefined)
      return `| ${name} | ${was === undefined ? "–" : show(was.median, was.unit)} | ${now === undefined ? "–" : show(now.median, now.unit)} | |`;
    const change = was.median === 0 ? 0 : ((now.median - was.median) / was.median) * 100;
    const sign = change > 0 ? "+" : "";
    return `| ${name} | ${show(was.median, was.unit)} | ${show(now.median, now.unit)} | ${sign}${change.toFixed(0)} % |`;
  });
  return [
    ...notes,
    ...(notes.length > 0 ? [""] : []),
    `| Metric (median) | Before ${label(before)} | After ${label(after)} | Change |`,
    "| --- | ---: | ---: | ---: |",
    ...rows,
  ].join("\n");
};
