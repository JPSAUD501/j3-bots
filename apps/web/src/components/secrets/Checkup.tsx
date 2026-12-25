// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SecretsFailure, SecretsResult, SecretsView } from "@j3-bots/client-runtime";
import type { SettingsPlace } from "@j3-bots/client-runtime/settings";
import { activityTime } from "@j3-bots/client-runtime/wording";
import type { CheckupReport, LoginCheckup, Secret, SecretId } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { ChevronRightIcon, ShieldAlertIcon, ShieldCheckIcon, ShieldOffIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n, usePresentation } from "../../app/context";
import { placeKey } from "../settings/place";
import { OfflineLine, PlaceLink, SettingSwitch } from "../settings/rows";
import { Button } from "../ui/button";
import { Icon } from "../ui/icon";
import { SkeletonRows } from "../ui/skeleton";
import { Problem, type SecretsAccess, useSecretsFailureText } from "./parts";

// Password Checkup (decision 0176), as Chrome's: the saved logins whose
// password was found in a data breach, is used on another site too, or is
// weak, each group leading to the logins to change. The server works it all
// out; this shows what it says. Chrome's "Warn you if passwords are exposed
// in a data breach" turns the leak checks off: the server then sends nothing
// and no login shows as checked.

/** The saved logins, which are what the checkup is about; null until the secrets are read. */
export const savedLogins = (view: SecretsView): ReadonlyArray<Secret> | null =>
  view._tag === "ready" && view.secrets !== null
    ? view.secrets.filter((secret) => secret.kind._tag === "login")
    : null;

/** The person's switch for leak checks (`Settings.passwordLeakDetection`). */
export interface LeakDetection {
  /** What the switch shows: what was last asked, from the moment it is. */
  readonly on: boolean;
  /** The server has it: until then it may still answer as it did before. */
  readonly saved: boolean;
  /** The server cannot be told of a change now. */
  readonly readOnly: boolean;
  /** Why the last change went back; null while there is nothing to say. */
  readonly problem: string | null;
  readonly onChange: (on: boolean) => void;
}

/** Whether the server checks passwords for leaks now, which one without the switch always does. */
export const detectsLeaks = (leakDetection: Pick<LeakDetection, "on" | "saved"> | null): boolean =>
  leakDetection === null || (leakDetection.on && leakDetection.saved);

/** Password Checkup as this screen keeps it: the last report, and a check under way. */
export interface Checkup {
  /** The last report; null until one is read. */
  readonly report: CheckupReport | null;
  /** Every login is being checked for leaks now. */
  readonly running: boolean;
  /**
   * How many logins the last check of them all could not check for leaks,
   * once one finished while the screen was open.
   */
  readonly unchecked: number | null;
  readonly failure: SecretsFailure | null;
  /** Checks every login for leaks now. */
  readonly run: () => void;
}

/**
 * The checkup, read while `on` and again each time the secrets change, as a
 * check after a save does. What holds it outlives its page, so a login opened
 * from it leads back to the same list, and a check under way goes on. Nothing is checked over the network until `run`.
 * While leak checks are off (`detecting`), no login shows a leak result, as
 * the server answers once it knows.
 */
export function useCheckup(secrets: SecretsAccess, on: boolean, detecting: boolean): Checkup {
  const { view, intents } = secrets;
  const revision =
    view._tag === "ready" && view.status.state === "ready" ? view.status.revision : null;
  const [report, setReport] = useState<CheckupReport | null>(null);
  const [running, setRunning] = useState(false);
  const [unchecked, setUnchecked] = useState<number | null>(null);
  const [failure, setFailure] = useState<SecretsFailure | null>(null);
  const answered = (result: SecretsResult<CheckupReport>) => {
    if (result._tag === "done") setReport(result.value);
    else setFailure(result.failure);
  };
  useEffect(() => {
    if (!on || revision === null) return;
    let current = true;
    void intents.checkup().then((result) => {
      if (!current) return;
      if (result._tag === "done") setReport(result.value);
      else setFailure(result.failure);
    });
    return () => {
      current = false;
    };
  }, [on, revision, intents]);
  const run = () => {
    if (running) return;
    setRunning(true);
    setFailure(null);
    // A login the check could not ask about keeps the time it was last checked.
    const before = new Map(report?.logins.map((login) => [login.id, login.leak?.checkedAt]));
    void intents.runCheckup().then((result) => {
      setRunning(false);
      answered(result);
      if (result._tag !== "done") return;
      setUnchecked(
        result.value.logins.filter((login) => {
          if (login.leak === null) return true;
          const was = before.get(login.id);
          return was !== undefined && DateTime.Equivalence(was, login.leak.checkedAt);
        }).length,
      );
    });
  };
  const shown =
    report === null || detecting
      ? report
      : { logins: report.logins.map((login) => ({ ...login, leak: null })) };
  return { report: shown, running, unchecked, failure, run };
}

/** The logins in each of the checkup's groups, as Chrome orders them. */
const groupsOf = (logins: ReadonlyArray<LoginCheckup>) => ({
  compromised: logins.filter((login) => login.leak?.leaked === true),
  reused: logins.filter((login) => login.reused),
  weak: logins.filter((login) => login.weak),
});

/** How many issues the checkup found: a login counts once in each group it is in. */
const issuesIn = (report: CheckupReport): number => {
  const groups = groupsOf(report.logins);
  return groups.compromised.length + groups.reused.length + groups.weak.length;
};

/** The way to the checkup at the top of the secrets, with what it found. */
export function CheckupEntry({
  checkup,
  onOpen,
}: {
  readonly checkup: Checkup;
  readonly onOpen: (place: SettingsPlace) => void;
}) {
  const { t, plural } = useI18n();
  const { report } = checkup;
  const issues = report === null ? null : issuesIn(report);
  return (
    <PlaceLink
      to={{ page: "secrets", sub: { _tag: "checkup" } }}
      label={t("settings.sub.checkup")}
      hint={
        issues === null
          ? undefined
          : issues === 0
            ? t("secrets.checkup.noIssues")
            : plural("secrets.checkup.issues", issues)
      }
      start={
        <Icon
          icon={issues !== null && issues > 0 ? ShieldAlertIcon : ShieldCheckIcon}
          className={issues !== null && issues > 0 ? "text-blocked" : "text-muted-foreground"}
        />
      }
      onOpen={onOpen}
    />
  );
}

/**
 * What the checkup's page holds: when it last checked, and the three groups, each
 * listing its logins, one tap from the login's own page to change it. Opened,
 * or with leak checks turned on, it checks the logins it knows nothing of
 * yet; Check again checks them all. Below them, the switch for leak checks.
 */
export function CheckupPage({
  checkup,
  logins,
  leakDetection,
  onOpen,
}: {
  readonly checkup: Checkup;
  /** Every saved login, which the report names by id. */
  readonly logins: ReadonlyArray<Secret>;
  /** The switch for leak checks; null from a server that has none, where they are always on. */
  readonly leakDetection: LeakDetection | null;
  readonly onOpen: (place: SettingsPlace) => void;
}) {
  const ctx = usePresentation();
  const { t, plural } = ctx.i18n;
  const failureText = useSecretsFailureText();
  const { report, running, unchecked, failure, run } = checkup;
  const detecting = detectsLeaks(leakDetection);
  // Opened, or turned on, with logins never checked for leaks, it checks them, once.
  const started = useRef(false);
  useEffect(() => {
    if (!detecting) {
      started.current = false;
      return;
    }
    if (started.current || report === null) return;
    started.current = true;
    if (report.logins.some((login) => login.leak === null)) run();
  }, [report, run, detecting]);

  if (report === null) {
    return failure === null ? <SkeletonRows /> : <Problem>{failureText(failure)}</Problem>;
  }
  const checked = report.logins.flatMap((login) =>
    login.leak === null ? [] : [login.leak.checkedAt],
  );
  // Everything was checked by the oldest of them.
  const since = checked.length === 0 ? null : checked.reduce((a, b) => DateTime.min(a, b));
  const groups = groupsOf(report.logins);
  const secretOf = (id: SecretId) => logins.find((secret) => secret.id === id);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-xs text-muted-foreground" aria-live="polite">
          {running
            ? t("secrets.checkup.checking")
            : detecting && since !== null
              ? t("secrets.checkup.checked", { when: activityTime(since, ctx) })
              : null}
        </span>
        {detecting && report.logins.length > 0 && (
          <Button size="sm" aria-disabled={running} onClick={run}>
            {t("secrets.checkup.checkAgain")}
          </Button>
        )}
      </div>
      {detecting && !running && unchecked !== null && unchecked > 0 && (
        <p role="alert" className="text-xs text-blocked">
          {plural("secrets.checkup.unknown", unchecked)}
        </p>
      )}
      {failure !== null && <Problem>{failureText(failure)}</Problem>}
      {report.logins.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("secrets.checkup.empty")}</p>
      ) : (
        <>
          <CheckupGroup
            title={t("secrets.checkup.compromised")}
            hint={t("secrets.checkup.compromised.hint")}
            none={
              detecting
                ? t("secrets.checkup.compromised.none")
                : t("secrets.checkup.compromised.off")
            }
            alert
            off={!detecting}
            logins={groups.compromised}
            secretOf={secretOf}
            onOpen={onOpen}
          />
          <CheckupGroup
            title={t("secrets.checkup.reused")}
            hint={t("secrets.checkup.reused.hint")}
            none={t("secrets.checkup.reused.none")}
            logins={groups.reused}
            secretOf={secretOf}
            onOpen={onOpen}
          />
          <CheckupGroup
            title={t("secrets.checkup.weak")}
            hint={t("secrets.checkup.weak.hint")}
            none={t("secrets.checkup.weak.none")}
            logins={groups.weak}
            secretOf={secretOf}
            onOpen={onOpen}
          />
        </>
      )}
      {leakDetection !== null && (
        <div className="flex flex-col gap-3 border-t border-border pt-4">
          <OfflineLine connected={!leakDetection.readOnly} />
          <SettingSwitch
            setting="leakDetection"
            checked={leakDetection.on}
            readOnly={leakDetection.readOnly}
            problem={leakDetection.problem}
            onChange={leakDetection.onChange}
          />
        </div>
      )}
    </div>
  );
}

/** One of the checkup's groups: its logins and what to do with them, or that it has none. */
function CheckupGroup({
  title,
  hint,
  none,
  alert = false,
  off = false,
  logins,
  secretOf,
  onOpen,
}: {
  readonly title: string;
  readonly hint: string;
  readonly none: string;
  /** Its logins are a danger now, not a habit to fix. */
  readonly alert?: boolean;
  /** Nothing is checked for it now: it says so, rather than that it found nothing. */
  readonly off?: boolean;
  readonly logins: ReadonlyArray<LoginCheckup>;
  readonly secretOf: (id: SecretId) => Secret | undefined;
  readonly onOpen: (place: SettingsPlace) => void;
}) {
  const found = logins.length > 0;
  return (
    <section className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <span className="flex h-5 items-center">
          <Icon
            icon={found ? ShieldAlertIcon : off ? ShieldOffIcon : ShieldCheckIcon}
            size="sm"
            className={found && alert ? "text-blocked" : "text-muted-foreground"}
          />
        </span>
        <div className="flex min-w-0 flex-col">
          <h3 className="text-sm font-medium">{title}</h3>
          <span className="text-xs text-muted-foreground">{found ? hint : none}</span>
        </div>
      </div>
      {found && (
        <ul className="-mx-2 flex flex-col ps-6">
          {logins.map((login) => {
            const secret = secretOf(login.id);
            if (secret === undefined || secret.kind._tag !== "login") return null;
            const place: SettingsPlace = {
              page: "secrets",
              sub: { _tag: "secret", secretId: login.id, from: "checkup" },
            };
            return (
              <li key={login.id}>
                <button
                  type="button"
                  data-place={placeKey(place)}
                  onClick={() => onOpen(place)}
                  className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-mono text-sm break-all">{secret.name}</span>
                    <span className="text-xs break-all text-muted-foreground">
                      {secret.kind.origins
                        .map((origin) => URL.parse(origin)?.host ?? origin)
                        .join(", ")}
                    </span>
                  </span>
                  <Icon icon={ChevronRightIcon} size="sm" className="text-muted-foreground" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
