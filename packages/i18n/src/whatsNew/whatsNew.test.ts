// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- The release workflow reads the files in this folder, so the test lists them as they are on disk.
import * as NodeFS from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { WHATS_NEW } from "./catalog.ts";
import { WHATS_NEW_VERSIONS } from "./index.ts";

// The release workflow refuses a tag with no `v<x.y.z>.ts` here, and reads
// nothing else: so each such file must be listed, as the release it names,
// with its number.

describe("What's new", () => {
  it("lists every release's file, once, as the release its name says, and its number", () => {
    const files = NodeFS.readdirSync(import.meta.dirname)
      .flatMap((name) => /^v(\d+\.\d+\.\d+)\.ts$/.exec(name)?.[1] ?? [])
      .sort();
    expect(WHATS_NEW.map((release) => release.version).sort()).toEqual(files);
    expect([...WHATS_NEW_VERSIONS].sort()).toEqual(files);
  });
});
