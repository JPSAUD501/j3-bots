// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LittleOneHistoryState } from "@j3-bots/client-runtime";
import { littleOneState } from "@j3-bots/client-runtime/presentation";
import { littleOneText } from "@j3-bots/client-runtime/wording";
import type {
  Avatar,
  LittleOne,
  LittleOneHistory,
  LittleOneId,
  WorkImageId,
} from "@j3-bots/contracts";
import { ChevronLeftIcon, XIcon } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useEffectEvent, useRef } from "react";
import { useI18n } from "../app/context";
import { LiveMark } from "./LiveMark";
import { LittleOneRow, StillLittle } from "./LittleOneRow";
import { Button } from "./ui/button";
import { SkeletonRows } from "./ui/skeleton";
import { WorkStepRows } from "./WorkFold";
import { Icon } from "./ui/icon";

interface LittleOneSheetProps {
  /**
   * The little ones opened, as they were pressed: the first from the
   * conversation, each next one from the one before it. The last shows.
   */
  readonly stack: ReadonlyArray<LittleOne>;
  /** The look of the bot they belong to. */
  readonly avatar: Avatar;
  /** A little one's history as it last arrived; null before anything has. */
  readonly history: (id: LittleOneId) => LittleOneHistoryState | null;
  /** A little one's history is worth reading from `open` until `close`. */
  readonly follow: {
    readonly open: (id: LittleOneId) => void;
    readonly close: (id: LittleOneId) => void;
  };
  /** Opens one of the shown little one's own. */
  readonly onOpen: (one: LittleOne) => void;
  /** Goes back to the little one opened before. */
  readonly onBack: () => void;
  readonly onClose: () => void;
  readonly onOpenImage: (id: WorkImageId) => void;
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  readonly headingId?: string;
}

/**
 * What a bot's little one did, to read (decision 0140): what it was asked,
 * the steps it took, drawn as a turn's fold draws them, and what it found,
 * then the little ones it handed work to, each opening its own in place, with
 * the way back to the one before at the top. While it works, what it did
 * grows as it goes. Nothing is written to a little one: there is no composer,
 * and nothing to do but read and close.
 */
export function LittleOneSheet({
  stack,
  avatar,
  history,
  follow,
  onOpen,
  onBack,
  onClose,
  onOpenImage,
  headingRef,
  headingId,
}: LittleOneSheetProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const pressed = stack.at(-1);
  const before = stack.at(-2);
  const state = pressed === undefined ? null : history(pressed.id);
  // The little one as its history tells it now, or as it was pressed until that arrives.
  const one = state?.history?.one ?? pressed;
  // Focus follows the little one shown as another opens or the way back is taken; the shell
  // gives it to the heading as the sheet first opens.
  const shownId = pressed?.id;
  const opened = useRef(shownId);
  const focusHeading = useEffectEvent((id: LittleOneId | undefined) => {
    if (opened.current === id) return;
    opened.current = id;
    headingRef?.current?.focus();
  });
  useEffect(() => focusHeading(shownId), [shownId]);
  if (one === undefined) return null;
  const label = littleOneText(one, i18n);
  const standing = littleOneState(one);
  return (
    <div data-slot="little-one" className="flex h-full min-h-0 flex-col">
      {stack.map((each) => (
        <Follow key={each.id} id={each.id} follow={follow} />
      ))}
      <header className="window-row flex h-14 shrink-0 items-center gap-1 border-b border-border window-px-2">
        {before !== undefined && (
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            aria-label={t("littleOne.open", { label: littleOneText(before, i18n) })}
          >
            <Icon icon={ChevronLeftIcon} className="rtl:-scale-x-100" />
          </Button>
        )}
        <div className="flex min-w-0 flex-1 items-center gap-2.5 px-2">
          <StillLittle avatar={avatar} failed={standing === "failed"} size={20} />
          <div className="flex min-w-0 flex-col">
            <h2
              ref={headingRef}
              id={headingId}
              tabIndex={-1}
              className="truncate text-sm font-medium outline-none"
            >
              {label}
            </h2>
            {standing === "working" && (
              <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                <LiveMark />
                {t("littleOne.working")}
              </span>
            )}
            {standing === "failed" && (
              <span className="text-2xs text-blocked">{t("littleOnes.failed")}</span>
            )}
          </div>
        </div>
        <Button
          variant="ghost-muted"
          size="icon"
          className="shrink-0"
          onClick={onClose}
          aria-label={t("visual.close")}
        >
          <Icon icon={XIcon} />
        </Button>
      </header>
      {/* One per little one shown, so each opens at its top. */}
      <div
        key={one.id}
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 pt-4 pb-[max(--spacing(4),env(safe-area-inset-bottom))]"
      >
        {state?.stale === true && state.phase !== "loading" && (
          <p role="status" className="text-xs text-muted-foreground">
            {t("connection.reconnecting")}
          </p>
        )}
        {state?.phase === "not-found" ? (
          <p className="text-sm text-muted-foreground">{t("littleOne.cannotOpen")}</p>
        ) : state === null || state.history === null ? (
          <SkeletonRows count={3} />
        ) : (
          <Told
            history={state.history}
            working={standing === "working"}
            avatar={avatar}
            onOpen={onOpen}
            onOpenImage={onOpenImage}
          />
        )}
      </div>
    </div>
  );
}

/** Keeps a little one's history read while it is open in the sheet, the ones under it included. */
function Follow({
  id,
  follow,
}: {
  readonly id: LittleOneId;
  readonly follow: LittleOneSheetProps["follow"];
}) {
  const open = useEffectEvent((read: LittleOneId) => follow.open(read));
  const close = useEffectEvent((read: LittleOneId) => follow.close(read));
  useEffect(() => {
    open(id);
    return () => close(id);
  }, [id]);
  return null;
}

/** A little one's history: its task, what it did, what it found, and its own little ones. */
function Told({
  history,
  working,
  avatar,
  onOpen,
  onOpenImage,
}: {
  readonly history: LittleOneHistory;
  readonly working: boolean;
  readonly avatar: Avatar;
  readonly onOpen: (one: LittleOne) => void;
  readonly onOpenImage: (id: WorkImageId) => void;
}) {
  const { t, plural } = useI18n();
  return (
    <>
      <Part title={t("littleOne.task")}>
        {history.task === "" ? (
          <Quiet>{t("littleOne.noTask")}</Quiet>
        ) : (
          <p className="text-sm whitespace-pre-wrap wrap-break-word">{history.task}</p>
        )}
      </Part>
      <Part title={t("littleOne.did")}>
        {history.earlier > 0 && (
          <p className="text-xs text-muted-foreground">
            {plural("littleOne.earlier", history.earlier)}
          </p>
        )}
        {history.steps.length === 0 ? (
          <Quiet>{t("littleOne.noSteps")}</Quiet>
        ) : (
          <WorkStepRows steps={history.steps} working={working} onOpenImage={onOpenImage} />
        )}
      </Part>
      <Part title={t("littleOne.found")}>
        {history.found === null ? (
          <Quiet>{working ? t("littleOne.nothingYet") : t("littleOne.saidNothing")}</Quiet>
        ) : (
          <p className="text-sm whitespace-pre-wrap wrap-break-word">{history.found}</p>
        )}
      </Part>
      {history.ones.length > 0 && (
        <Part title={t("littleOne.ones")}>
          <ul className="flex flex-col">
            {history.ones.map((one) => (
              <LittleOneRow key={one.id} one={one} avatar={avatar} onOpen={onOpen} />
            ))}
          </ul>
        </Part>
      )}
    </>
  );
}

/** One part of the history under its quiet title. */
function Part({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** What stands in for a part with nothing in it. */
function Quiet({ children }: { readonly children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}
