// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SkillsClient } from "@j3-bots/client-runtime";
import { sameScope, skillDraft } from "@j3-bots/client-runtime/presentation";
import {
  lastChangeText,
  skillFailureText,
  skillScopeText,
  skillSourceText,
} from "@j3-bots/client-runtime/wording";
import type { Bot, Skill, SkillScope } from "@j3-bots/contracts";
import { BookOpenIcon } from "lucide-react";
import { useAnswer } from "@j3-bots/client-runtime/react";
import { useState } from "react";
import { useI18n, usePresentation } from "../../app/context";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { textField } from "../ui/field";
import { SkeletonRows } from "../ui/skeleton";
import { FieldFrame, PageSection } from "./parts";
import { Failed } from "./screen";
import { Icon } from "../ui/icon";

/** What the skills pages ask of the client runtime. */
export type SkillsIntents = Omit<SkillsClient, "state" | "remove"> & {
  /** Removes a skill, which goes at once; one the server kept comes back, and the person is told. */
  readonly remove: (skill: Skill) => void;
};

/** A scope as a key: every bot's, or one bot's. */
export const scopeKey = (scope: SkillScope) =>
  scope._tag === "all-bots" ? "all-bots" : scope.botId;

/** The page of one skill. */
export interface SkillPlace {
  readonly _tag: "skill";
  readonly scope: SkillScope;
  readonly name: Skill["name"];
}

/** A skill's `SKILL.md`, as a text area. */
function SkillTextField({
  value,
  onChange,
  readOnly,
}: {
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  return (
    <FieldFrame label={t("skills.text")} hint={t("skills.text.hint")}>
      {(control) => (
        <textarea
          {...control}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          readOnly={readOnly}
          rows={14}
          spellCheck={false}
          className={cn(textField, "min-h-48 py-2 font-mono text-xs leading-relaxed")}
        />
      )}
    </FieldFrame>
  );
}

/**
 * One skill: what it is for, whose it is, where it came from and who changed
 * it last; its `SKILL.md` to edit, and removing it.
 */
export function SkillPage({
  skill,
  loading,
  bots,
  connected,
  intents,
  onRemove,
}: {
  /** Null once it is gone, or while the skills load. */
  skill: Skill | null;
  loading: boolean;
  bots: ReadonlyArray<Bot>;
  connected: boolean;
  intents: SkillsIntents;
  /** Asks before the skill and its folder go. */
  onRemove: () => void;
}) {
  const ctx = usePresentation();
  const { i18n } = ctx;
  const { t } = i18n;
  const [typed, setTyped] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [outcome, setOutcome] = useState<{ readonly ok: boolean; readonly text: string } | null>(
    null,
  );
  const read = useAnswer(skill === null ? null : `${scopeKey(skill.scope)}/${skill.name}`, () =>
    skill === null
      ? Promise.resolve({ _tag: "failed", failure: { _tag: "unexpected" } })
      : intents.read(skill.scope, skill.name),
  );

  if (skill === null) {
    return loading ? (
      <SkeletonRows />
    ) : (
      <p className="text-sm text-muted-foreground">{t("skills.loadFailed")}</p>
    );
  }

  const source = skillSourceText(skill.source, i18n);
  const changed = lastChangeText(skill.lastChange, bots, ctx);
  const stored = saved ?? (read.answer._tag === "ready" ? read.answer.value : "");
  const shown = typed ?? stored;
  const save = () => {
    const draft = skillDraft(skill.name, shown);
    if (draft === null) {
      setOutcome({ ok: false, text: t("skills.text.invalid") });
      return;
    }
    setSubmitting(true);
    setOutcome(null);
    void intents.save(skill.scope, draft.name, draft.text).then((result) => {
      setSubmitting(false);
      if (result._tag === "done") {
        setSaved(draft.text);
        setTyped(null);
        setOutcome({ ok: true, text: t("skills.saved") });
      } else {
        setOutcome({ ok: false, text: skillFailureText(result.failure, i18n) });
      }
    });
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
        >
          <Icon icon={BookOpenIcon} />
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-mono text-base">{skill.name}</span>
          <span className="text-sm text-muted-foreground">{skill.description}</span>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t("skills.scope")}</dt>
        <dd>{skillScopeText(skill.scope, bots, i18n)}</dd>
        {changed !== null && (
          <>
            <dt className="text-muted-foreground">{t("skills.lastChange")}</dt>
            <dd>{changed}</dd>
          </>
        )}
        {source !== null && (
          <>
            <dt className="sr-only">{t("skills.repository")}</dt>
            <dd className="col-span-2 font-mono text-xs break-all text-muted-foreground">
              {source}
            </dd>
          </>
        )}
        {skill.files > 0 && (
          <dd className="col-span-2 text-xs text-muted-foreground">
            {i18n.plural("skills.files", skill.files)}
          </dd>
        )}
      </dl>
      <PageSection title={t("skills.text")}>
        {read.answer._tag === "loading" && saved === null ? (
          <SkeletonRows count={3} />
        ) : read.answer._tag === "failed" && saved === null ? (
          <Failed text={t("skills.loadFailed")} onRetry={read.retry} />
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!submitting && connected) save();
            }}
          >
            <SkillTextField value={shown} onChange={setTyped} readOnly={submitting} />
            {outcome !== null && (
              <p
                role={outcome.ok ? "status" : "alert"}
                className={cn("text-sm", outcome.ok ? "text-muted-foreground" : "text-blocked")}
              >
                {outcome.text}
              </p>
            )}
            <Button
              type="submit"
              variant="primary"
              className="self-end"
              aria-disabled={submitting || !connected || shown === stored}
            >
              {submitting ? t("skills.saving") : t("skills.save")}
            </Button>
          </form>
        )}
      </PageSection>
      <section className="flex flex-col items-start gap-2 border-t border-border pt-5">
        <Button
          variant="destructive-outline"
          aria-disabled={!connected}
          onClick={() => {
            if (connected) onRemove();
          }}
        >
          {t("skills.remove")}
        </Button>
      </section>
    </div>
  );
}

/** The skill `place` names among `skills`, if it is there. */
export const skillAt = (skills: ReadonlyArray<Skill> | null, place: SkillPlace): Skill | null =>
  skills?.find((skill) => skill.name === place.name && sameScope(skill.scope, place.scope)) ?? null;
