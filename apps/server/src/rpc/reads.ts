// SPDX-License-Identifier: AGPL-3.0-or-later
import type { J3Rpcs, MiniAppRpcs } from "@j3-bots/contracts";
import type * as RpcGroup from "effect/rpc/RpcGroup";

type Tag = (RpcGroup.Rpcs<typeof J3Rpcs> | MiniAppRpcs)["_tag"];

/**
 * The requests that only read, or write only what may be lost, and so are
 * answered at once. Every other one is answered when what it wrote is on the
 * disk (`RpcSocket.ts`): a request missing here is slower and never wrong,
 * so one is added here only once its handler is known to write nothing.
 */
export const READS: ReadonlySet<string> = new Set<Tag>([
  "app.open",
  "app.versions",
  "bot.files",
  "bot.template",
  "client.view",
  "connector.prompts",
  "connector.renderPrompt",
  "connectorApp.open",
  "connectorApp.readResource",
  "connectors.get",
  "connectors.list",
  "connectors.search",
  "devices.list",
  "entries.history",
  "memory.list",
  "memory.read",
  "messages.search",
  "miniApp.app.open",
  "miniApp.browserHelp.view",
  "miniApp.connectorApp.open",
  "miniApp.connectorApp.readResource",
  "miniApp.shown",
  "pairs.history",
  "provider.harnesses",
  "routine.runs",
  "secrets.accountsForTab",
  "secrets.autofillForTab",
  "secrets.checkOffer",
  "secrets.checkup",
  "secrets.list",
  "secrets.matchFormOffer",
  "secrets.matchLogins",
  "secrets.matchOffer",
  "secrets.reveal",
  "secrets.revealAddress",
  "secrets.revealCard",
  "secrets.totpPreview",
  "settings.get",
  "skill.read",
  "t3code.check",
  "t3code.find",
  "tailscale.status",
  "telemetry.hello",
  "telemetry.record",
  "telemetry.sent",
  "telemetry.sentText",
  "usage.turns",
  "voice.cloudKeys",
  "voice.cloudModels",
  "voice.models",
]);
