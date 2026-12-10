// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type CredentialFill,
  EntryId,
  EntryOrder,
  type FormFill,
  SecretId,
  SiteOrigin,
  type WorkFoldEntry,
  type WorkStep,
  WorkStepId,
} from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { phoneStepWords } from "@j3-bots/i18n/phone-steps";
import { at, context, plain } from "../../test/fixtures.ts";
import { batchParts } from "../presentation/browserBatch.ts";
import { workRows } from "../presentation/workRuns.ts";
import {
  activityText,
  batchMarkText,
  batchStopText,
  fillDetail,
  formFillDetail,
  runFailedText,
  runningLine,
  runText,
  stepDetail,
  stepMark,
  stepOutput,
  stepProgress,
  stepText,
  workDoneText,
  workFoldTitle,
} from "./work.ts";

const ctx = context("2026-11-20T15:00:00Z", "en", {});

const fold = (status: WorkFoldEntry["status"]): WorkFoldEntry => ({
  _tag: "work-fold",
  id: EntryId.make("fold"),
  order: EntryOrder.make(1),
  author: { _tag: "system" },
  createdAt: at("2026-11-20T14:00:00Z"),
  turnStartedAt: null,
  status,
  stepCount: 3,
  apps: [],
  work: null,
  run: null,
});

const finished = (ending: "completed" | "interrupted" | "failed") =>
  fold({ _tag: "finished", finishedAt: at("2026-11-20T14:01:12Z"), ending });

describe("workFoldTitle", () => {
  it("says the turn works, then how it ended", () => {
    expect(workFoldTitle(fold({ _tag: "running" }), ctx)).toBe("Working");
    expect(workFoldTitle(finished("completed"), ctx)).toBe("Worked");
    expect(workFoldTitle(finished("interrupted"), ctx)).toBe("Stopped");
    expect(workFoldTitle(finished("failed"), ctx)).toBe("Failed");
    const ptBR = context("2026-11-20T15:00:00Z", "pt-BR", {});
    expect(workFoldTitle(finished("completed"), ptBR)).toBe("Trabalhou");
  });
});

describe("workDoneText", () => {
  it("says a turn stopped or failed before its first step did only that", () => {
    expect(workDoneText(null, "interrupted", ctx.i18n)).toBe("Stopped");
    expect(workDoneText(null, "failed", ctx.i18n)).toBe("Failed");
    expect(workDoneText(null, null, ctx.i18n)).toBe("Did some work");
    const ran = { kind: "command", tool: null, label: "git status" } as const;
    expect(workDoneText(ran, "interrupted", ctx.i18n)).toBe("Ran a command");
  });
});

describe("a step in plain words", () => {
  const step = (
    kind: WorkStep["kind"],
    label: string,
    status: WorkStep["status"] = "completed",
    tool: WorkStep["tool"] = null,
  ): WorkStep => ({
    id: WorkStepId.make(`${kind}-${status}`),
    kind,
    tool,
    label,
    status,
    startedAt: at("2026-11-20T14:00:00Z"),
    finishedAt: status === "running" ? null : at("2026-11-20T14:00:05Z"),
  });
  const powershell = String.raw`"C:\WINDOWS\System32\WindowsPowerShell\v1.0\powershell.exe" -Command Get-ChildItem`;

  it("says what each kind of step does and did, never its command, path or search", () => {
    const said = (kind: WorkStep["kind"], label: string) => [
      stepText(step(kind, label, "running"), true, ctx.i18n),
      stepText(step(kind, label), true, ctx.i18n),
    ];
    expect(said("command", powershell)).toEqual(["Running a command", "Ran a command"]);
    expect(said("edit", "/home/someone/notes.md")).toEqual(["Editing a file", "Edited a file"]);
    expect(said("read", "src/app.ts")).toEqual(["Reading a file", "Read a file"]);
    expect(said("search", "TODO in src")).toEqual(["Searching its files", "Searched its files"]);
    expect(said("web", "plumbers near me")).toEqual(["Searching the web", "Searched the web"]);
    expect(said("other", "something")).toEqual(["Working", "Did some work"]);
    const ptBR = context("2026-11-20T15:00:00Z", "pt-BR", {});
    expect(stepText(step("command", powershell, "running"), true, ptBR.i18n)).toBe(
      "Rodando um comando",
    );
  });

  it("names a tool in J3 Bots' words, or one it cannot name by the tool's own name", () => {
    expect(stepText(step("tool", "Read a web page", "running", "web-page"), true, ctx.i18n)).toBe(
      "Reading a web page",
    );
    expect(plain(stepText(step("tool", "Create issue"), true, ctx.i18n))).toBe(
      "Used “Create issue”",
    );
  });

  it("says and marks a step running only while its turn runs", () => {
    const running = step("command", powershell, "running");
    expect(stepMark(running, true)).toBe("running");
    // Work the turn handed off, still going after it ended: done as far as the turn shows.
    expect(stepText(running, false, ctx.i18n)).toBe("Ran a command");
    expect(stepMark(running, false)).toBeNull();
    expect(stepMark(step("command", powershell, "failed"), false)).toBe("failed");
  });

  it("keeps what the step worked on as its detail, one step in", () => {
    expect(stepDetail(step("command", powershell))).toBe(powershell);
    expect(stepDetail(step("read", "src/app.ts"))).toBe("src/app.ts");
    expect(stepDetail(step("tool", "Create issue"))).toBeNull();
  });

  it("says the roster's summary of a turn the same way", () => {
    const edited = { kind: "edit", tool: null, label: "/home/someone/notes.md" } as const;
    expect(workDoneText(edited, null, ctx.i18n)).toBe("Edited a file");
  });
});

describe("a connector's skill", () => {
  const skill = { name: "invoices", connector: "Billing" };
  const step = (status: WorkStep["status"], named: boolean): WorkStep => ({
    id: WorkStepId.make("step"),
    kind: "tool",
    tool: "connector-skill",
    label: "Used a connector's skill",
    status,
    startedAt: at("2026-11-20T14:00:00Z"),
    finishedAt: status === "running" ? null : at("2026-11-20T14:00:01Z"),
    ...(named ? { skill } : {}),
  });

  it("names the skill and its connector while it is used and once it was", () => {
    expect(plain(stepText(step("running", true), true, ctx.i18n))).toBe(
      "Using the skill invoices from Billing",
    );
    expect(plain(stepText(step("completed", true), true, ctx.i18n))).toBe(
      "Used the skill invoices from Billing",
    );
    const working = {
      activity: null,
      activityKind: "tool",
      tool: "connector-skill",
      skill,
    } as const;
    expect(plain(activityText(working, ctx.i18n))).toBe("Using the skill invoices from Billing");
    const summary = { kind: "tool", tool: "connector-skill", label: "x", skill } as const;
    expect(plain(workDoneText(summary, null, ctx.i18n))).toBe(
      "Used the skill invoices from Billing",
    );
  });

  it("says only that a connector's skill was used when the step does not name it", () => {
    expect(stepText(step("completed", false), true, ctx.i18n)).toBe("Used a connector’s skill");
  });
});

describe("a login's fill", () => {
  const step = (fill: CredentialFill): WorkStep => ({
    id: WorkStepId.make("step"),
    kind: "tool",
    tool: "login",
    label: "Filled a saved login",
    status: fill.outcome._tag === "filled" ? "completed" : "failed",
    startedAt: at("2026-11-20T14:00:00Z"),
    finishedAt: at("2026-11-20T14:00:01Z"),
    fill,
  });
  const fill = (outcome: CredentialFill["outcome"], origin: string | null): CredentialFill => ({
    name: "github-work",
    secretId: null,
    field: "password",
    origin: origin === null ? null : SiteOrigin.make(origin),
    outcome,
  });

  it("names the login and the field, and whether it was filled", () => {
    const done = fill({ _tag: "filled", submitted: true }, "https://github.com");
    expect(stepText(step(done), true, ctx.i18n)).toBe("Filled the password of github-work");
    expect(fillDetail(done, ctx.i18n)).toBe("On https://github.com, then sent the form.");
    const refused = fill({ _tag: "refused", reason: "no-tab" }, "https://github.com");
    expect(stepText(step(refused), true, ctx.i18n)).toBe("Didn’t fill the password of github-work");
  });

  it("shows the page a refused fill was asked on, as the server checked it", () => {
    const lookalike = fill({ _tag: "refused", reason: "origin" }, "https://xn--gthub-zsa.com");
    expect(fillDetail(lookalike, ctx.i18n)).toBe(
      "The page, https://xn--gthub-zsa.com, isn’t one of the login’s sites.",
    );
    expect(fillDetail(fill({ _tag: "refused", reason: "origin" }, null), ctx.i18n)).toBe(
      "The page isn’t one of the login’s sites.",
    );
  });
});

describe("a form's fill", () => {
  const step = (formFill: FormFill): WorkStep => ({
    id: WorkStepId.make("step"),
    kind: "tool",
    tool: "form",
    label: "Filled a form",
    status: formFill.outcome._tag === "filled" ? "completed" : "failed",
    startedAt: at("2026-11-20T14:00:00Z"),
    finishedAt: at("2026-11-20T14:00:01Z"),
    formFill,
  });
  const fill = (
    name: string,
    kind: FormFill["kind"],
    outcome: FormFill["outcome"],
    found = true,
  ): FormFill => ({
    name,
    secretId: found ? SecretId.make("sec_formfillaaaaaaaa") : null,
    kind,
    origin: SiteOrigin.make("https://shop.example.com"),
    outcome,
  });

  it("names the address or the card it was filled with", () => {
    expect(
      stepText(step(fill("home", "address", { _tag: "filled", fields: 6 })), true, ctx.i18n),
    ).toBe("Filled a form with the address home");
    const card = fill("visa", "card", { _tag: "filled", fields: 3 });
    expect(stepText(step(card), true, ctx.i18n)).toBe("Filled a form with the card visa");
    expect(formFillDetail(card, ctx.i18n)).toBe("3 fields, on https://shop.example.com.");
    expect(
      formFillDetail(fill("visa", "card", { _tag: "refused", reason: "field" }), ctx.i18n),
    ).toBe("The focused field wasn’t one a card goes into.");
  });

  it("says neither address nor card for a name none answered to", () => {
    const unknown = fill("visa", "address", { _tag: "refused", reason: "unknown-secret" }, false);
    expect(stepText(step(unknown), true, ctx.i18n)).toBe("Didn’t fill a form with visa");
    expect(formFillDetail(unknown, ctx.i18n)).toBe(
      "No saved address or card by that name may be used by this bot.",
    );
  });
});

describe("a run of steps alike", () => {
  const step = (n: number, fields: Partial<WorkStep>): WorkStep => ({
    id: WorkStepId.make(`run-${n}`),
    kind: "tool",
    tool: "browser",
    label: "Used the browser",
    status: "completed",
    startedAt: at(`2026-11-20T14:00:0${n}Z`),
    finishedAt: at(`2026-11-20T14:00:0${n}Z`),
    ...fields,
  });
  const run = (steps: ReadonlyArray<WorkStep>, turnRuns = false) => {
    const [row] = workRows(steps, [], turnRuns);
    if (row?._tag !== "run") throw new Error("not a run");
    return row;
  };
  const ptBR = context("2026-11-20T15:00:00Z", "pt-BR", {}).i18n;

  it("says the tool and how many times, and how many failed", () => {
    const browsing = run([step(1, {}), step(2, { status: "failed" }), step(3, {})]);
    expect(runText(browsing, ptBR)).toBe("Usou o navegador 3 vezes");
    expect(runFailedText(browsing, ptBR)).toBe("1 falhou");
    const live = run([step(1, {}), step(2, { status: "running", finishedAt: null })], true);
    expect(runText(live, ctx.i18n)).toBe("Using the browser · 2 times");
  });

  it("counts commands, and the files read, each once", () => {
    const command = { kind: "command", tool: null } as const;
    expect(runText(run([step(1, command), step(2, command)]), ctx.i18n)).toBe("Ran 2 commands");
    const read = (n: number, path: string) => step(n, { kind: "read", tool: null, label: path });
    expect(runText(run([read(1, "a.ts"), read(2, "b.ts"), read(3, "a.ts")]), ctx.i18n)).toBe(
      "Read 2 files",
    );
    expect(runText(run([read(1, "a.ts"), read(2, "a.ts")]), ctx.i18n)).toBe("Read a file 2 times");
  });

  it("says what a browser step did and where, or only that it used the browser", () => {
    const went = step(1, { browser: { action: "navigate", site: "shop.example" } });
    expect(stepText(went, false, ptBR)).toBe("Foi para uma página");
    expect(stepDetail(went)).toBe("shop.example");
    expect(stepText(step(2, { browser: { action: "unknown" } }), false, ptBR)).toBe(
      "Usou o navegador",
    );
  });

  it("says what a browser action did to which element, once it ran", () => {
    const did = (
      action: NonNullable<WorkStep["browser"]>["action"],
      done: NonNullable<NonNullable<WorkStep["browser"]>["did"]>,
      status: WorkStep["status"] = "completed",
    ) => step(1, { status, browser: { action, did: done } });
    const box = (checked?: boolean) => ({
      target: {
        role: "checkbox",
        name: "Só voos diretos",
        ...(checked === undefined ? {} : { checked }),
      },
    });
    expect(stepText(did("click", box(true)), false, ptBR)).toBe("Marcou “Só voos diretos”");
    expect(stepText(did("click", box(false)), false, ctx.i18n)).toBe("Unchecked “Só voos diretos”");
    expect(stepText(did("click", box()), false, ptBR)).toBe("Clicou em “Só voos diretos”");
    const turnedOn = { target: { role: "switch", name: "Alerts", checked: true } };
    expect(stepText(did("click", turnedOn), false, ctx.i18n)).toBe("Turned on “Alerts”");
    const buy = { target: { role: "button", name: "Comprar" } };
    expect(stepText(did("click", buy), false, ptBR)).toBe("Clicou em “Comprar”");
    const email = { target: { role: "textbox", name: "E-mail" } };
    expect(stepText(did("type", email), false, ptBR)).toBe("Escreveu em “E-mail”");
    const month = { target: { role: "combobox", name: "Mês" }, option: "Março" };
    expect(stepText(did("select", month), false, ptBR)).toBe("Escolheu “Março” em “Mês”");
    const moved = {
      target: { role: "listitem", name: "Card" },
      to: { role: "list", name: "Done" },
    };
    expect(stepText(did("drag", moved), false, ctx.i18n)).toBe("Dragged “Card” to “Done”");
    expect(stepText(did("press", { key: "Control+a" }), false, ctx.i18n)).toBe("Pressed Ctrl+A");
    expect(stepText(did("press", { key: "ArrowDown" }), false, ptBR)).toBe("Apertou ↓");
    // While it runs, and where nothing names the element, it says what it did on the page.
    expect(stepText(did("click", buy, "running"), true, ptBR)).toBe("Clicando na página");
    expect(stepText(did("press", {}), false, ptBR)).toBe("Apertou uma tecla na página");
  });

  it("names a batch's steps by what each did", () => {
    const batch = step(1, {
      browser: {
        action: "batch",
        steps: [
          { action: "type", did: { target: { role: "textbox", name: "E-mail" } } },
          { action: "click" },
        ],
        ran: { done: 2 },
      },
    });
    const parts = batchParts(batch)?.parts.map((part) => stepText(part.step, false, ptBR));
    expect(parts).toEqual(["Escreveu em “E-mail”", "Clicou na página"]);
  });

  it("counts a browser batch's steps, and says where it stopped short and why", () => {
    const steps = [{ action: "navigate" }, { action: "click" }, { action: "type" }] as const;
    const batch = (status: WorkStep["status"]) =>
      step(1, { status, browser: { action: "batch", steps: [...steps] } });
    expect(stepText(batch("completed"), false, ctx.i18n)).toBe("Used the browser · 3 steps");
    expect(stepText(batch("running"), true, ptBR)).toBe("Usando o navegador · 3 passos");
    // One whose call did not name its steps says only that it used the browser.
    expect(stepText(step(2, { browser: { action: "batch" } }), false, ctx.i18n)).toBe(
      "Used the browser",
    );
    expect(batchStopText({ at: 2, why: "failed" }, ctx.i18n)).toBe("step 2 failed");
    expect(batchStopText({ at: 3, why: "person" }, ptBR)).toBe("parou no passo 3");
    const person = { at: 2, why: "person" } as const;
    expect(batchMarkText("stopped", person, ctx.i18n)).toBe("You used the tab");
    expect(batchMarkText("stopped", { at: 2, why: "time" }, ctx.i18n)).toBe("Out of time");
    expect(batchMarkText("stopped", { at: 2, why: "unknown" }, ctx.i18n)).toBe("Stopped");
    expect(batchMarkText("notRun", person, ptBR)).toBe("Não rodou");
    expect(batchMarkText("completed", null, ctx.i18n)).toBeNull();
  });

  it("says what a phone step read or wrote there, and on which phone", () => {
    const phone = (
      n: number,
      fields: NonNullable<WorkStep["phone"]>,
      status: WorkStep["status"] = "completed",
    ) => step(n, { tool: "phone", label: "Used the phone", status, phone: fields });
    const found = phone(1, {
      action: "contacts.search",
      phone: "Pixel",
      about: "Ana Lima, Rui Lima",
      count: 2,
    });
    const words = phoneStepWords("pt-BR");
    expect(stepText(found, false, ptBR, words)).toBe("Achou 2 contatos");
    expect(stepDetail(found)).toBe("Ana Lima, Rui Lima · Pixel");
    const added = phone(2, { action: "calendar.create", phone: "Pixel", about: "Dentista" });
    expect(stepText(added, false, ptBR, words)).toBe("Criou um evento na agenda");
    expect(stepDetail(added)).toBe("Dentista · Pixel");
    // Before the phone answered, only what the tool asks.
    expect(stepText(phone(3, { action: "contacts.search" }, "running"), true, ptBR, words)).toBe(
      "Procurando contatos",
    );
    expect(stepDetail(phone(3, { action: "contacts.search" }))).toBeNull();
    expect(stepText(phone(4, { action: "unknown" }), false, ptBR, words)).toBe("Usou o celular");
    // Until its words load, it says it used the phone.
    expect(stepText(found, false, ptBR)).toBe("Usou o celular");
  });

  it("says what a computer step did and on which computer, its last line while it runs, and its output once it ended", () => {
    const computer = (
      n: number,
      fields: NonNullable<WorkStep["computer"]>,
      more: Partial<WorkStep> = {},
    ) => step(n, { tool: "computer", label: "Used a computer", computer: fields, ...more });
    const running = computer(
      1,
      { action: "run", computer: "Studio PC", about: "npm test" },
      { status: "running", progress: "✓ links" },
    );
    expect(stepText(running, true, ptBR)).toBe("Rodando um comando em Studio PC");
    expect(stepDetail(running)).toBe("npm test");
    expect(stepProgress(running, true)).toBe("✓ links");
    // Once its turn ended, it is no longer going on.
    expect(stepProgress(running, false)).toBeNull();
    expect(stepOutput(running, ptBR)).toBeNull();

    const failed = computer(2, {
      action: "run",
      computer: "Studio PC",
      about: "npm test",
      exitCode: 1,
      output: "1 failed\n",
    });
    expect(stepText(failed, false, ptBR)).toBe("Rodou um comando em Studio PC");
    expect(stepOutput(failed, ptBR)).toEqual({
      text: "1 failed\n",
      ending: "Terminou com o código 1",
    });
    const stopped = computer(3, { action: "run", computer: "Studio PC", exitCode: null });
    expect(stepOutput(stopped, ptBR)).toEqual({ text: "", ending: "Parou antes de terminar" });
    const quiet = computer(4, { action: "run", computer: "Studio PC", exitCode: 0, output: "" });
    expect(stepOutput(quiet, ptBR)).toBeNull();

    const read = computer(5, { action: "read", computer: "Studio PC", about: "notes.md" });
    expect(stepText(read, false, ptBR)).toBe("Leu um arquivo em Studio PC");
    // Before the server said which computer, only that it used one.
    expect(stepText(computer(6, { action: "run" }), false, ptBR)).toBe("Usou um computador");
  });

  it("counts the run on a working bot's line only while its step is of the run", () => {
    const working = {
      activity: "Used the browser",
      activityKind: "tool",
      tool: "browser",
    } as const;
    const browsing = { kind: "tool", tool: "browser", count: 7 } as const;
    expect(runningLine(working, browsing, ptBR)).toBe("Usando o navegador · 7 vezes");
    expect(runningLine(working, { ...browsing, count: 1 }, ptBR)).toBeNull();
    expect(runningLine(working, { kind: "command", tool: null, count: 3 }, ptBR)).toBeNull();
  });
});
