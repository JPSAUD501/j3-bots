// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  ActivityKind,
  BrowserActDid,
  BrowserActTarget,
  BrowserStepAction,
  ComputerAction,
  CredentialFill,
  FillField,
  FormFill,
  StepBrowser,
  StepComputer,
  StepPhone,
  StepSkill,
  StepSummary,
  StepTool,
  TurnEnding,
  WorkFoldEntry,
  WorkStep,
  WorkStepKind,
  WorkTool,
  Plan,
} from "@j3-bots/contracts";
import type { I18n, KeyWith, PhoneStepWords } from "@j3-bots/i18n";
import { firstLine } from "../presentation/roster.ts";
import type { BatchStepMark, BatchStop } from "../presentation/browserBatch.ts";
import type { WorkRunRow } from "../presentation/workRuns.ts";
import type { PresentationContext } from "./status.ts";

type Phrase = KeyWith<never>;

/**
 * Every tool the operator can meet, in J3 Bots' words: what a step that used
 * it did, and what a bot doing it now is doing. The one place a client names
 * a tool; a tool it cannot name keeps the readable name its step carries.
 */
const toolWords: Record<WorkTool, { readonly did: Phrase; readonly doing: Phrase }> = {
  "background-task": { did: "tool.backgroundTask.did", doing: "tool.backgroundTask.doing" },
  "task-status": { did: "tool.taskStatus.did", doing: "tool.taskStatus.doing" },
  "task-stop": { did: "tool.taskStop.did", doing: "tool.taskStop.doing" },
  secret: { did: "tool.secret.did", doing: "tool.secret.doing" },
  login: { did: "tool.login.did", doing: "tool.login.doing" },
  form: { did: "tool.form.did", doing: "tool.form.doing" },
  connector: { did: "tool.connector.did", doing: "tool.connector.doing" },
  "connector-skill": { did: "tool.connectorSkill.did", doing: "tool.connectorSkill.doing" },
  browser: { did: "tool.browser.did", doing: "tool.browser.doing" },
  phone: { did: "tool.phone.did", doing: "tool.phone.doing" },
  computer: { did: "tool.computer.did", doing: "tool.computer.doing" },
  "pull-request": { did: "tool.pullRequest.did", doing: "tool.pullRequest.doing" },
  issue: { did: "tool.issue.did", doing: "tool.issue.doing" },
  schedule: { did: "tool.schedule.did", doing: "tool.schedule.doing" },
  device: { did: "tool.device.did", doing: "tool.device.doing" },
  "web-page": { did: "tool.webPage.did", doing: "tool.webPage.doing" },
  plan: { did: "tool.plan.did", doing: "tool.plan.doing" },
  image: { did: "tool.image.did", doing: "tool.image.doing" },
  "mcp-server-added": { did: "tool.mcpServerAdded.did", doing: "tool.mcpServerAdded.doing" },
  "mcp-server-changed": {
    did: "tool.mcpServerChanged.did",
    doing: "tool.mcpServerChanged.doing",
  },
  "mcp-server-removed": {
    did: "tool.mcpServerRemoved.did",
    doing: "tool.mcpServerRemoved.doing",
  },
  "mcp-servers-read": { did: "tool.mcpServersRead.did", doing: "tool.mcpServersRead.doing" },
  "skill-saved": { did: "tool.skillSaved.did", doing: "tool.skillSaved.doing" },
  "skill-removed": { did: "tool.skillRemoved.did", doing: "tool.skillRemoved.doing" },
  "skills-read": { did: "tool.skillsRead.did", doing: "tool.skillsRead.doing" },
  "built-in": { did: "tool.builtIn.did", doing: "tool.builtIn.doing" },
};

/** What a browser step did on its page, in plain words. */
const browserWords: Record<BrowserStepAction, { readonly did: Phrase; readonly doing: Phrase }> = {
  tabs: { did: "browser.step.tabs.did", doing: "browser.step.tabs.doing" },
  open: { did: "browser.step.open.did", doing: "browser.step.open.doing" },
  navigate: { did: "browser.step.navigate.did", doing: "browser.step.navigate.doing" },
  back: { did: "browser.step.back.did", doing: "browser.step.back.doing" },
  forward: { did: "browser.step.forward.did", doing: "browser.step.forward.doing" },
  reload: { did: "browser.step.reload.did", doing: "browser.step.reload.doing" },
  look: { did: "browser.step.look.did", doing: "browser.step.look.doing" },
  click: { did: "browser.step.click.did", doing: "browser.step.click.doing" },
  type: { did: "browser.step.type.did", doing: "browser.step.type.doing" },
  hover: { did: "browser.step.hover.did", doing: "browser.step.hover.doing" },
  select: { did: "browser.step.select.did", doing: "browser.step.select.doing" },
  drag: { did: "browser.step.drag.did", doing: "browser.step.drag.doing" },
  upload: { did: "browser.step.upload.did", doing: "browser.step.upload.doing" },
  press: { did: "browser.step.press.did", doing: "browser.step.press.doing" },
  scroll: { did: "browser.step.scroll.did", doing: "browser.step.scroll.doing" },
  evaluate: { did: "browser.step.evaluate.did", doing: "browser.step.evaluate.doing" },
  wait: { did: "browser.step.wait.did", doing: "browser.step.wait.doing" },
  dialog: { did: "browser.step.dialog.did", doing: "browser.step.dialog.doing" },
  close: { did: "browser.step.close.did", doing: "browser.step.close.doing" },
  batch: { did: "tool.browser.did", doing: "tool.browser.doing" },
};

/** A key as a shortcut is written: `Ctrl+A`, `Esc`, `↓`. */
const keyNames: Readonly<Record<string, string>> = {
  Control: "Ctrl",
  Escape: "Esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

/** A key a step kept (`BrowserActDid.key`), as a person reads it: `Enter`, `Ctrl+A`. */
const keyText = (key: string): string => {
  // `+` joins the keys, and may be the key itself, last: "Control++".
  const parts = key.endsWith("++") ? [...key.slice(0, -2).split("+"), "+"] : key.split("+");
  return parts
    .map((part) => keyNames[part] ?? ([...part].length === 1 ? part.toUpperCase() : part))
    .join("+");
};

/** A click on an element in words: what it did to it, by its role and whether it is checked now. */
const clickPhrase = (target: BrowserActTarget): KeyWith<"name"> => {
  switch (target.role) {
    case "checkbox":
    case "menuitemcheckbox":
      if (target.checked === undefined) return "browser.step.click.on";
      return target.checked ? "browser.step.click.checked" : "browser.step.click.unchecked";
    case "switch":
      if (target.checked === undefined) return "browser.step.click.on";
      return target.checked ? "browser.step.click.switchedOn" : "browser.step.click.switchedOff";
    case "radio":
    case "menuitemradio":
    case "option":
      return "browser.step.click.chose";
    case "link":
      return "browser.step.click.link";
    default:
      return "browser.step.click.on";
  }
};

/**
 * What a browser action did, by the element it went to, as its host told
 * (`BrowserActDid`): "Checked “Direct flights only”", "Typed in “Email”",
 * "Chose “March” in “Month”". Null where its host told nothing that names
 * it, and the step says what it did on the page.
 */
function browserDidText(action: BrowserStepAction, did: BrowserActDid, { t }: I18n): string | null {
  const { target, option, to, key } = did;
  switch (action) {
    case "click":
      return target === undefined ? null : t(clickPhrase(target), { name: target.name });
    case "type":
      return target === undefined ? null : t("browser.step.type.in", { name: target.name });
    case "hover":
      return target === undefined ? null : t("browser.step.hover.on", { name: target.name });
    case "select":
      if (target === undefined) return null;
      return option === undefined
        ? t("browser.step.select.in", { name: target.name })
        : t("browser.step.select.option", { name: target.name, option });
    case "drag":
      if (target !== undefined && to !== undefined)
        return t("browser.step.drag.onTo", { name: target.name, to: to.name });
      if (target !== undefined) return t("browser.step.drag.on", { name: target.name });
      return to === undefined ? null : t("browser.step.drag.to", { to: to.name });
    case "upload":
      return target === undefined ? null : t("browser.step.upload.in", { name: target.name });
    case "press":
      return key === undefined ? null : t("browser.step.press.key", { key: keyText(key) });
    case "scroll":
      return target === undefined ? null : t("browser.step.scroll.in", { name: target.name });
    default:
      return null;
  }
}

/** What a computer step did there, and on which computer: `{computer}`. */
const computerWords: Record<
  ComputerAction,
  { readonly did: KeyWith<"computer">; readonly doing: KeyWith<"computer"> }
> = {
  run: { did: "computer.step.run.did", doing: "computer.step.run.doing" },
  read: { did: "computer.step.read.did", doing: "computer.step.read.doing" },
  write: { did: "computer.step.write.did", doing: "computer.step.write.doing" },
  list: { did: "computer.step.list.did", doing: "computer.step.list.doing" },
};

/** The tool's words, or none for a tool this build cannot name. */
const wordsOf = (tool: StepTool) => (tool === null || tool === "unknown" ? null : toolWords[tool]);

/**
 * What a step using `tool` is doing, or did: a connector's skill by its name
 * and its connector's, when the step names them; else the tool's words, or
 * null for a tool this build cannot name.
 */
const toolText = (
  tool: StepTool,
  skill: StepSkill | undefined,
  running: boolean,
  i18n: I18n,
): string | null => {
  if (tool === "connector-skill" && skill !== undefined) {
    const { name, connector } = skill;
    return i18n.t(running ? "tool.connectorSkill.doingNamed" : "tool.connectorSkill.didNamed", {
      skill: name,
      connector,
    });
  }
  const words = wordsOf(tool);
  return words === null ? null : i18n.t(running ? words.doing : words.did);
};

const filled: Record<FillField, KeyWith<"name">> = {
  username: "fill.filled.username",
  password: "fill.filled.password",
  totp: "fill.filled.totp",
};

const notFilled: Record<FillField, KeyWith<"name">> = {
  username: "fill.notFilled.username",
  password: "fill.notFilled.password",
  totp: "fill.notFilled.totp",
};

/**
 * Each kind of step in plain words: what a step of it did, and what a bot on
 * it is doing. A tool step has words of its own (`toolWords`, or the tool's
 * name), and a step of a kind this build does not know says only that the
 * bot worked.
 */
const kindWords: Record<
  Exclude<WorkStepKind, "tool">,
  { readonly did: Phrase; readonly doing: Phrase }
> = {
  command: { did: "step.command.did", doing: "step.command.doing" },
  edit: { did: "step.edit.did", doing: "step.edit.doing" },
  read: { did: "step.read.did", doing: "step.read.doing" },
  search: { did: "step.search.did", doing: "step.search.doing" },
  web: { did: "step.web.did", doing: "step.web.doing" },
  delegation: { did: "step.delegation.did", doing: "step.delegation.doing" },
  other: { did: "summary.workFold", doing: "presence.working" },
};

/**
 * A step in plain words, as the operator reads it wherever it is shown: what
 * it is doing while it runs, what it did once it ran. A tool J3 Bots names
 * in its words, a connector's skill by its name and its connector's; a tool it cannot name by its own readable name; every other
 * step by its kind, never by its command, path or search, which only the
 * step's detail shows (`stepDetail`).
 */
function stepWords(
  kind: ActivityKind,
  tool: StepTool,
  skill: StepSkill | undefined,
  label: string | null,
  running: boolean,
  i18n: I18n,
  browser?: StepBrowser,
  phone?: { readonly step: StepPhone; readonly words: PhoneStepWords },
  computer?: StepComputer,
): string {
  const { t } = i18n;
  // A computer step that says what it did and where; else it says only that it used a computer.
  if (tool === "computer" && computer?.computer !== undefined && computer.action !== "unknown") {
    const words = computerWords[computer.action];
    return t(running ? words.doing : words.did, { computer: computer.computer });
  }
  // A phone step that says what it did, in words loaded apart; else it says only that it used the phone.
  if (tool === "phone" && phone !== undefined && phone.step.action !== "unknown") {
    return phone.words.text(phone.step.action, running, phone.step.count);
  }
  // A browser step that says what it did; one that does not says only that it used the browser.
  if (tool === "browser" && browser !== undefined && browser.action !== "unknown") {
    // Once it ran, an action its host named says what it did to which element.
    const named =
      running || browser.did === undefined
        ? null
        : browserDidText(browser.action, browser.did, i18n);
    if (named !== null) return named;
    const words = browserWords[browser.action];
    return t(running ? words.doing : words.did);
  }
  const said = toolText(tool, skill, running, i18n);
  if (said !== null) return said;
  if (kind === "tool") {
    const name = label === null ? "" : firstLine(label);
    if (name === "") return t(running ? "tool.builtIn.doing" : "tool.builtIn.did");
    return t(running ? "step.tool.doing" : "step.tool.did", { label: name });
  }
  const plain = kind === null || kind === "unknown" ? kindWords.other : kindWords[kind];
  return t(running ? plain.doing : plain.did);
}

/** A login's fill as its step says it: the login and the field, and whether it was filled. */
export function fillText(fill: CredentialFill, i18n: I18n): string {
  return i18n.t((fill.outcome._tag === "filled" ? filled : notFilled)[fill.field], {
    name: fill.name,
  });
}

/**
 * The words for a form's fill of each kind. A name no address or card
 * answered to, and a kind a newer server sends, are said without one.
 */
const FORM_WORDS = {
  address: {
    filled: "formFill.filled",
    notFilled: "formFill.notFilled",
    origin: "formFill.refused.origin",
    field: "formFill.refused.field",
  },
  card: {
    filled: "formFill.card.filled",
    notFilled: "formFill.card.notFilled",
    origin: "formFill.card.refused.origin",
    field: "formFill.card.refused.field",
  },
  other: {
    filled: "formFill.other.filled",
    notFilled: "formFill.other.notFilled",
    origin: "formFill.other.refused.origin",
    field: "formFill.other.refused.field",
  },
} as const;

const formWords = (fill: FormFill) =>
  fill.secretId === null
    ? FORM_WORDS.other
    : fill.kind === "address" || fill.kind === "card"
      ? FORM_WORDS[fill.kind]
      : FORM_WORDS.other;

/** A form's fill as its step says it: the address or card, and whether the form was filled with it. */
export function formFillText(fill: FormFill, i18n: I18n): string {
  const words = formWords(fill);
  return i18n.t(fill.outcome._tag === "filled" ? words.filled : words.notFilled, {
    name: fill.name,
  });
}

/**
 * Where a form was filled and how many of its fields, or why it was not: the
 * page's origin as the server checked it, as for a login.
 */
export function formFillDetail(fill: FormFill, i18n: I18n): string {
  const { t } = i18n;
  const { outcome, origin } = fill;
  switch (outcome._tag) {
    case "filled":
      return origin === null
        ? i18n.plural("formFill.fields", outcome.fields)
        : i18n.plural("formFill.fieldsOn", outcome.fields, { origin });
    case "refused":
      switch (outcome.reason) {
        case "no-access":
          return t("fill.refused.noAccess");
        case "unknown-secret":
          return t("formFill.refused.unknownAddress");
        case "no-tab":
          return t("fill.refused.noTab");
        case "held":
          return t("fill.refused.held");
        case "bots":
          return t("formFill.refused.bots");
        case "loading":
          return t("fill.refused.loading");
        case "insecure":
          return origin === null
            ? t("fill.refused.insecure")
            : t("fill.refused.insecureAt", { origin });
        case "origin":
          return t(formWords(fill).origin);
        case "field":
          return t(formWords(fill).field);
        case "navigated":
          return t("fill.refused.navigated");
        case "refused-before":
          return t("formFill.refused.before");
        case "stopped":
          return t("formFill.refused.stopped");
        case "unavailable":
          return t("formFill.refused.unavailable");
        case "unknown":
          return t("fill.refused.other");
      }
  }
}

/**
 * A step as its row in the work fold says it, in plain words (`stepWords`),
 * or as its login's or form's fill (`fillText`, `formFillText`). `turnRuns`: the fold's turn has not
 * ended. Once it has, a step still running, work the turn handed off, reads
 * as done with the turn. A phone step says what it did there with `phone`'s
 * words, loaded apart (`@j3-bots/i18n/phone-steps`); without them, that it
 * used the phone.
 */
export function stepText(
  step: WorkStep,
  turnRuns: boolean,
  i18n: I18n,
  phone?: PhoneStepWords,
): string {
  if (step.fill !== undefined) return fillText(step.fill, i18n);
  if (step.formFill !== undefined) return formFillText(step.formFill, i18n);
  return stepWords(
    step.kind,
    step.tool,
    step.skill,
    step.label,
    stepMark(step, turnRuns) === "running",
    i18n,
    step.browser,
    step.phone === undefined || phone === undefined
      ? undefined
      : { step: step.phone, words: phone },
    step.computer,
  );
}

/**
 * The mark beside a step in the work fold. `turnRuns`: the fold's turn has
 * not ended. Once it has, a step still running, work the turn handed off,
 * has none: it is part of the finished turn, not shown going on.
 */
export function stepMark(
  step: WorkStep,
  turnRuns: boolean,
): "running" | "completed" | "failed" | null {
  if (step.status === "running") return turnRuns ? "running" : null;
  return step.status;
}

/**
 * What a step worked on, as it was given: the command, the path, the search
 * or the address, for whoever opens the step to see it; for a browser step,
 * the site it went to; for a phone step, what it read or wrote there and on
 * which phone; for a computer step, the command it ran or the path it used,
 * its words already naming the computer. None for any other tool, whose
 * words already say it, and for a login's or a form's fill, which says its own.
 */
export function stepDetail(step: WorkStep): string | null {
  if (step.fill !== undefined || step.formFill !== undefined) return null;
  if (step.kind !== "tool") return step.label;
  if (step.computer !== undefined) return step.computer.about ?? null;
  if (step.phone !== undefined) {
    const said = [step.phone.about, step.phone.phone].filter((part) => part !== undefined);
    return said.length === 0 ? null : said.join(" · ");
  }
  return step.browser?.site ?? null;
}

/**
 * What a running step last said of how far it got, on one line: the last line
 * a command on a computer wrote, or a connector's progress. Null once it ran,
 * or once its turn ended (`turnRuns`), when it is no longer going on.
 */
export function stepProgress(step: WorkStep, turnRuns: boolean): string | null {
  return stepMark(step, turnRuns) === "running" ? (step.progress ?? null) : null;
}

/**
 * What a command a bot ran on a computer wrote, once it ended, for whoever
 * opens it: the end of its output, and how it ended in words when that was
 * not with success. Null for any other step, and for one that wrote nothing
 * and ended well.
 */
export function stepOutput(
  step: WorkStep,
  i18n: I18n,
): { readonly text: string; readonly ending: string | null } | null {
  const computer = step.computer;
  if (computer === undefined || step.status === "running") return null;
  const { exitCode, output = "" } = computer;
  const ending =
    exitCode === undefined || exitCode === 0
      ? null
      : exitCode === null
        ? i18n.t("computer.step.stopped")
        : i18n.t("computer.step.exitCode", { code: exitCode });
  return output === "" && ending === null ? null : { text: output, ending };
}

/**
 * Where a login was filled, or why it was not: the page's origin as the server
 * checked it, a lookalike as its punycode, so the operator sees where a fill
 * was asked for.
 */
export function fillDetail(fill: CredentialFill, i18n: I18n): string {
  const { t } = i18n;
  const { outcome, origin } = fill;
  switch (outcome._tag) {
    case "filled":
      return origin === null
        ? outcome.submitted
          ? t("fill.submitted")
          : ""
        : t(outcome.submitted ? "fill.onSubmitted" : "fill.on", { origin });
    case "refused":
      switch (outcome.reason) {
        case "no-access":
          return t("fill.refused.noAccess");
        case "unknown-login":
          return t("fill.refused.unknownLogin");
        case "no-value":
          return t("fill.refused.noValue");
        case "no-tab":
          return t("fill.refused.noTab");
        case "held":
          return t("fill.refused.held");
        case "loading":
          return t("fill.refused.loading");
        case "insecure":
          return origin === null
            ? t("fill.refused.insecure")
            : t("fill.refused.insecureAt", { origin });
        case "origin":
          return origin === null
            ? t("fill.refused.origin")
            : t("fill.refused.originAt", { origin });
        case "field":
          return t("fill.refused.field");
        case "navigated":
          return t("fill.refused.navigated");
        case "refused-before":
          return t("fill.refused.before");
        case "stopped":
          return t("fill.refused.stopped");
        case "unavailable":
          return t("fill.refused.unavailable");
        case "unknown":
          return t("fill.refused.other");
      }
  }
}

/**
 * What a working bot is doing, in a few words: the step it is on, in plain
 * words (`stepWords`), what a browser step does on the page, a connector's
 * skill by name.
 */
export function activityText(
  working: {
    readonly activity: string | null;
    readonly activityKind: ActivityKind;
    readonly tool: StepTool;
    readonly skill?: StepSkill;
    readonly browserAction?: StepBrowser["action"];
  },
  i18n: I18n,
): string {
  const { activityKind, tool, skill, activity, browserAction } = working;
  const browser = browserAction === undefined ? undefined : { action: browserAction };
  return stepWords(activityKind, tool, skill, activity, true, i18n, browser);
}

/**
 * What a turn's work did, from the step that says it best, as the roster says
 * it. With no step, a turn stopped or failed before its first says only that.
 */
export function workDoneText(
  step: StepSummary | null,
  ending: TurnEnding | null,
  i18n: I18n,
): string {
  const { t } = i18n;
  if (step === null) {
    if (ending === "interrupted") return t("summary.workStopped");
    if (ending === "failed") return t("summary.workFailed");
    return t("summary.workFold");
  }
  return stepWords(step.kind, step.tool, step.skill, step.label, false, i18n);
}

/**
 * A work fold's title: that the turn is working, or how it ended. No time:
 * the steps beside it say what the work was.
 */
export function workFoldTitle(entry: WorkFoldEntry, ctx: PresentationContext): string {
  const { t } = ctx.i18n;
  const { status } = entry;
  if (status._tag === "running") return t("presence.working");
  switch (status.ending) {
    case "completed":
      return t("work.worked");
    case "interrupted":
      return t("work.stopped");
    case "failed":
      return t("work.failed");
  }
}

/** How many different things a run's steps worked on: the files its reads or edits touched. */
const distinctLabels = (steps: ReadonlyArray<WorkStep>): number =>
  new Set(steps.map((step) => step.label ?? step.id)).size;

/**
 * A run's line (`workRows`): what its steps did, in their words, "Used the
 * browser", "Using the browser" while one of them runs, never how many
 * times; the work itself where its plural says it plainly, "Ran 3
 * commands", "Read 6 files", files counted once however often they were read.
 */
export function runText(run: WorkRunRow, i18n: I18n): string {
  const { t } = i18n;
  const first = run.counted[0];
  if (first === undefined) return t("summary.workFold");
  const words = (running: boolean) =>
    stepWords(first.kind, first.tool, first.skill, first.label, running, i18n);
  if (run.running) return words(true);
  if (first.kind === "command") return t("run.commands", { count: run.counted.length });
  const files = distinctLabels(run.counted);
  if (first.kind === "read" && files > 1) return t("run.reads", { count: files });
  if (first.kind === "edit" && files > 1) return t("run.edits", { count: files });
  return words(false);
}

/**
 * Why a browser batch stopped short of its end, on its line, when no step of
 * it failed: "stopped when you used the tab", "ran out of time"; null for a
 * step that failed, which the line says as any failure (`failureNote`).
 */
export function batchStopText(stop: BatchStop, i18n: I18n): string | null {
  switch (stop.why) {
    case "failed":
      return null;
    case "person":
      return i18n.t("browser.batch.stoppedFor.person");
    case "time":
      return i18n.t("browser.batch.stoppedFor.time");
    case "new-tab":
      return i18n.t("browser.batch.stoppedFor.newTab");
    default:
      return i18n.t("browser.batch.stoppedFor.other");
  }
}

/**
 * What a batch's step that did not finish says beside it: why the batch
 * stopped there, "You used the tab", or that it did not run; null for a
 * step with any other mark.
 */
export function batchMarkText(
  mark: BatchStepMark,
  stop: BatchStop | null,
  i18n: I18n,
): string | null {
  const { t } = i18n;
  if (mark === "notRun") return t("browser.batch.notRun");
  if (mark !== "stopped") return null;
  switch (stop?.why) {
    case "person":
      return t("browser.batch.person");
    case "time":
      return t("browser.batch.time");
    case "new-tab":
      return t("browser.batch.newTab");
    default:
      return t("browser.batch.stopped");
  }
}

/** What a line of the work says after its words of a failure in it (`failureNote`). */
export interface FailureNote {
  readonly text: string;
  /** The bot did not get past it: the note takes the tone a failure takes in its turn. */
  readonly failed: boolean;
}

/**
 * What a line of the work says of a failure in it, never how many: "didn’t
 * work" for one the bot did not get past; "didn’t work at first, so it went
 * another way", in neutral words, for one it did, since the bot found
 * another way; null for none.
 */
export function failureNote(
  failure: { readonly failed: boolean; readonly workedAround: boolean },
  i18n: I18n,
): FailureNote | null {
  if (failure.failed) return { text: i18n.t("work.didntWork"), failed: true };
  if (failure.workedAround) return { text: i18n.t("work.workedAround"), failed: false };
  return null;
}

/**
 * What a bot is trying to do now, in one short line of plain words: the step
 * of its plan it is on, in its own words, else what its step does, as
 * closely as the server says it, "Clicking on the page", "Reading a file",
 * "Running a command". Never a tool's name, a path or a command: a tool J3
 * Bots cannot name, and a connector's skill, read as using one of its tools.
 * Null for a bot with neither a step of its plan under way nor a step of its
 * own, whose line says it is thinking.
 */
export function goalText(
  working: {
    readonly activityKind: ActivityKind;
    readonly tool: StepTool;
    readonly browserAction?: StepBrowser["action"];
  } | null,
  plan: Plan | null,
  i18n: I18n,
): string | null {
  const step = plan?.steps.find((one) => one.status === "running");
  if (step !== undefined) return step.text;
  if (working === null) return null;
  const { activityKind, tool, browserAction } = working;
  const browser = browserAction === undefined ? undefined : { action: browserAction };
  return stepWords(activityKind, tool, undefined, null, true, i18n, browser);
}
