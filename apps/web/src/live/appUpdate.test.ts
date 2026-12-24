// SPDX-License-Identifier: AGPL-3.0-or-later
import type { UpdateStatus } from "@j3-bots/desktop-bridge";
import { expect, it, vi } from "vite-plus/test";

/** The desktop app, as its page reaches it: what the test has it report, and nothing of its own. */
const app = vi.hoisted(() => {
  const listeners: Array<(status: UpdateStatus) => void> = [];
  return {
    report: (status: UpdateStatus) => {
      for (const listener of listeners) listener(status);
    },
    desktop: {
      onUpdate: (listener: (status: UpdateStatus) => void) => {
        listeners.push(listener);
      },
      updateStatus: () => Promise.resolve(null),
      checkForUpdates: () => undefined,
      restartToUpdate: () => undefined,
    },
  };
});
vi.mock("./desktop", () => ({ desktop: app.desktop }));

const { installDesktopUpdate } = await import("./appUpdate");

const version = "0.30.0";
const report = (phase: UpdateStatus["phase"]) =>
  app.report({ current: "0.29.0", channel: "stable", phase, automatic: true });

it("updating the app ends once the restart into it is called off", async () => {
  report({ _tag: "downloaded", version, restart: "offered" });
  const update = installDesktopUpdate();
  report({ _tag: "installing", version });
  report({ _tag: "downloaded", version, restart: "offered" });
  expect(await update).toBe("failed");
});
