// SPDX-License-Identifier: AGPL-3.0-or-later
import { hasSeveralSteps, type Routine, type RoutineStep } from "@j3-bots/contracts";
import { asksYou, trackCast, trackTrigger } from "@j3-bots/client-runtime/presentation";
import { routineLines } from "@j3-bots/client-runtime/wording";
import {
  CalendarClockIcon,
  CirclePauseIcon,
  EyeIcon,
  PlugZapIcon,
  WebhookIcon,
} from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { FaceOf } from "./avatar/FaceOf";
import { RoutineSentence } from "./RoutineTrack";
import { Switch } from "./ui/switch";

const rowAtRest = "flex w-full min-w-0 items-start gap-3 rounded-md px-2 py-2 text-start";
/** A row that opens something: it fills on hover and takes the row's press. */
const rowPress =
  "pressable pressable-row hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

/**
 * A routine: name, schedule in words, next run, last result, and a switch to
 * pause it. With `onOpen`, the rest of the row opens its recent runs.
 */
export function RoutineRow({
  routine,
  onToggle,
  onOpen,
}: {
  readonly routine: Routine;
  readonly onToggle: (enabled: boolean) => void;
  readonly onOpen?: () => void;
}) {
  const ctx = usePresentation();
  const { pluralParts, t } = ctx.i18n;
  const lines = routineLines(routine, ctx);
  // A routine with several steps reads back as its sentence, with who does it.
  const steps = hasSeveralSteps(routine.steps, routine.botId) ? routine.steps : null;
  const Icon = !routine.enabled
    ? CirclePauseIcon
    : routine.trigger._tag === "webhook"
      ? WebhookIcon
      : routine.trigger._tag === "event"
        ? PlugZapIcon
        : routine.trigger._tag === "page"
          ? EyeIcon
          : CalendarClockIcon;
  return (
    <li className="flex items-center gap-1">
      <Opens onOpen={onOpen} title={t("routine.runs.hint")}>
        <Icon
          aria-hidden
          className={cn(
            "mt-0.5 size-4 shrink-0",
            routine.enabled ? "text-success" : "text-muted-foreground",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          {steps === null ? (
            <>
              <span className="truncate text-sm font-medium">{routine.name}</span>
              <span
                className={cn("text-xs text-muted-foreground", lines.expression && "font-mono")}
              >
                {lines.schedule}
              </span>
            </>
          ) : (
            <>
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate text-sm font-medium">{routine.name}</span>
                <RoutineCast steps={steps} />
              </span>
              <RoutineSentence
                trigger={trackTrigger(routine.trigger, routine.connectorName ?? null)}
                steps={steps}
                className="line-clamp-2 text-xs text-muted-foreground"
              />
            </>
          )}
          {lines.status && (
            <span
              className={cn(
                "text-2xs",
                lines.status.blocked ? "text-blocked" : "text-muted-foreground",
              )}
            >
              {lines.status.text}
            </span>
          )}
          {lines.lastRun && (
            // Only what went wrong is drawn in the blocked color; the run count stays quiet.
            <span className="text-2xs text-muted-foreground">
              {pluralParts<"routine.lastRunWithCount", ReactElement>(
                "routine.lastRunWithCount",
                routine.runCount,
                {
                  lastRun: (
                    <span key="lastRun" className={cn(lines.lastRun.failed && "text-blocked")}>
                      {lines.lastRun.text}
                    </span>
                  ),
                },
              )}
            </span>
          )}
        </span>
      </Opens>
      <span className="shrink-0 pe-2">
        <Switch checked={routine.enabled} onCheckedChange={onToggle} aria-label={routine.name} />
      </span>
    </li>
  );
}

/** Who does a routine's steps, as small faces, and an amber dot when it stops for the operator's yes. */
/** The row's body: a button that opens the routine's runs, or, with nowhere to open, the same row at rest. */
function Opens({
  onOpen,
  title,
  children,
}: {
  readonly onOpen: (() => void) | undefined;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return onOpen === undefined ? (
    <div className={rowAtRest}>{children}</div>
  ) : (
    <button type="button" onClick={onOpen} title={title} className={cn(rowAtRest, rowPress)}>
      {children}
    </button>
  );
}

function RoutineCast({ steps }: { steps: ReadonlyArray<RoutineStep> }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center gap-0.5">
      {trackCast(steps).map((botId) => (
        <FaceOf key={botId} botId={botId} size={16} />
      ))}
      {asksYou(steps) && <span className="ms-0.5 size-1.5 rounded-pill bg-waiting" />}
    </span>
  );
}
