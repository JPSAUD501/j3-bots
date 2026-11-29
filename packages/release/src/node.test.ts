// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- writes a file to hash, and hashes it in one piece to compare.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { assert, describe, it } from "@effect/vitest";
import { sha256File } from "./node.ts";

describe("the SHA-256 of a downloaded file", () => {
  it("is the file's own across the pieces a stream reads it in", async () => {
    const folder = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "j3-sha256-"));
    try {
      // Several of a read stream's 64 KiB pieces, and a last one cut short.
      const contents = NodeCrypto.randomBytes(5 * 64 * 1024 + 17);
      const file = NodePath.join(folder, "J3-Bots-Setup.exe");
      await NodeFS.writeFile(file, contents);
      const whole = NodeCrypto.createHash("sha256").update(contents).digest("hex");
      assert.strictEqual(await sha256File(file), whole);
    } finally {
      await NodeFS.rm(folder, { recursive: true, force: true });
    }
  });

  it("fails for a file that is not there", async () => {
    const missing = NodePath.join(NodeOS.tmpdir(), "j3-sha256-missing", "nothing.exe");
    const outcome = await sha256File(missing).then(
      () => "read",
      () => "failed",
    );
    assert.strictEqual(outcome, "failed");
  });
});
