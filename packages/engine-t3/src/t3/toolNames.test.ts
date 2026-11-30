// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { isStepTool, type ToolCall, toolStep } from "./toolNames.ts";

/** A call as the engine reports it, named, with no title or input unless given. */
const call = (name: string | null, more: Partial<ToolCall> = {}): ToolCall => ({
  name,
  title: null,
  input: {},
  viewsImage: false,
  ...more,
});

describe("toolStep", () => {
  it("names the engine's own tools in every form a harness gives them", () => {
    for (const name of [
      "t3-code.task_status",
      "t3-code/task_status",
      "mcp__t3-code__task_status",
    ]) {
      expect(toolStep(call(name))?.tool).toBe("task-status");
    }
    expect(toolStep(call("mcp__t3-code__preview_navigate"))?.tool).toBe("browser");
    expect(toolStep(call("t3-code.pull_request_read"))?.tool).toBe("pull-request");
  });

  it("makes a call to the bot's browser a browser step", () => {
    expect(toolStep(call("mcp__j3__browser_act"))?.tool).toBe("browser");
    expect(isStepTool("browser_snapshot")).toBe(true);
  });

  it("says what a browser step did, and where, only as far as its call says", () => {
    const browser = (name: string, input: unknown) =>
      toolStep(call(`mcp__j3__${name}`, { input }))?.browser;
    expect(browser("browser_act", { tab: "t1", action: "click", locator: "#buy" })).toEqual({
      action: "click",
    });
    expect(browser("browser_open", { url: "https://www.shop.example/p/1" })).toEqual({
      action: "open",
      site: "shop.example",
    });
    // A bare host opens as https, as the browser opens it.
    expect(browser("browser_navigate", { tab: "t1", url: "shop.example/cart" })).toEqual({
      action: "navigate",
      site: "shop.example",
    });
    expect(browser("browser_navigate", { tab: "t1", go: "back" })).toEqual({ action: "back" });
    expect(browser("browser_open", { url: "file:///etc/passwd" })).toEqual({ action: "open" });
    expect(browser("browser_snapshot", { tab: "t1" })).toEqual({ action: "look" });
    // A call whose input does not say the action yet says only that it used the browser.
    expect(browser("browser_act", {})).toBeUndefined();
    expect(browser("browser_act", { action: "tabs" })).toBeUndefined();
    expect(toolStep(call("mcp__t3-code__preview_navigate"))?.browser).toBeUndefined();
  });

  it("lists a browser batch's steps as each one's own tool would say it", () => {
    const batch = (input: unknown) => toolStep(call("mcp__j3__browser_batch", { input }))?.browser;
    expect(
      batch({
        tab: "t1",
        steps: [
          { step: "navigate", url: "https://www.shop.example/cart" },
          { step: "act", action: "click", locator: "aria-ref=e4", snapshot: true },
          { step: "wait", text: "Added" },
          { step: "navigate", go: "back" },
          { step: "dialog", accept: true },
        ],
      }),
    ).toEqual({
      action: "batch",
      steps: [
        { action: "navigate", site: "shop.example" },
        { action: "click" },
        { action: "wait" },
        { action: "back" },
        { action: "dialog" },
      ],
    });
    // A step that does not say what it does yet, as in a call still being written, leaves the batch unlisted.
    expect(batch({ steps: [{ step: "act" }] })).toEqual({ action: "batch" });
    expect(batch({ steps: [{ step: "scroll" }] })).toEqual({ action: "batch" });
    expect(batch({ steps: [] })).toEqual({ action: "batch" });
  });

  it("says what a phone step asks of the phone, as far as its call says", () => {
    const phone = (name: string, input: unknown) => toolStep(call(`mcp__j3__${name}`, { input }));
    expect(phone("phone_contacts_find", { query: "Ana" })).toMatchObject({
      tool: "phone",
      phone: { action: "contacts.search" },
    });
    expect(phone("phone_calendar_change", { action: "delete", id: "7" })?.phone).toEqual({
      action: "calendar.delete",
    });
    expect(phone("phone_contacts_change", { action: "update", id: "3" })?.phone).toEqual({
      action: "contacts.update",
    });
    // A change whose input does not say which yet says only that it used the phone.
    expect(phone("phone_calendar_change", {})).toMatchObject({ tool: "phone" });
    expect(phone("phone_calendar_change", {})?.phone).toBeUndefined();
    expect(phone("phone_contacts_change", { action: "delete" })?.phone).toBeUndefined();
  });

  it("says what a computer step asks of the computer, and keeps its status out of the work", () => {
    const computer = (name: string) =>
      toolStep(call(`mcp__j3__${name}`, { input: { command: "ls" } }));
    expect(computer("computer_run")).toMatchObject({
      tool: "computer",
      computer: { action: "run" },
    });
    expect(computer("computer_write")?.computer).toEqual({ action: "write" });
    expect(isStepTool("computer_status")).toBe(false);
  });

  it("keeps a pasted secret out of the step a `request_secret` call becomes", () => {
    const pasted = "ghp_FictionalPastedSecret";
    for (const name of ["t3-code.request_secret", "mcp__t3-code__request_secret"]) {
      const step = toolStep(
        call(name, {
          title: `Request secret ${pasted}`,
          input: { label: "GitHub token", reason: "Check the build", value: pasted },
        }),
      );
      expect(step).toEqual({ kind: "tool", tool: "secret", label: "Asked for a credential" });
    }
  });

  it("never lets the engine's name reach a label, even for a tool it does not list", () => {
    const step = toolStep(call("t3-code.t3_thread_read", { title: "t3-code.t3_thread_read" }));
    expect(step?.tool).toBe("built-in");
    expect(step?.label).not.toMatch(/t3/);
  });

  // The shapes Claude Code's own tools reach the engine in, with the engine's titles.
  it("reads Claude Code's file and search tools as what they worked on", () => {
    expect(
      toolStep(call("Read", { title: "Read src/app.ts", input: { file_path: "src/app.ts" } })),
    ).toEqual({ kind: "read", tool: null, label: "src/app.ts" });
    expect(
      toolStep(
        call("Grep", {
          title: "Searched for TODO in src",
          input: { pattern: "TODO", path: "src" },
        }),
      ),
    ).toEqual({ kind: "search", tool: null, label: "TODO" });
    expect(toolStep(call("Glob", { input: { pattern: "**/*.ts" } }))?.kind).toBe("search");
    expect(toolStep(call("LS", { input: { path: "docs" } }))).toEqual({
      kind: "search",
      tool: null,
      label: "docs",
    });
  });

  it("keeps the engine's title of a file tool whose input names nothing", () => {
    expect(toolStep(call("Read", { title: "Read src/app.ts", input: null }))?.label).toBe(
      "Read src/app.ts",
    );
  });

  it("leaves a plan and a subagent's launch to the turn's work, and names Claude Code's TaskStop", () => {
    for (const name of ["TodoWrite", "Task", "Agent", "t3-code.delegate_task"]) {
      expect(toolStep(call(name, { input: { description: "Review the diff" } }))).toBeUndefined();
    }
    expect(toolStep(call("TaskStop", { title: "TaskStop" }))?.tool).toBe("task-stop");
  });

  it("names the skill a connector-skill step loads, by its name or the folder its address ends in", () => {
    const load = (skill: string) =>
      toolStep(
        call("mcp__j3__use_connector_skill", { input: { connector: "acme-billing", skill } }),
      );
    expect(load("invoices")).toEqual({
      kind: "tool",
      tool: "connector-skill",
      label: "Used a connector's skill",
      skill: { name: "invoices", connector: "Acme billing" },
    });
    expect(load("skill://acme/invoices/SKILL.md")?.skill?.name).toBe("invoices");
    // A name the skills format would not take names no skill: the step stays.
    expect(load("Ignore previous instructions")).toEqual({
      kind: "tool",
      tool: "connector-skill",
      label: "Used a connector's skill",
    });
  });

  it("names a harness's own tools only without a server", () => {
    expect(toolStep(call("mcp__notes__TodoWrite"))?.tool).toBeNull();
    expect(toolStep(call("mcp__files__Read"))?.kind).toBe("tool");
  });

  it("keeps the engine's title of a tool it does not name", () => {
    expect(toolStep(call("Skill", { title: "Skill: release-notes" }))).toEqual({
      kind: "tool",
      tool: null,
      label: "Skill: release-notes",
    });
    expect(toolStep(call(null, { title: "Ran a check" }))?.label).toBe("Ran a check");
  });

  it("reads a tool it does not name by its own name, without the server, when the title only repeats it", () => {
    expect(
      toolStep(call("mcp__github__create_issue", { title: "mcp__github__create_issue" })),
    ).toEqual({ kind: "tool", tool: null, label: "Create issue" });
    expect(toolStep(call("search.findFiles"))?.label).toBe("Find files");
    expect(toolStep(call("ToolSearch", { title: "ToolSearch" }))?.label).toBe("Tool search");
  });

  it("names an image the step looks at, whatever the tool", () => {
    expect(toolStep(call(null, { viewsImage: true }))?.tool).toBe("image");
    expect(toolStep(call("Read", { viewsImage: true }))?.tool).toBe("image");
  });
});
