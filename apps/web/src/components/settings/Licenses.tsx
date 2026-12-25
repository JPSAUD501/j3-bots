// SPDX-License-Identifier: AGPL-3.0-or-later
import { type LicenseSection, readLicenses, SOURCE_CODE } from "@j3-bots/client-runtime/licenses";
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { useI18n } from "../../app/context";
import type { ShellIntents } from "../../shell/data";
import { FoldedText } from "../FoldedText";
import { Icon } from "../ui/icon";
import { SkeletonRows } from "../ui/skeleton";

/**
 * Settings → About → Licenses: J3 Bots' own license and those of the software
 * this copy of it holds, each closed until pressed, as its packaging wrote them.
 */
export function LicensesPage({ carried }: { readonly carried: ShellIntents["carriedLicenses"] }) {
  const { t } = useI18n();
  /** Undefined while they are read, null when this copy has none to show. */
  const [licenses, setLicenses] = useState<ReadonlyArray<LicenseSection> | null>();
  const load = useEffectEvent(
    () =>
      void carried()
        .then(readLicenses, () => null)
        .then(setLicenses),
  );
  useEffect(() => load(), []);
  return (
    <div className="flex flex-col gap-4">
      <a
        href={SOURCE_CODE}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-0.5 self-start text-xs underline underline-offset-2"
      >
        {t("licenses.source")}
        <Icon icon={ExternalLinkIcon} size="xs" />
      </a>
      {licenses === undefined && <SkeletonRows count={3} />}
      {licenses === null && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("licenses.none")}
        </p>
      )}
      {licenses != null && (
        <ul className="-mx-2 flex flex-col">
          {licenses.map(({ text, title }) => (
            <li key={title}>
              <FoldedText title={title} text={text} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
