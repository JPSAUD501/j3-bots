// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ChangeEvent, type ReactNode, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { Section } from "../SettingsSection";
import { type SecretsAccess, secretsReady } from "../secrets/parts";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { type FileLogin, loginSecrets, MAX_PASSWORDS_FILE, passwordsFile } from "./passwords";

type Step =
  | { readonly _tag: "idle" }
  | {
      readonly _tag: "problem";
      readonly problem: "notPasswords" | "tooBig" | "unreadable" | "empty";
    }
  | {
      readonly _tag: "review";
      readonly logins: ReadonlyArray<FileLogin>;
      readonly skipped: number;
      /** The logins left out of the save, by their place in `logins`. */
      readonly unpicked: ReadonlySet<number>;
    }
  | { readonly _tag: "saving"; readonly done: number; readonly count: number }
  | { readonly _tag: "saved"; readonly saved: number; readonly failed: number };

/**
 * Saved passwords another browser exported to a file, saved as logins to the
 * person's secrets for no bot, until they allow one login by login. The
 * person picks the file; the logins show, without their passwords, for them
 * to choose from. The page holds the values only until they are saved or
 * put aside, and reminds the person to delete the file, which keeps them
 * unencrypted.
 */
export function PasswordsSection({ secrets }: { readonly secrets: SecretsAccess }) {
  const i18n = useI18n();
  const { t } = i18n;
  const input = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>({ _tag: "idle" });
  const ready = secretsReady(secrets.view);
  const takenNames =
    secrets.view._tag === "ready" ? (secrets.view.secrets ?? []).map((secret) => secret.name) : [];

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
        else
          setStep({
            _tag: "review",
            logins: found.logins,
            skipped: found.skipped,
            unpicked: new Set(),
          });
      },
      () => setStep({ _tag: "problem", problem: "unreadable" }),
    );
  };

  const save = async (logins: ReadonlyArray<FileLogin>) => {
    const toSave = loginSecrets(logins, takenNames).flatMap(({ secret }) =>
      secret === null ? [] : [secret],
    );
    let saved = 0;
    setStep({ _tag: "saving", done: 0, count: toSave.length });
    for (const [index, secret] of toSave.entries()) {
      const result = await secrets.intents.add(secret, null).catch(() => null);
      if (result?._tag === "done") saved++;
      setStep({ _tag: "saving", done: index + 1, count: toSave.length });
    }
    setStep({ _tag: "saved", saved, failed: toSave.length - saved });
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
      ) : step._tag === "review" ? (
        <Review
          logins={step.logins}
          skipped={step.skipped}
          unpicked={step.unpicked}
          onUnpicked={(unpicked) => setStep({ ...step, unpicked })}
          onCancel={() => setStep({ _tag: "idle" })}
          onSave={() => void save(step.logins.filter((_, index) => !step.unpicked.has(index)))}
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
  logins,
  skipped,
  unpicked,
  onUnpicked,
  onCancel,
  onSave,
}: {
  readonly logins: ReadonlyArray<FileLogin>;
  readonly skipped: number;
  readonly unpicked: ReadonlySet<number>;
  readonly onUnpicked: (unpicked: ReadonlySet<number>) => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  // A login whose values the secrets do not take is shown, never picked.
  const savable = loginSecrets(logins, []).map(({ secret }) => secret !== null);
  const count = logins.filter((_, index) => savable[index] && !unpicked.has(index)).length;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs">{t("desktopBrowser.import.passwords.noBot")}</p>
      {skipped > 0 && (
        <p className="text-2xs text-muted-foreground">
          {i18n.plural("desktopBrowser.import.passwords.skipped", skipped)}
        </p>
      )}
      <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
        {logins.map((login, index) => (
          <li key={`${login.origin}\n${login.username}`}>
            <LoginLine
              checked={savable[index] === true && !unpicked.has(index)}
              disabled={savable[index] !== true}
              onChange={(on) => {
                const next = new Set(unpicked);
                if (on) next.delete(index);
                else next.add(index);
                onUnpicked(next);
              }}
            >
              <span className="truncate text-sm">{new URL(login.origin).host}</span>
              <span className="truncate text-2xs text-muted-foreground">
                {savable[index] === true
                  ? login.username === ""
                    ? t("desktopBrowser.import.passwords.noUser")
                    : login.username
                  : t("desktopBrowser.import.passwords.tooLong")}
              </span>
            </LoginLine>
          </li>
        ))}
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
