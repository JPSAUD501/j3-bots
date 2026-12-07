// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTask, BrowserTaskKind, BrowserTasks } from "@j3-bots/desktop-bridge";
import type { ProcessMetric } from "electron";

// The browser's task manager, as Chrome's: each process of the app, what runs
// in it, the memory it holds and the share of a core it takes. Chromium says
// what each process is (`app.getAppMetrics`); a renderer is named by the
// pages it runs, which the main process knows by their process id: the
// browser's tabs, the extensions' pages, the app's own windows. A process of
// tabs alone is one the person may end, as Chrome's End process does.

/** A page the app knows, in the renderer that runs it. */
export interface PageProcess {
  readonly pid: number;
  readonly kind: "tab" | "extension" | "app";
  /** A tab's title, an extension's name; empty for one of the app's own windows. */
  readonly name: string;
}

/** The order the task manager lists the kinds in before the person sorts it. */
const ORDER: ReadonlyArray<BrowserTaskKind> = [
  "browser",
  "gpu",
  "app",
  "tab",
  "extension",
  "utility",
  "other",
];

/** The most names a process lists, and the longest each, as the bridge carries them. */
const NAMES_MAX = 256;
const NAME_MAX = 1024;

/**
 * What a renderer is, by the pages in it: the app's if one of its windows is
 * there, an extension's if one of its pages is, else tabs'.
 */
const rendererKind = (pages: ReadonlyArray<PageProcess>): BrowserTaskKind => {
  if (pages.some((page) => page.kind === "app")) return "app";
  if (pages.some((page) => page.kind === "extension")) return "extension";
  return pages.length > 0 ? "tab" : "other";
};

/**
 * The task manager's rows: one for each process in `metrics`, named by the
 * `pages` that run in it, the browser's own first.
 */
export const tasksOf = (
  metrics: ReadonlyArray<
    Pick<ProcessMetric, "pid" | "type" | "name" | "serviceName" | "memory" | "cpu">
  >,
  pages: ReadonlyArray<PageProcess>,
): BrowserTasks => {
  const tasks = metrics.map((metric): BrowserTask => {
    const own = pages.filter((page) => page.pid === metric.pid);
    const kind: BrowserTaskKind =
      metric.type === "Browser"
        ? "browser"
        : metric.type === "GPU"
          ? "gpu"
          : metric.type === "Tab"
            ? rendererKind(own)
            : metric.type === "Utility"
              ? "utility"
              : "other";
    const service = metric.name ?? metric.serviceName ?? "";
    const names =
      metric.type === "Tab"
        ? [...new Set(own.flatMap((page) => (page.name === "" ? [] : [page.name])))]
        : service === "" || kind === "browser" || kind === "gpu"
          ? []
          : [service];
    return {
      pid: metric.pid,
      kind,
      // Told once each, cut to what the bridge carries.
      names: [...new Set(names.map((name) => name.slice(0, NAME_MAX)))].slice(0, NAMES_MAX),
      memory: Math.max(0, Math.round(metric.memory.workingSetSize)),
      cpu: Math.max(0, metric.cpu.percentCPUUsage),
      endable: kind === "tab",
    };
  });
  return tasks.toSorted(
    (a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.memory - a.memory,
  );
};
