// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  ActivityKind,
  BrowserStepAction,
  CredentialFill,
  FillField,
  PhoneAction,
  StepBrowser,
  StepPhone,
  StepSkill,
  StepSummary,
  StepTool,
  TurnEnding,
  WorkFoldEntry,
  WorkStep,
  WorkStepKind,
  WorkRun,
  WorkTool,
} from "@j3-bots/contracts";
import type { I18n, KeyWith } from "@j3-bots/i18n";
import { firstLine } from "../presentation/roster.ts";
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
  connector: { did: "tool.connector.did", doing: "tool.connector.doing" },
  "connector-skill": { did: "tool.connectorSkill.did", doing: "tool.connectorSkill.doing" },
  browser: { did: "tool.browser.did", doing: "tool.browser.doing" },
  phone: { did: "tool.phone.did", doing: "tool.phone.doing" },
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
};

/**
 * What a phone step did on the person's phone, in plain words; a search
 * that answered says how many it found (`counted`).
 */
const phoneWords: Record<
  PhoneAction,
  {
    readonly did: Phrase;
    readonly doing: Phrase;
    readonly counted?:
      | "phone.step.calendarEvents.read"
      | "phone.step.contactsSearch.found"
      | "phone.step.photosSearch.listed";
  }
> = {
  "calendar.events": {
    did: "phone.step.calendarEvents.did",
    doing: "phone.step.calendarEvents.doing",
    counted: "phone.step.calendarEvents.read",
  },
  "calendar.create": {
    did: "phone.step.calendarCreate.did",
    doing: "phone.step.calendarCreate.doing",
  },
  "calendar.update": {
    did: "phone.step.calendarUpdate.did",
    doing: "phone.step.calendarUpdate.doing",
  },
  "calendar.delete": {
    did: "phone.step.calendarDelete.did",
    doing: "phone.step.calendarDelete.doing",
  },
  "contacts.search": {
    did: "phone.step.contactsSearch.did",
    doing: "phone.step.contactsSearch.doing",
    counted: "phone.step.contactsSearch.found",
  },
  "contacts.create": {
    did: "phone.step.contactsCreate.did",
    doing: "phone.step.contactsCreate.doing",
  },
  "contacts.update": {
    did: "phone.step.contactsUpdate.did",
    doing: "phone.step.contactsUpdate.doing",
  },
  "photos.search": {
    did: "phone.step.photosSearch.did",
    doing: "phone.step.photosSearch.doing",
    counted: "phone.step.photosSearch.listed",
  },
  "photos.get": { did: "phone.step.photosGet.did", doing: "phone.step.photosGet.doing" },
  "photos.save": { did: "phone.step.photosSave.did", doing: "phone.step.photosSave.doing" },
  "location.current": {
    did: "phone.step.locationCurrent.did",
    doing: "phone.step.locationCurrent.doing",
  },
  "clipboard.set": { did: "phone.step.clipboardSet.did", doing: "phone.step.clipboardSet.doing" },
};

/** What a phone step did there, or none when it does not say. */
const phoneText = (phone: StepPhone, running: boolean, i18n: I18n): string | null => {
  if (phone.action === "unknown") return null;
  const words = phoneWords[phone.action];
  if (running) return i18n.t(words.doing);
  return words.counted !== undefined && phone.count !== undefined
    ? i18n.plural(words.counted, phone.count)
    : i18n.t(words.did);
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
  phone?: StepPhone,
): string {
  const { t } = i18n;
  // A phone step that says what it did; one that does not says only that it used the phone.
  if (tool === "phone" && phone !== undefined) {
    const said = phoneText(phone, running, i18n);
    if (said !== null) return said;
  }
  // A browser step that says what it did; one that does not says only that it used the browser.
  if (tool === "browser" && browser !== undefined && browser.action !== "unknown") {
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
 * A step as its row in the work fold says it, in plain words (`stepWords`),
 * or as its login's fill (`fillText`). `turnRuns`: the fold's turn has not
 * ended. Once it has, a step still running, work the turn handed off, reads
 * as done with the turn.
 */
export function stepText(step: WorkStep, turnRuns: boolean, i18n: I18n): string {
  if (step.fill !== undefined) return fillText(step.fill, i18n);
  return stepWords(
    step.kind,
    step.tool,
    step.skill,
    step.label,
    stepMark(step, turnRuns) === "running",
    i18n,
    step.browser,
    step.phone,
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
 * which phone. None for any other tool, whose words already say it, and for
 * a login's fill, which says its own.
 */
export function stepDetail(step: WorkStep): string | null {
  if (step.fill !== undefined) return null;
  if (step.kind !== "tool") return step.label;
  if (step.phone !== undefined) {
    const said = [step.phone.about, step.phone.phone].filter((part) => part !== undefined);
    return said.length === 0 ? null : said.join(" · ");
  }
  return step.browser?.site ?? null;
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
 * words (`stepWords`), a connector's skill by name.
 */
export function activityText(
  working: {
    readonly activity: string | null;
    readonly activityKind: ActivityKind;
    readonly tool: StepTool;
    readonly skill?: StepSkill;
  },
  i18n: I18n,
): string {
  return stepWords(working.activityKind, working.tool, working.skill, working.activity, true, i18n);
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
 * A run's line (`workRows`): its steps' words and how many times, "Used the
 * browser 10 times", "Using the browser · 4 times" while one of them runs; in
 * a count of their own where that is plainer, "Ran 3 commands", "Read 6
 * files", files counted once however often they were read.
 */
export function runText(run: WorkRunRow, i18n: I18n): string {
  const { t } = i18n;
  const first = run.counted[0];
  const count = run.counted.length;
  if (first === undefined) return t("summary.workFold");
  const words = (running: boolean) =>
    stepWords(first.kind, first.tool, first.skill, first.label, running, i18n);
  if (run.running) return t("run.doing", { doing: words(true), count });
  if (first.kind === "command") return t("run.commands", { count });
  const files = distinctLabels(run.counted);
  if (first.kind === "read" && files > 1) return t("run.reads", { count: files });
  if (first.kind === "edit" && files > 1) return t("run.edits", { count: files });
  return t("run.did", { did: words(false), count });
}

/** How many of a run's steps failed, "2 failed", or null when none did. */
export function runFailedText(run: WorkRunRow, i18n: I18n): string | null {
  return run.failed === 0 ? null : i18n.plural("run.failed", run.failed);
}

/**
 * A working bot's line with the run its turn is on (`WorkFoldEntry.run`):
 * "Using the browser · 7 times", when the step it is on is of that run and
 * the run has more than one; else null, and the line says the step alone.
 */
export function runningLine(
  working: {
    readonly activity: string | null;
    readonly activityKind: ActivityKind;
    readonly tool: StepTool;
    readonly skill?: StepSkill;
  },
  run: WorkRun | null,
  i18n: I18n,
): string | null {
  if (run === null || run.count < 2) return null;
  if (run.kind !== working.activityKind || run.tool !== working.tool) return null;
  return i18n.t("run.doing", { doing: activityText(working, i18n), count: run.count });
}
