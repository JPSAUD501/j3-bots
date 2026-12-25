// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import type { BotDetailsPage } from "@j3-bots/client-runtime/presentation";
import { AttachmentId, type BotFile, EntryId } from "@j3-bots/contracts";
import { act, createRef } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { RosterProvider } from "../app/context";
import { createTestRoot } from "../app/testRoot";
import { SAMPLE_NOW, sampleTeam } from "../gallery/sample";
import { BotDetails, type BotDetailsIntents, botSettings } from "./DetailsPanel";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

// The stored preferences follow the system's theme, which a page reads off `window` as it loads.
vi.mock("../preferences/preferences", () => ({
  usePreferences: () => ({ appearance: "system", language: "en", theme: "light" }),
}));

const team = sampleTeam(SAMPLE_NOW);
const nothing = () => {};
const intents: BotDetailsIntents = {
  setRoutineEnabled: nothing,
  openRoutine: nothing,
  openAttachment: nothing,
  openMemoryFile: nothing,
  setBrowser: nothing,
  stop: nothing,
  forceStop: nothing,
  show: nothing,
  freshStart: nothing,
  deleteBot: nothing,
  shareTemplate: nothing,
  openConnectors: nothing,
  openPair: nothing,
  openApp: nothing,
};

/** Five files the bot sent, newest first. */
const files: ReadonlyArray<BotFile> = ["a", "b", "c", "d", "e"].map((name) => ({
  attachment: {
    id: AttachmentId.make(`file-${name}`),
    name: `${name}.pdf`,
    mediaType: "application/pdf",
    size: 1_000,
  },
  entryId: EntryId.make(`entry-${name}`),
  createdAt: SAMPLE_NOW,
}));

// The settings are not part of the app's first load.
beforeAll(async () => {
  await botSettings.preload();
}, 60_000);

let root: Root;
let container: HTMLElement;
let pages: Array<BotDetailsPage>;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
  pages = [];
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = undefined;
});

const show = (page: BotDetailsPage, heading = createRef<HTMLHeadingElement>()) =>
  act(() =>
    root.render(
      <RosterProvider roster={team.roster} engine={team.engine}>
        <BotDetails
          bot={team.bots.scout}
          routines={[]}
          files={files}
          memory={[]}
          connectors={[]}
          teammates={[]}
          apps={[]}
          page={page}
          onPage={(to) => pages.push(to)}
          modelName={null}
          browserHost={null}
          intents={intents}
          stale={false}
          stopShortcut={{ label: "Ctrl .", aria: "Control+Period" }}
          onClose={nothing}
          headingRef={heading}
        />
      </RosterProvider>,
    ),
  );

const button = (label: string) => {
  const found = [...container.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === label || b.textContent === label,
  );
  if (found === undefined) throw new Error(`No ${label} button`);
  return found;
};

const fileRows = () =>
  [...container.querySelectorAll("button")].filter((b) =>
    b.getAttribute("aria-label")?.endsWith(".pdf"),
  );

describe("a bot's details", () => {
  it("list three files, and See all opens them all on a page with Back", () => {
    show("main");
    expect(fileRows()).toHaveLength(3);

    act(() => button("See all 5 files").click());
    expect(pages).toEqual(["files"]);

    show("files");
    expect(fileRows()).toHaveLength(5);
    act(() => button("Back to the details").click());
    expect(pages).toEqual(["files", "main"]);
  });

  it("give the focus to the page opened, and back to what opened it", () => {
    const heading = createRef<HTMLHeadingElement>();
    show("main", heading);
    act(() => button("See all 5 files").focus());

    show("files", heading);
    expect(document.activeElement).toBe(heading.current);
    expect(heading.current?.textContent).toBe("Files");

    show("main", heading);
    expect(document.activeElement).toBe(button("See all 5 files"));
  });

  it("open their settings from the row at the end of the first page", () => {
    show("main");
    act(() => button("Settings").click());
    expect(pages).toEqual(["settings"]);

    show("settings");
    expect(container.textContent).toContain("Can browse the web");
    expect(container.textContent).toContain(`Delete ${team.bots.scout.profile.name}`);
  });
});
