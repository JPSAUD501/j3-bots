// SPDX-License-Identifier: AGPL-3.0-or-later
import { LockIcon } from "lucide-react";
import { Icon } from "./ui/icon";

/**
 * Where the composer would be, in a conversation the operator reads and
 * writes nothing in: two bots' messages, or a room of bots only. It stands in
 * the composer's place, so it takes the composer's room and adds none.
 */
export function ReadOnlyMark({ label }: { readonly label: string }) {
  return (
    <div className="flex justify-center">
      <p className="inline-flex items-center gap-1.5 rounded-pill border border-border bg-surface px-3 py-2 text-xs text-muted-foreground">
        <Icon icon={LockIcon} size="sm" />
        {label}
      </p>
    </div>
  );
}
