// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Label, NonNegativeInt, OpenLiterals, PositiveInt, SkillName } from "./base.ts";
import { BrowserActDid, MAX_BROWSER_BATCH_STEPS } from "./browserTools.ts";
import { COMPUTER_ACTIONS } from "./computer.ts";
import { PHONE_ACTIONS } from "./phoneAbility.ts";

/**
 * A tool J3 Bots names in its own words, wherever the operator meets it: a
 * work step, the roster, the line under a bot's name. The engine adapter maps
 * the names the engine and the harnesses give their tools onto these, so no
 * client ever shows one of those names. A tool it cannot name has none
 * (`null`), and its step's label carries the tool's own name, made readable.
 *
 * - `task-status`, `task-stop`: looks in on work that goes on after the
 *   turn, stops it. `background-task`, the start of such work, is no longer
 *   written: a task the engine delegates is a little one of the turn
 *   (`TurnWork`, decision 0070). Steps stored before keep it.
 * - `secret`: asks the operator for a credential.
 * - `login`: fills a saved login into the bot's browser tab; the step's
 *   `fill` says how it went.
 * - `form`: fills a form in the bot's browser tab with a saved address
 *   (decision 0144); the step's `formFill` says how it went.
 * - `connector`: a tool of a service the operator connected (decision 0027);
 *   the step's label names the connector and its tool.
 * - `connector-skill`: loads a skill a connector serves (decision 0089); the
 *   step's `skill` names the skill and the connector.
 * - `browser`: drives a web page in a browser.
 * - `phone`: reads or changes something on the person's phone over its link
 *   (decision 0130); the step's `phone` says what.
 * - `computer`: runs a command or works on files on a computer of the
 *   person's over its link (decision 0143); the step's `computer` says what.
 * - `pull-request`, `issue`: works on a code host's pull request or issue.
 * - `schedule`: the engine's own scheduled tasks.
 * - `device`: a phone or tablet simulator.
 * - `web-page`: reads a web page.
 * - `plan`: kept the harness's list of what is left to do. No longer
 *   written: the list is the turn's plan (`TurnWork`). Steps stored before
 *   keep it.
 * - `image`: looks at an image.
 * - `built-in`: any other tool the engine itself offers.
 * - `mcp-server-added`, `mcp-server-changed`, `mcp-server-removed`: the bot
 *   added an MCP server, changed one (its values, command or bots) or removed
 *   one (decision 0049); `mcp-servers-read`: it searched for servers or
 *   listed its own.
 * - `skill-saved`, `skill-removed`: the bot saved or installed a skill, or
 *   removed one; `skills-read`: it listed its skills.
 */
export const WorkTool = Schema.Literals([
  "background-task",
  "task-status",
  "task-stop",
  "secret",
  "login",
  "form",
  "connector",
  "connector-skill",
  "browser",
  "phone",
  "computer",
  "pull-request",
  "issue",
  "schedule",
  "device",
  "web-page",
  "plan",
  "image",
  "built-in",
  "mcp-server-added",
  "mcp-server-changed",
  "mcp-server-removed",
  "mcp-servers-read",
  "skill-saved",
  "skill-removed",
  "skills-read",
]);
export type WorkTool = typeof WorkTool.Type;

/**
 * A step's tool as a client receives it: one added after this build decodes
 * as `unknown`, which a client words as a tool it cannot name. Absent from a
 * server, or a stored step, that predates it.
 */
export const StepTool = Schema.NullOr(OpenLiterals(WorkTool.literals)).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed(null)),
);
export type StepTool = typeof StepTool.Type;

/**
 * What a step of a turn's work is: a command, a file edited or read, a
 * search of files or of the web, a tool, work handed off, or something else.
 * `delegation` is no longer written: the work a turn hands off is its little
 * ones (`TurnWork`, decision 0070). Steps stored before keep it.
 */
export const WorkStepKind = Schema.Literals([
  "command",
  "edit",
  "read",
  "search",
  "web",
  "tool",
  "delegation",
  "other",
]);
export type WorkStepKind = typeof WorkStepKind.Type;

/**
 * The kind of the step a working bot is on, as a client receives it, so it
 * can say in plain words what the bot is doing: one added after this build
 * decodes as `unknown`, which a client words as working. `null` while no
 * step runs; absent from a server that predates it.
 */
export const ActivityKind = Schema.NullOr(OpenLiterals(WorkStepKind.literals)).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed(null)),
);
export type ActivityKind = typeof ActivityKind.Type;

/**
 * The skill a `connector-skill` step loads: its name, and the connector that
 * serves it, as the operator knows it.
 */
export const StepSkill = Schema.Struct({ name: SkillName, connector: Label });
export type StepSkill = typeof StepSkill.Type;

/**
 * What a `browser` step did on its page, from the browser tool the bot
 * called and what it gave the tool: `tabs` listed the tabs, `open` opened
 * one, `navigate` went to an address, `back`, `forward` and `reload` moved
 * the page, `look` read it, the actions of `browser_act` by their own names,
 * `evaluate` ran a script there, `wait` waited for it, `dialog` answered one
 * of its dialogs, `close` closed a tab and `batch` ran several of these in
 * one call.
 */
export const BrowserStepAction = Schema.Literals([
  "tabs",
  "open",
  "navigate",
  "back",
  "forward",
  "reload",
  "look",
  "click",
  "type",
  "hover",
  "select",
  "drag",
  "upload",
  "press",
  "scroll",
  "evaluate",
  "wait",
  "dialog",
  "close",
  "batch",
]);
export type BrowserStepAction = typeof BrowserStepAction.Type;

/** The longest a site's name is: a host name's limit. */
export const MAX_SITE_LENGTH = 253;

/** The site a browser step went to: its host without `www.`. */
const StepSite = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_SITE_LENGTH));

/**
 * One step of a batch: its action, the site it went to when it named an
 * address, and, for an action that ran, what it did as its host told
 * (`did`, `BrowserActDid`).
 */
export const BatchStepBrowser = Schema.Struct({
  action: OpenLiterals(BrowserStepAction.literals),
  site: Schema.optionalKey(StepSite),
  did: Schema.optionalKey(BrowserActDid),
});
export type BatchStepBrowser = typeof BatchStepBrowser.Type;

/**
 * How far a batch got, as the server saw it: how many of its steps finished
 * (`done`), and, when it stopped short, why the step after them did not:
 * it `failed`, the person took the tab before it ran (`person`), or the
 * call's time ran out (`time`). Nothing after that step ran. A reason added
 * after this build decodes as `unknown`, which a client says as stopped.
 */
export const BatchRan = Schema.Struct({
  done: NonNegativeInt.check(Schema.isLessThanOrEqualTo(MAX_BROWSER_BATCH_STEPS)),
  stopped: Schema.optionalKey(OpenLiterals(["failed", "person", "time"])),
});
export type BatchRan = typeof BatchRan.Type;

/**
 * A `browser` step's action, and the site it went to when the step named an
 * address. A `batch` lists its steps, read from its call, and once it ran,
 * how far it got (`ran`), which the server adds; absent while it runs, and
 * when the server could not tell which call was the step's. An action of
 * `browser_act`, once it ran, says what it did as its host told (`did`): the
 * element by its name, never what was typed; absent while it runs, from a
 * step before 0.27, and where the host could not tell. An action added after
 * this build decodes as `unknown`, which a client words as using the browser.
 */
export const StepBrowser = Schema.Struct({
  action: OpenLiterals(BrowserStepAction.literals),
  site: Schema.optionalKey(StepSite),
  did: Schema.optionalKey(BrowserActDid),
  steps: Schema.optionalKey(
    Schema.NonEmptyArray(BatchStepBrowser).check(Schema.isMaxLength(MAX_BROWSER_BATCH_STEPS)),
  ),
  ran: Schema.optionalKey(BatchRan),
});
export type StepBrowser = typeof StepBrowser.Type;

/** The longest a `phone` step's `about` is: a longer one is cut, with an ellipsis. */
export const MAX_PHONE_STEP_ABOUT = 200;

/**
 * What a `phone` step did on the person's phone, so they see what a bot read
 * there or wrote: the action (`PhoneAction`), and, once the phone answered,
 * the phone by its device's name, what it was about in a line, and how many
 * it read. `about` is what the phone itself answered where it said: the
 * titles of the events read, the names of the contacts found, the event or
 * contact as the phone keeps it after a change, the photo's file name, the
 * album a search kept to; the words a search looked for when it found
 * nothing; the text a bot copied. A location step says none of where the
 * phone is. An action added after this build decodes as `unknown`, which a
 * client words as using the phone.
 */
export const StepPhone = Schema.Struct({
  action: OpenLiterals(PHONE_ACTIONS),
  phone: Schema.optionalKey(Label),
  about: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_PHONE_STEP_ABOUT)),
  ),
  count: Schema.optionalKey(NonNegativeInt),
});
export type StepPhone = typeof StepPhone.Type;

/** The longest a `computer` step's `about` is: a longer one is cut, with an ellipsis. */
export const MAX_COMPUTER_STEP_ABOUT = 500;

/** The most of a command's output a `computer` step keeps: its end. */
export const MAX_COMPUTER_STEP_OUTPUT = 8 * 1024;

/**
 * What a `computer` step did on a computer of the person's (decision 0143):
 * the action (`ComputerAction`), and once the computer answered, the
 * computer by its device's name; what it was about, the command run or the
 * path worked on; for a command, how it ended (`exitCode`, null when it was
 * stopped) and the end of its output, which a client shows folded under the
 * step; for a listing, how many entries. An action added after this build
 * decodes as `unknown`, which a client words as using the computer.
 */
export const StepComputer = Schema.Struct({
  action: OpenLiterals(COMPUTER_ACTIONS),
  computer: Schema.optionalKey(Label),
  about: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_COMPUTER_STEP_ABOUT)),
  ),
  exitCode: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  output: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(MAX_COMPUTER_STEP_OUTPUT))),
  count: Schema.optionalKey(NonNegativeInt),
});
export type StepComputer = typeof StepComputer.Type;

/**
 * The steps a running turn's work is on now, as one: what they are and how
 * many in a row, by the rules of `stepRunKey` (`workRun.ts`). A bot's line
 * says it: "Using the browser · 7 times".
 */
export const WorkRun = Schema.Struct({
  kind: OpenLiterals(WorkStepKind.literals),
  tool: StepTool,
  count: PositiveInt,
});
export type WorkRun = typeof WorkRun.Type;

/** The most steps a plan carries: a longer one keeps its first steps (decision 0070). */
export const MAX_PLAN_STEPS = 100;

/** The longest a plan step's text is: a longer one is cut, with an ellipsis. */
export const MAX_PLAN_STEP_LENGTH = 300;

/**
 * Where a step of a plan stands: still to do, being done now, or done. A
 * status added after this build decodes as `unknown`, which a client shows
 * as a step still to do.
 */
export const PlanStepStatus = Schema.Literals(["pending", "running", "done"]);
export type PlanStepStatus = typeof PlanStepStatus.Type;

/** One line of a plan, in the bot's own words. */
export const PlanStep = Schema.Struct({
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_PLAN_STEP_LENGTH)),
  status: OpenLiterals(PlanStepStatus.literals),
});
export type PlanStep = typeof PlanStep.Type;

/**
 * A turn's plan as it stands: the checklist the bot keeps of what it is
 * doing, from its harness's list of what is left to do. A newer plan of the
 * same turn replaces it whole; a turn that ended keeps the last one. Steps
 * are in the bot's order, and carry no id: a plan is told whole each time.
 */
export const Plan = Schema.Struct({
  steps: Schema.NonEmptyArray(PlanStep).check(Schema.isMaxLength(MAX_PLAN_STEPS)),
});
export type Plan = typeof Plan.Type;

/** The most little ones a turn's work lists by name; `LittleOnes` counts the rest. */
export const MAX_LITTLE_ONES = 16;

/** The longest a little one's label is: a few words, never its instructions. */
export const MAX_LITTLE_ONE_LABEL_LENGTH = 80;

/** A little one, stable for its turn. */
export const LittleOneId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)).pipe(
  Schema.brand("LittleOneId"),
);
export type LittleOneId = typeof LittleOneId.Type;

/**
 * How a little one's work stands. `failed` covers work that was stopped, as
 * well as work that went wrong: the bot tells which in its message. A status
 * added after this build decodes as `unknown`, which a client shows as
 * ended.
 */
export const LittleOneStatus = Schema.Literals(["working", "done", "failed"]);
export type LittleOneStatus = typeof LittleOneStatus.Type;

/**
 * Part of a turn's work the bot handed to a copy of itself that works beside
 * it at the same time (a subagent of its harness, or a task the engine
 * delegated): what clients draw as one of the bot's little ones. It has no
 * name and no conversation of its own, and never carries what it found: the
 * bot tells the result. Its history, what it was asked, what it did and what
 * it found, is read on its own with `work.littleOne` (decision 0140).
 */
export const LittleOne = Schema.Struct({
  id: LittleOneId,
  /**
   * What it does, in a few words: the short description the harness gave
   * the subagent, or a short label made from the start of its instructions,
   * never the instructions themselves. Null when the engine gave neither,
   * which a client words in the operator's language.
   */
  label: Schema.NullOr(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_LITTLE_ONE_LABEL_LENGTH)),
  ),
  status: OpenLiterals(LittleOneStatus.literals),
  startedAt: Schema.DateTimeUtc,
  /** Null while it works. */
  finishedAt: Schema.NullOr(Schema.DateTimeUtc),
  /**
   * While it works, the last thing it said of how far it got, when the
   * engine reports that: one line, cleaned.
   */
  progress: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  /**
   * Its history can be read (`work.littleOne`): while it works, from the
   * engine; once it ended, as the server saved it then. Absent when the engine
   * gives no history to read, when the history could not be read as it ended,
   * and from a server that predates it.
   */
  opens: Schema.optionalKey(Schema.Literal(true)),
});
export type LittleOne = typeof LittleOne.Type;

/**
 * Every little one of a turn, nested ones flattened into the turn's, in the
 * order they started. A turn with more than `MAX_LITTLE_ONES` keeps in `ones`
 * every one still working, then those that ended last. `working` and `total`
 * count all of them, those left out of `ones` too, so a client that shows a
 * few says how many more there are.
 */
export const LittleOnes = Schema.Struct({
  ones: Schema.Array(LittleOne).check(Schema.isMaxLength(MAX_LITTLE_ONES)),
  working: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type LittleOnes = typeof LittleOnes.Type;

/**
 * A turn's plan and its little ones, shown only to the turn's audience: in
 * the bot's conversation on the turn's work fold (`WorkFoldEntry.work`), in
 * a room by the member whose turn it is (`Room.memberWork`). Null `plan` and
 * no little ones are never sent: a turn with neither has no `TurnWork`.
 */
export const TurnWork = Schema.Struct({
  plan: Schema.NullOr(Plan),
  littleOnes: LittleOnes,
});
export type TurnWork = typeof TurnWork.Type;
