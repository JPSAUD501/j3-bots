// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import type {
  BrowserTask,
  BrowserTaskKind,
  BrowserTasks,
  DesktopBrowserCommand,
} from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import { useEffect, useId, useMemo, useState } from "react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { DialogHeader, dialogBackdrop, panelDialog } from "../../components/ui/dialog";
import { cn } from "../../lib/cn";
import type { DesktopBrowserBridge } from "../../live/desktop";

// The browser's task manager, as Chrome's: each process of the app, what runs
// in it, the memory it holds, the share of a core it takes and its process
// id, read again every second while it is open. A column's heading sorts by
// it. A process of tabs alone can be ended: its tabs close, as a page that
// crashed does.

/** How often the list is read again, as Chrome's refreshes. */
const REFRESH_MS = 1_000;

type Column = "task" | "memory" | "cpu" | "pid";

/** What a process of each kind is called: the browser's own, the GPU's, the app's windows'. */
const ONE: Record<"browser" | "gpu" | "app", KeyWith> = {
  browser: "desktopBrowser.tasks.browser",
  gpu: "desktopBrowser.tasks.gpu",
  app: "desktopBrowser.tasks.app",
};

type Named = Exclude<BrowserTaskKind, keyof typeof ONE>;

/** What runs in a process of each other kind, by its name, as Chrome's "Tab: …". */
const NAMED: Record<Named, KeyWith<"name">> = {
  tab: "desktopBrowser.tasks.tab",
  extension: "desktopBrowser.tasks.extension",
  utility: "desktopBrowser.tasks.utility",
  other: "desktopBrowser.tasks.process",
};

/** The same, for one whose pages have no name. */
const UNNAMED: Record<Named, KeyWith> = {
  tab: "desktopBrowser.tasks.unnamedTab",
  extension: "desktopBrowser.tasks.unnamedExtension",
  utility: "desktopBrowser.tasks.unnamedUtility",
  other: "desktopBrowser.tasks.unnamedProcess",
};

const COLUMNS: ReadonlyArray<{ readonly column: Column; readonly label: KeyWith }> = [
  { column: "task", label: "desktopBrowser.tasks.task" },
  { column: "memory", label: "desktopBrowser.tasks.memory" },
  { column: "cpu", label: "desktopBrowser.tasks.cpu" },
  { column: "pid", label: "desktopBrowser.tasks.pid" },
];

export function TaskManager({
  bridge,
  open,
  onOpen,
  command,
}: {
  readonly bridge: DesktopBrowserBridge;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t, locale } = useI18n();
  const titleId = useId();
  const [tasks, setTasks] = useState<BrowserTasks>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  // The column it is sorted by, and whether the largest comes first: as the app lists them at first.
  const [sort, setSort] = useState<{ readonly by: Column; readonly down: boolean } | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    const read = () =>
      void bridge.tasks().then((now) => {
        if (live && now !== null) setTasks(now);
      });
    read();
    const timer = setInterval(read, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge, open]);

  /** What runs in `task`, a line each. */
  const nameOf = (task: BrowserTask): ReadonlyArray<string> => {
    const { kind } = task;
    if (kind === "browser" || kind === "gpu" || kind === "app") return [t(ONE[kind])];
    return task.names.length === 0
      ? [t(UNNAMED[kind])]
      : task.names.map((name) => t(NAMED[kind], { name }));
  };
  const memory = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        style: "unit",
        unit: "megabyte",
        maximumFractionDigits: 1,
      }),
    [locale],
  );
  const share = useMemo(
    () => new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    [locale],
  );
  const shown =
    sort === null
      ? tasks
      : tasks.toSorted((a, b) => {
          const order =
            sort.by === "task"
              ? (nameOf(a)[0] ?? "").localeCompare(nameOf(b)[0] ?? "", locale)
              : sort.by === "memory"
                ? a.memory - b.memory
                : sort.by === "cpu"
                  ? a.cpu - b.cpu
                  : a.pid - b.pid;
          return sort.down ? -order : order;
        });
  const picked = tasks.find((task) => task.pid === chosen) ?? null;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        onOpen(next);
        if (!next) setChosen(null);
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogBackdrop} />
        <Dialog.Popup aria-labelledby={titleId} className={panelDialog({ size: "lg" })}>
          <DialogHeader
            titleId={titleId}
            title={t("desktopBrowser.tasks.title")}
            closeLabel={t("desktopBrowser.tasks.close")}
          />
          <div className="min-h-0 flex-1 overflow-y-auto">
            <table className="w-full table-fixed text-sm">
              <colgroup>
                <col />
                <col className="w-28" />
                <col className="w-16" />
                <col className="w-24" />
              </colgroup>
              <thead className="sticky top-0 bg-surface">
                <tr className="border-b border-border text-muted-foreground">
                  {COLUMNS.map(({ column, label }) => (
                    <th
                      key={column}
                      scope="col"
                      aria-sort={
                        sort?.by === column ? (sort.down ? "descending" : "ascending") : undefined
                      }
                      className={cn(
                        "p-0 font-normal",
                        column === "task" ? "text-start" : "text-end",
                      )}
                    >
                      <button
                        type="button"
                        className={cn(
                          "w-full px-3 py-2 hover:text-foreground",
                          column === "task" ? "text-start" : "text-end",
                          sort?.by === column && "text-foreground",
                        )}
                        onClick={() =>
                          setSort((now) =>
                            // Memory and CPU sort the largest first, as Chrome's do.
                            now?.by === column
                              ? { by: column, down: !now.down }
                              : { by: column, down: column === "memory" || column === "cpu" },
                          )
                        }
                      >
                        {t(label)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((task) => {
                  const names = nameOf(task);
                  const selected = task.pid === chosen;
                  return (
                    <tr
                      key={task.pid}
                      aria-selected={selected}
                      className={cn(
                        "border-b border-border last:border-b-0",
                        selected ? "bg-muted-strong" : "hover:bg-muted",
                      )}
                      onClick={() => setChosen(selected ? null : task.pid)}
                    >
                      <td className="p-0">
                        <button
                          type="button"
                          aria-pressed={selected}
                          className="flex w-full flex-col px-3 py-1.5 text-start"
                          onClick={(event) => {
                            event.stopPropagation();
                            setChosen(selected ? null : task.pid);
                          }}
                        >
                          {/* The pages' names are told once each, so each is its own key. */}
                          {names.map((name, index) => (
                            <span
                              key={name}
                              className={cn("truncate", index > 0 && "text-muted-foreground")}
                            >
                              {name}
                            </span>
                          ))}
                        </button>
                      </td>
                      <td className="px-3 py-1.5 text-end align-top tabular-nums">
                        {memory.format(task.memory / 1024)}
                      </td>
                      <td className="px-3 py-1.5 text-end align-top tabular-nums">
                        {share.format(task.cpu)}
                      </td>
                      <td className="px-3 py-1.5 text-end align-top tabular-nums">{task.pid}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <footer className="flex shrink-0 justify-end border-t border-border p-(--layout-overlay-padding)">
            <Button
              disabled={picked === null || !picked.endable}
              onClick={() => {
                if (picked === null) return;
                command({ _tag: "endProcess", pid: picked.pid });
                setChosen(null);
              }}
            >
              {t("desktopBrowser.tasks.end")}
            </Button>
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
