// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineStatus } from "@j3-bots/contracts";
import { useState } from "react";

/**
 * The engine as it last listed the accounts. While it starts, or is down, it
 * lists none, which does not say that one was removed: what is open about an
 * account stays as it was. The engine as it is when it listed none yet.
 */
export function useListedEngine(engine: EngineStatus | null): EngineStatus | null {
  const [listed, setListed] = useState<EngineStatus | null>(null);
  if (engine?.state._tag !== "ready") return listed ?? engine;
  if (listed !== engine) setListed(engine);
  return engine;
}
