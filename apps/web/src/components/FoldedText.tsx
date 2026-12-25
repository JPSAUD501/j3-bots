// SPDX-License-Identifier: AGPL-3.0-or-later
import { Collapsible } from "@base-ui/react/collapsible";
import { ChevronRightIcon } from "lucide-react";
import { Icon } from "./ui/icon";

/** A line that opens to a text shown as it is, such as what was sent or a license. */
export function FoldedText({
  title,
  note = null,
  text,
}: {
  readonly title: string;
  /** What stands at the line's end, such as when it was. */
  readonly note?: string | null;
  readonly text: string;
}) {
  return (
    <Collapsible.Root>
      <Collapsible.Trigger className="pressable pressable-row group flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted pointer-coarse:min-h-(--layout-touch-target)">
        <Icon
          icon={ChevronRightIcon}
          size="sm"
          className="text-muted-foreground transition-transform duration-(--duration-pop) ease-pop group-data-panel-open:rotate-90 motion-reduce:transition-none rtl:-scale-x-100"
        />
        <span className="min-w-0 flex-1 wrap-anywhere">{title}</span>
        {note !== null && <span className="shrink-0 text-xs text-muted-foreground">{note}</span>}
      </Collapsible.Trigger>
      <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-(--duration-slide) ease-slide data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-opacity">
        <pre className="mx-2 mt-1 mb-2 rounded-lg bg-muted p-3 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere">
          {text}
        </pre>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
