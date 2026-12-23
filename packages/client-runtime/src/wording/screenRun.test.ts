// SPDX-License-Identifier: AGPL-3.0-or-later
import { type EngineStatus, ProviderId, type ProviderStatus } from "@j3-bots/contracts";
import { createI18n } from "@j3-bots/i18n";
import { describe, expect, it } from "vite-plus/test";
import { screenAccountChoices } from "./screenRun.ts";

const en = createI18n("en");
describe("the accounts for a bot on the screen", () => {
  const account = (
    id: string,
    harness: ProviderStatus["harness"],
    enabled: boolean,
  ): ProviderStatus => ({
    id: ProviderId.make(id),
    name: id,
    harness,
    status: { _tag: "unavailable", checking: false, reason: "disabled" },
    models: [],
    usage: [],
    setup: { enabled, added: false, binaryPath: null, launchArguments: "", home: "" },
  });
  const engine = (...providers: ReadonlyArray<ProviderStatus>): EngineStatus => ({
    state: { _tag: "ready" },
    pinnedVersion: "0.1.12",
    providers,
  });

  it("are the Claude and ChatGPT ones that are on, and the chosen one even when it is off", () => {
    const status = engine(
      account("claude", "claude-code", true),
      account("codex", "codex", false),
      account("work", "claude-code", false),
      account("other", "other", true),
    );
    const ids = (chosen: ProviderId | null) =>
      screenAccountChoices(status, chosen, en).map(({ id }) => id);
    expect(ids(null)).toEqual([null, "claude"]);
    expect(ids(ProviderId.make("codex"))).toEqual([null, "claude", "codex"]);
  });

  it("are not offered while there is none to choose", () => {
    expect(screenAccountChoices(engine(account("other", "other", true)), null, en)).toEqual([]);
  });
});
