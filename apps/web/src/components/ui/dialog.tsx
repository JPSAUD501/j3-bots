// SPDX-License-Identifier: AGPL-3.0-or-later
// The anatomy of everything that floats over the interface and asks for it,
// shared so every dialog and sheet is built, sized and moves alike
// (docs/design/design-language.md, Dialogs and sheets). Base UI marks a
// popup's first and last frames (`data-starting-style`, `data-ending-style`);
// the popup moves in on a spring and leaves on the quicker `out` ease, so a
// closed dialog never lingers. Reduced motion drops the moves (index.css).
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { createContext, type ComponentProps, type ReactNode, type RefObject, use } from "react";
import { cn } from "../../lib/cn";
import { Button } from "./button";
import { Icon } from "./icon";

/**
 * How wide a dialog grows, by what it holds: `sm` a question with its
 * answers, `md` a short form, `lg` a list or a longer form, `xl` a page read
 * or browsed in place. The widths are the design tokens' `dialogWidth`.
 */
export type DialogSize = "sm" | "md" | "lg" | "xl";

const widths: Record<DialogSize, string> = {
  sm: "max-w-(--layout-dialog-sm)",
  md: "max-w-(--layout-dialog-md)",
  lg: "max-w-(--layout-dialog-lg)",
  xl: "max-w-(--layout-dialog-xl)",
};
const tabletWidths: Record<DialogSize, string> = {
  sm: "tablet:max-w-(--layout-dialog-sm)",
  md: "tablet:max-w-(--layout-dialog-md)",
  lg: "tablet:max-w-(--layout-dialog-lg)",
  xl: "tablet:max-w-(--layout-dialog-xl)",
};

/** The scrim behind a dialog, fading in and out with it. */
export const dialogBackdrop =
  "fixed inset-0 z-40 bg-scrim transition-opacity duration-(--duration-slow) ease-out data-ending-style:opacity-0 data-starting-style:opacity-0";

/**
 * A short question or form, centered on every screen, as an alert is: it pops
 * in from slightly smaller and shrinks away. `alertPanel` gives it its width
 * and padding.
 */
export const alertDialog =
  "fixed inset-x-4 top-1/2 z-40 mx-auto flex max-h-[calc(100dvh-2*var(--layout-overlay-margin))] -translate-y-1/2 flex-col overflow-y-auto rounded-xl border border-border bg-surface text-foreground shadow-overlay outline-none transition-[opacity,scale] duration-(--duration-pop) ease-pop data-starting-style:scale-90 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-ending-style:duration-(--duration-state) data-ending-style:ease-out";

/**
 * An alert's panel at `size`: its title (`dialogTitle`), what it says
 * (`dialogDescription`) and its answers (`dialogActions`), 8 px apart inside
 * the overlay padding. It is as tall as what it holds and scrolls past the
 * window's height.
 */
export const alertPanel = (size: DialogSize = "sm") =>
  cn(alertDialog, widths[size], "gap-2 p-(--layout-overlay-padding)");

/** A dialog's title, in the display face. */
export const dialogTitle = "display-type text-lg text-foreground";

/** What a dialog says under its title. */
export const dialogDescription = "text-sm text-muted-foreground";

/**
 * A dialog's answers, at its end: the one that keeps things as they are
 * first, the one the dialog exists for last, at the trailing edge, as on
 * every desktop platform.
 */
export const dialogActions = "mt-3 flex flex-wrap items-center justify-end gap-2";

/**
 * A dialog with a header of its own, and a body that scrolls between it and
 * its footer, at `size`.
 *
 * - On a phone, `phone: "sheet"` rises from the bottom as a sheet only as
 *   tall as what it holds, up to `--layout-sheet-max-height`; `"page"` takes
 *   the whole screen, for what is read or edited at length. Either sinks back.
 * - From the tablet layout up it is a panel, centered, as tall as what it
 *   holds and `--layout-overlay-margin` clear of the window's top and bottom
 *   at most; `fill` keeps it at that height, for one whose pages change under
 *   the same header, so it does not jump as they do. It rises a little as it
 *   fades in.
 *
 * Either keeps clear of the desktop app's window controls.
 */
export const panelDialog = ({
  size,
  phone = "sheet",
  fill = false,
}: {
  readonly size: DialogSize;
  readonly phone?: "sheet" | "page";
  readonly fill?: boolean;
}) =>
  cn(
    "fixed z-40 flex flex-col text-foreground outline-none transition-[translate,scale,opacity] duration-(--duration-slide) ease-slide data-starting-style:translate-y-full data-ending-style:translate-y-full data-ending-style:duration-(--duration-state) data-ending-style:ease-out",
    phone === "page"
      ? "inset-0 bg-background pt-[max(env(safe-area-inset-top),var(--controls-height))] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
      : "inset-x-0 bottom-0 max-tablet:max-h-(--layout-sheet-max-height) rounded-t-sheet border-t border-border bg-surface pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] shadow-overlay",
    "tablet:inset-x-4 tablet:top-[max(var(--layout-overlay-margin),calc(var(--controls-height)+--spacing(3)))] tablet:bottom-(--layout-overlay-margin) tablet:mx-auto tablet:rounded-xl tablet:border tablet:border-border tablet:bg-surface tablet:p-0 tablet:shadow-overlay tablet:duration-(--duration-soft) tablet:ease-soft tablet:data-starting-style:translate-y-6 tablet:data-starting-style:scale-[0.98] tablet:data-starting-style:opacity-0 tablet:data-ending-style:translate-y-3 tablet:data-ending-style:opacity-0",
    !fill &&
      "tablet:my-auto tablet:h-fit tablet:max-h-[calc(100dvh-max(var(--layout-overlay-margin),calc(var(--controls-height)+--spacing(3)))-var(--layout-overlay-margin))]",
    tabletWidths[size],
  );

/**
 * Where dialogs open: the document's body, unless something gives them a
 * place of their own, as the gallery's frames do so an open dialog stays in
 * its frame.
 */
export const DialogContainer = createContext<RefObject<HTMLElement | null> | null>(null);

/** A dialog's portal: into its own `container`, else into `DialogContainer` when one is given. */
export function DialogPortal(props: ComponentProps<typeof Dialog.Portal>) {
  const container = use(DialogContainer);
  return <Dialog.Portal {...(container === null ? {} : { container })} {...props} />;
}

/** An alert dialog's portal, into `DialogContainer` when one is given. */
export function AlertDialogPortal(
  props: Omit<ComponentProps<typeof AlertDialog.Portal>, "container">,
) {
  const container = use(DialogContainer);
  return <AlertDialog.Portal {...props} {...(container === null ? {} : { container })} />;
}

/**
 * A panel dialog's header: what it is, and its close button at the trailing
 * edge, 48 px tall over a hairline. `start` stands before the title, as a
 * Back button does; `end` before the close button, as an action on what the
 * dialog shows does. Without `onClose` the close button is the dialog's own.
 */
export function DialogHeader({
  titleId,
  title,
  start,
  end,
  closeLabel,
  onClose,
}: {
  readonly titleId?: string;
  readonly title: ReactNode;
  readonly start?: ReactNode;
  readonly end?: ReactNode;
  readonly closeLabel: string;
  readonly onClose?: () => void;
}) {
  const close = (
    <Button variant="ghost-muted" size="icon-sm" aria-label={closeLabel} onClick={onClose}>
      <Icon icon={XIcon} />
    </Button>
  );
  return (
    <header className="flex h-(--layout-overlay-header) shrink-0 items-center gap-1 border-b border-border ps-(--layout-overlay-padding) pe-2.5 has-[>[data-start]]:ps-2">
      {start !== undefined && (
        <div data-start className="flex shrink-0 items-center">
          {start}
        </div>
      )}
      <h2 id={titleId} className="display-type min-w-0 flex-1 truncate text-lg">
        {title}
      </h2>
      {end}
      {onClose === undefined ? <Dialog.Close render={close} /> : close}
    </header>
  );
}

/**
 * A panel dialog's footer, under a hairline: a line of help over its answers,
 * when it has one, then the answers at the trailing edge (`dialogActions`).
 */
export function DialogFooter({ children }: { readonly children: ReactNode }) {
  return (
    <footer className="flex shrink-0 flex-col gap-2 border-t border-border px-(--layout-overlay-padding) py-3">
      {children}
    </footer>
  );
}

/** The answers of a `DialogFooter`. */
export const footerActions = "flex flex-wrap items-center justify-end gap-2";
