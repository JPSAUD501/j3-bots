// SPDX-License-Identifier: AGPL-3.0-or-later
import { useI18n } from "../../../app/context";
import { type FolderChoice, rootName } from "./library";

/** The folders a bookmark can go to, as the options of a list: each indented by how deep it lies. */
export function FolderOptions({ choices }: { readonly choices: ReadonlyArray<FolderChoice> }) {
  const { t } = useI18n();
  return choices.map((choice) => {
    const root = rootName(choice.id);
    const name = choice.folder?.title ?? (root === null ? choice.id : t(root));
    return (
      <option key={choice.id} value={choice.id}>
        {`${" ".repeat(choice.depth)}${name}`}
      </option>
    );
  });
}
