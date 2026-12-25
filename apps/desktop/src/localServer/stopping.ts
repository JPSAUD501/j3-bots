// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Duration from "effect/Duration";

/** How long a server has to stop once it was asked to, before it is killed. */
export const STOP_DEADLINE = Duration.seconds(30);

/** How long a server that was killed has to be gone. */
export const KILLED_WITHIN = Duration.seconds(5);
