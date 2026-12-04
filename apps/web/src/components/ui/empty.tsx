// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { Icon, type IconGlyph } from "./icon";

/**
 * A state's mark above its heading, where the screen is about something that
 * went wrong or is gone rather than about the bots: an icon in a quiet disc.
 */
export function StateMark({ icon }: { readonly icon: IconGlyph }) {
  return (
    <span className="appear flex size-14 items-center justify-center rounded-pill bg-muted text-muted-foreground">
      <Icon icon={icon} size="xl" />
    </span>
  );
}

/** What stands over an empty state: a drawing in the quiet disc, or a picture of who it is about. */
type EmptyMark =
  | { readonly icon: IconGlyph; readonly picture?: never }
  | { readonly picture: ReactNode; readonly icon?: never };

/**
 * A pane or a screen with nothing in it yet, or nothing left: its mark (a
 * drawing in the quiet disc, or the bots it is about), a short title that
 * says what is empty, at most one sentence on what fills it, and at most one
 * thing to do about it, centred in the room the pane leaves. A part of a
 * page that has nothing to list says so with `EmptyLine` instead.
 */
export function EmptyState({
  title,
  body,
  action,
  ...mark
}: EmptyMark & {
  readonly title: string;
  readonly body?: ReactNode;
  /** The one thing to do about it, or a hint in its place. */
  readonly action?: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-5 py-10 text-center">
      {mark.icon === undefined ? mark.picture : <StateMark icon={mark.icon} />}
      <div className="flex max-w-xs flex-col gap-1">
        <h2 className="display-type text-xl text-balance">{title}</h2>
        {body !== undefined && <p className="text-sm text-pretty text-muted-foreground">{body}</p>}
      </div>
      {action}
    </div>
  );
}

/**
 * What a part of a page says when it has nothing to list (a group of
 * Settings or of the details, a list under a form): one quiet sentence where
 * its rows would start, with no mark and no title.
 */
export function EmptyLine({ children }: { readonly children: ReactNode }) {
  return <p className="text-sm text-pretty text-muted-foreground">{children}</p>;
}
