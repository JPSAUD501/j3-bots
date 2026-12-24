// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

/** The log's pages could not be moved into the database. */
export class CheckpointFailed extends Schema.TaggedError<CheckpointFailed>()("CheckpointFailed", {
  /** What SQLite or the system said, such as `SQLITE_1034`; never a word of the data. */
  code: Schema.String,
}) {}

/**
 * What the server asks of the checkpoint worker (`worker.ts`), about the
 * database it was started with, whose file is its `workerData`.
 */
export class CheckpointRpcs extends RpcGroup.make(
  /**
   * Moves what the log holds into the database. The server writes on
   * meanwhile, and that stays in the log.
   */
  Rpc.make("move", { error: CheckpointFailed }),
  /**
   * Begins the log again from its start when all of it was moved, and says
   * whether it did. No one else may write meanwhile.
   */
  Rpc.make("restart", { success: Schema.Boolean, error: CheckpointFailed }),
) {}
