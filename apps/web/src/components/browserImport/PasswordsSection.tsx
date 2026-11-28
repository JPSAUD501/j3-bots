// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ChangeEvent, type ReactNode, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { Section } from "../SettingsSection";
import { type SecretsAccess, secretsReady } from "../secrets/parts";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import type { LoginMatch } from "@j3-bots/contracts";
import {
  type FileLogin,
  loginCandidates,
  type LoginPlan,
  loginPlans,
  MAX_PASSWORDS_FILE,
  passwordsFile,
} from "./passwords";

type Step =
  | { readonly _tag: "idle" }
  | {
      readonly _tag: "problem";
      readonly problem: "notPasswords" | "tooBig" | "unreadable" | "empty";
    }
  | { readonly _tag: "checking" }
  | {
      readonly _tag: "review";
      readonly plans: ReadonlyArray<LoginPlan>;
      readonly skipped: number;
      /** The server could not tell which are saved already: each is saved anew. */
      readonly unchecked: boolean;
      /** The logins left out of the save, by their place in `plans`. */
      readonly unpicked: ReadonlySet<number>;
    }
  | { readonly _tag: "saving"; readonly done: number; readonly count: number }
  | {
      readonly _tag: "saved";
      readonly saved: number;
      readonly updated: number;
      readonly failed: number;
    };

/**
 * Saved passwords another browser exported to a file, saved as logins to the
 * person's secrets for no bot, until they allow one login by login. The
 * person picks the file; the server tells which are saved already, which are
 * offered no more, and which have a new password, offered as an update of
 * that login; the rest show, without their passwords, for them to choose
 * from. The page holds the values only until they are saved or
 * put aside, and reminds the person to delete the file, which keeps them
 * unencrypted.
 */
export function PasswordsSection({ secrets }: { readonly secrets: SecretsAccess }) {
  const i18n = useI18n();
  const { t } = i18n;
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>({ _tag: "idle" });
  const ready = secretsReady(secrets.view);
  const saved = secrets.view._tag === "ready" ? (secrets.view.secrets ?? []) : [];

  /** Tells which of `logins` are saved already, then shows the rest to choose from. */
  const review = async (logins: ReadonlyArray<FileLogin>, skipped: number) => {
    setStep({ _tag: "checking" });
    const candidates = loginCandidates(logins);
    const asked = candidates.flatMap((candidate) => (candidate === null ? [] : [candidate]));
    const answer = await secrets.intents.matchLogins(asked).catch(() => null);
    const told = answer?._tag === "done" ? answer.value : null;
    let next = 0;
    const matches =
      told === null
        ? null
        : candidates.map((candidate): LoginMatch | null =>
            candidate === null ? null : (told[next++] ?? null),
          );
    setStep({
      _tag: "review",
      plans: loginPlans(logins, matches, saved),
      skipped,
      unchecked: matches === null,
      unpicked: new Set(),
    });
  };

  const read = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // The same file can be picked again, as after saving failed.
    event.target.value = "";
    if (file === undefined) return;
    if (file.size > MAX_PASSWORDS_FILE) return setStep({ _tag: "problem", problem: "tooBig" });
    void file.text().then(
      (text) => {
        const found = passwordsFile(text);
        if (found._tag === "not-passwords") setStep({ _tag: "problem", problem: "notPasswords" });
        else if (found.logins.length === 0) setStep({ _tag: "problem", problem: "empty" });
        else void review(found.logins, found.skipped);
      },
      () => setStep({ _tag: "problem", problem: "unreadable" }),
    );
  };

  const save = async (plans: ReadonlyArray<LoginPlan>) => {
    const toSave = plans.filter((plan) => plan._tag === "new" || plan._tag === "update");
    let added = 0;
    let updated = 0;
    setStep({ _tag: "saving", done: 0, count: toSave.length });
    for (const [index, plan] of toSave.entries()) {
      const result = await (
        plan._tag === "new"
          ? secrets.intents.add(plan.secret, null)
          : secrets.intents.update(plan.id, { password: plan.login.password })
      ).catch(() => null);
      if (result?._tag === "done") {
        if (plan._tag === "new") added++;
        else updated++;
      }
      setStep({ _tag: "saving", done: index + 1, count: toSave.length });
    }
    setStep({
      _tag: "saved",
      saved: added,
      updated,
      failed: toSave.length - added - updated,
    });
  };

  return (
    <Section title={t("desktopBrowser.import.passwords.title")}>
      <p className="text-2xs text-muted-foreground">{t("desktopBrowser.import.passwords.intro")}</p>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        tabIndex={-1}
        aria-hidden
        onChange={read}
      />
      {!ready ? (
        <p className="text-xs text-muted-foreground">
          {t("desktopBrowser.import.passwords.notReady")}
        </p>
      ) : step._tag === "checking" ? (
        <p role="status" className="text-xs">
          {t("desktopBrowser.import.passwords.checking")}
        </p>
      ) : step._tag === "review" ? (
        <Review
          plans={step.plans}
          skipped={step.skipped}
          unchecked={step.unchecked}
          unpicked={step.unpicked}
          onUnpicked={(unpicked) => setStep({ ...step, unpicked })}
          onCancel={() => setStep({ _tag: "idle" })}
          onSave={() => void save(step.plans.filter((_, index) => !step.unpicked.has(index)))}
        />
      ) : step._tag === "saving" ? (
        <p role="status" className="text-xs">
          {t("desktopBrowser.import.passwords.saving", { done: step.done, count: step.count })}
        </p>
      ) : (
        <div className="flex flex-col items-start gap-1.5">
          <Button size="sm" onClick={() => input.current?.click()}>
            {t("desktopBrowser.import.passwords.choose")}
          </Button>
          {step._tag === "problem" && (
            <p role="alert" className="text-2xs text-blocked">
              {t(`desktopBrowser.import.passwords.${step.problem}`)}
            </p>
          )}
          {step._tag === "saved" && (
            <div role="status" className="flex flex-col gap-0.5 text-2xs">
              {step.saved > 0 && (
                <span>{i18n.plural("desktopBrowser.import.passwords.saved", step.saved)}</span>
              )}
              {step.updated > 0 && (
                <span>{i18n.plural("desktopBrowser.import.passwords.updated", step.updated)}</span>
              )}
              {step.failed > 0 && (
                <span className="text-blocked">
                  {i18n.plural("desktopBrowser.import.passwords.failed", step.failed)}
                </span>
              )}
              <span className="font-medium">{t("desktopBrowser.import.passwords.deleteFile")}</span>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function Review({
  plans,
  skipped,
  unchecked,
  unpicked,
  onUnpicked,
  onCancel,
  onSave,
}: {
  readonly plans: ReadonlyArray<LoginPlan>;
  readonly skipped: number;
  readonly unchecked: boolean;
  readonly unpicked: ReadonlySet<number>;
  readonly onUnpicked: (unpicked: ReadonlySet<number>) => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const offered = (plan: LoginPlan) => plan._tag === "new" || plan._tag === "update";
  const count = plans.filter((plan, index) => offered(plan) && !unpicked.has(index)).length;
  const already = plans.filter((plan) => plan._tag === "saved").length;
  const updates = plans.some((plan) => plan._tag === "update");
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs">
        {t("desktopBrowser.import.passwords.noBot")}
        {updates && ` ${t("desktopBrowser.import.passwords.updateKeeps")}`}
      </p>
      {already > 0 && (
        <p className="text-2xs text-muted-foreground">
          {i18n.plural("desktopBrowser.import.passwords.already", already)}
        </p>
      )}
      {skipped > 0 && (
        <p className="text-2xs text-muted-foreground">
          {i18n.plural("desktopBrowser.import.passwords.skipped", skipped)}
        </p>
      )}
      {unchecked && (
        <p className="text-2xs text-muted-foreground">
          {t("desktopBrowser.import.passwords.unchecked")}
        </p>
      )}
      <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
        {plans.map((plan, index) =>
          plan._tag === "saved" ? null : (
            <li key={`${plan.login.origin}\n${plan.login.username}`}>
              <LoginLine
                checked={offered(plan) && !unpicked.has(index)}
                disabled={!offered(plan)}
                onChange={(on) => {
                  const next = new Set(unpicked);
                  if (on) next.delete(index);
                  else next.add(index);
                  onUnpicked(next);
                }}
              >
                <span className="truncate text-sm">{new URL(plan.login.origin).host}</span>
                <span className="truncate text-2xs text-muted-foreground">
                  {plan._tag === "unsavable"
                    ? t("desktopBrowser.import.passwords.tooLong")
                    : plan.login.username === ""
                      ? t("desktopBrowser.import.passwords.noUser")
                      : plan.login.username}
                </span>
                {plan._tag === "update" && (
                  <span className="truncate text-2xs">
                    {t("desktopBrowser.import.passwords.update", { name: plan.name })}
                  </span>
                )}
              </LoginLine>
            </li>
          ),
        )}
      </ul>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={count === 0} onClick={onSave}>
          {i18n.plural("desktopBrowser.import.passwords.save", count)}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {t("desktopBrowser.import.passwords.cancel")}
        </Button>
      </div>
    </div>
  );
}

function LoginLine({
  checked,
  disabled,
  onChange,
  children,
}: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly children: ReactNode;
}) {
  return (
    <label className="flex min-h-9 items-center gap-2.5">
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={onChange} />
      <span className="flex min-w-0 flex-col">{children}</span>
    </label>
  );
}
