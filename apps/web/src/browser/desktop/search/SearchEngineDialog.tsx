// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import {
  MAX_ENGINE_KEYWORD_LENGTH,
  MAX_ENGINE_NAME_LENGTH,
  MAX_ENGINE_URL_LENGTH,
  type SearchEngine,
  type SearchEngineDraft,
  type SearchEngineProblem,
  searchEngineProblem,
} from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import { useId, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { alertPanel, dialogBackdrop, dialogTitle } from "../../../components/ui/dialog";
import { lineField } from "../../../components/ui/field";
import { useHeldWhileClosing } from "../../../lib/useHeldWhileClosing";

// The form for an engine of the person's own, as Chrome's "Add site search":
// its name, the shortcut typed in the address bar to search with it, and the
// address of its search, `%s` where the words go.

/** What the form is opened for. */
export type EngineAsk =
  | { readonly _tag: "add" }
  | { readonly _tag: "edit"; readonly engine: SearchEngine };

/** What the form says is wrong with each field. */
const PROBLEMS: Readonly<Record<SearchEngineProblem, KeyWith>> = {
  name: "desktopBrowser.search.problem.name",
  keyword: "desktopBrowser.search.problem.keyword",
  keywordTaken: "desktopBrowser.search.problem.keywordTaken",
  url: "desktopBrowser.search.problem.url",
};

export function SearchEngineDialog({
  engines,
  asked,
  onSave,
  onClose,
}: {
  readonly engines: ReadonlyArray<SearchEngine>;
  readonly asked: EngineAsk | null;
  readonly onSave: (draft: SearchEngineDraft) => void;
  readonly onClose: () => void;
}) {
  const titleId = useId();
  const { held, closed } = useHeldWhileClosing(asked);
  return (
    <Dialog.Root
      open={asked !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) closed();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogBackdrop} />
        <Dialog.Popup aria-labelledby={titleId} className={alertPanel("md")}>
          {held !== null && (
            <Form
              key={held.opening}
              engines={engines}
              asked={held.value}
              titleId={titleId}
              onSave={(draft) => {
                onSave(draft);
                onClose();
              }}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Form({
  engines,
  asked,
  titleId,
  onSave,
}: {
  readonly engines: ReadonlyArray<SearchEngine>;
  readonly asked: EngineAsk;
  readonly titleId: string;
  readonly onSave: (draft: SearchEngineDraft) => void;
}) {
  const { t } = useI18n();
  const editing = asked._tag === "edit" ? asked.engine : null;
  const [draft, setDraft] = useState<SearchEngineDraft>({
    id: editing?.id ?? null,
    name: editing?.name ?? "",
    keyword: editing?.keyword ?? "",
    url: editing?.url ?? "",
  });
  // A field says what is wrong with it once the person has left it, or tried to save.
  const [touched, setTouched] = useState<ReadonlySet<keyof SearchEngineDraft>>(new Set());
  const problem = searchEngineProblem(draft, engines);
  const field = (
    key: "name" | "keyword" | "url",
    label: KeyWith,
    max: number,
    owns: ReadonlyArray<SearchEngineProblem>,
  ) => (
    <Field
      key={key}
      label={t(label)}
      value={draft[key]}
      max={max}
      problem={
        problem !== null && owns.includes(problem) && touched.has(key) ? t(PROBLEMS[problem]) : null
      }
      onChange={(value) => setDraft((now) => ({ ...now, [key]: value }))}
      onBlur={() => setTouched((now) => new Set(now).add(key))}
      first={key === "name"}
    />
  );
  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (problem === null) onSave(draft);
        else setTouched(new Set<keyof SearchEngineDraft>(["name", "keyword", "url"]));
      }}
    >
      <Dialog.Title id={titleId} className={dialogTitle}>
        {t(editing === null ? "desktopBrowser.search.addTitle" : "desktopBrowser.search.editTitle")}
      </Dialog.Title>
      {field("name", "desktopBrowser.search.name", MAX_ENGINE_NAME_LENGTH, ["name"])}
      {field("keyword", "desktopBrowser.search.keyword", MAX_ENGINE_KEYWORD_LENGTH, [
        "keyword",
        "keywordTaken",
      ])}
      {field("url", "desktopBrowser.search.url", MAX_ENGINE_URL_LENGTH, ["url"])}
      <div className="flex justify-end gap-2">
        <Dialog.Close render={<Button type="button" />}>
          {t("desktopBrowser.search.cancel")}
        </Dialog.Close>
        <Button type="submit" variant="primary">
          {t("desktopBrowser.search.save")}
        </Button>
      </div>
    </form>
  );
}

function Field({
  label,
  value,
  max,
  problem,
  onChange,
  onBlur,
  first,
}: {
  readonly label: string;
  readonly value: string;
  readonly max: number;
  readonly problem: string | null;
  readonly onChange: (value: string) => void;
  readonly onBlur: () => void;
  readonly first: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </label>
      <input
        id={id}
        className={lineField}
        value={value}
        maxLength={max}
        spellCheck={false}
        autoFocus={first}
        aria-invalid={problem !== null || undefined}
        aria-describedby={problem === null ? undefined : `${id}-problem`}
        onChange={(event) => onChange(event.currentTarget.value)}
        onBlur={onBlur}
      />
      {problem !== null && (
        <p id={`${id}-problem`} className="text-xs text-blocked">
          {problem}
        </p>
      )}
    </div>
  );
}
