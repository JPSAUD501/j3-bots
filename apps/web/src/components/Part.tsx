// SPDX-License-Identifier: AGPL-3.0-or-later
import { Boundary } from "@j3-bots/client-runtime/react/boundary";
import { ChevronLeftIcon, RefreshCwIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { tryAgain } from "../lib/startAgain";
import { Broke, useBrokeWords } from "./Broke";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { paneBar } from "./ui/paneBar";
import { Hint } from "./ui/tooltip";

/** In place of the roster's rail, too narrow for words. */
export function RailBroke({
  again,
  tried = false,
}: {
  readonly again: () => void;
  readonly tried?: boolean;
}) {
  const words = useBrokeWords();
  return (
    <div role="alert" className="flex flex-1 flex-col items-center py-2">
      <p className="sr-only">{words.sentence}</p>
      <Hint label={words.sentence}>
        <Button size="icon" aria-label={words.again} autoFocus={tried} onClick={again}>
          <Icon icon={RefreshCwIcon} />
        </Button>
      </Hint>
    </div>
  );
}

/** A part of the app that breaks on its own: the rest stays as it was, and usable. */
export function Part({
  children,
  about,
  over,
  id,
  room = "pane",
}: {
  readonly children: ReactNode;
  readonly about?: string | null | undefined;
  /** What stands over what broke: the way out that went with it, as a dialog's close button. */
  readonly over?: ReactNode;
  readonly id?: string;
  readonly room?: "pane" | "line" | "rail";
}) {
  return (
    <Boundary
      about={about}
      renderBroke={(draw, tried) => {
        const again = () => tryAgain(draw, "/");
        return (
          <>
            {over}
            {room === "rail" ? (
              <RailBroke again={again} tried={tried} />
            ) : (
              <Broke again={again} tried={tried} id={id} room={room} />
            )}
          </>
        );
      }}
    >
      {children}
    </Boundary>
  );
}

/**
 * The way out of a pane that broke, where its own bar had it: back, which is
 * a phone's alone, or closing it.
 */
export function LeaveBar({
  back = false,
  label,
  onLeave,
}: {
  readonly back?: boolean;
  readonly label: string;
  readonly onLeave: () => void;
}) {
  return (
    <div className={cn(paneBar, back && "@tablet:hidden")}>
      <Button
        variant={back ? "ghost" : "ghost-muted"}
        size="icon"
        className={back ? undefined : "ms-auto"}
        aria-label={label}
        onClick={onLeave}
      >
        <Icon icon={back ? ChevronLeftIcon : XIcon} />
      </Button>
    </div>
  );
}
