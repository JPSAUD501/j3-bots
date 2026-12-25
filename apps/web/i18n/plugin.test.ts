// SPDX-License-Identifier: AGPL-3.0-or-later
import { parseAst } from "vite-plus";
import { describe, expect, it } from "vite-plus/test";
import { keysNamed } from "./plugin.ts";

const KEYS = [
  "avatar.shape.dome",
  "avatar.shape.bean",
  "avatar.color.mint",
  "roster.empty",
  "work.steps.one",
  "work.steps.other",
  "settings.title",
  "settings.shortcut.on",
];

const named = (code: string) => [...keysNamed(parseAst(code), KEYS).keys].sort();

describe("keysNamed", () => {
  it("finds a key named whole, in quotes or in a template without values", () => {
    expect(named('t("roster.empty"); const k = `settings.title`;')).toEqual([
      "roster.empty",
      "settings.title",
    ]);
  });

  it("finds both sentences of a plural pair by the name they share", () => {
    expect(named('plural("work.steps", n);')).toEqual(["work.steps.one", "work.steps.other"]);
  });

  it("finds every key a template's words before its first value begin", () => {
    expect(named("t(`avatar.shape.${shape}`);")).toEqual([
      "avatar.shape.bean",
      "avatar.shape.dome",
    ]);
  });

  it("finds every key a string ending in a dot begins, as for a key built by adding to it", () => {
    expect(named('t("settings.shortcut." + state);')).toEqual(["settings.shortcut.on"]);
  });

  it("finds nothing in text that only resembles a key", () => {
    expect(named('log("avatar.shape"); t(`${base}.other`); "roster.emptyish";')).toEqual([]);
  });

  it("tells of a key built from a value at its start, which it cannot find", () => {
    const code =
      't(`${group}.title`); t(group + ".title"); t(`${key}.other`); `${depth}.`; name + ".json";';
    expect([...keysNamed(parseAst(code), KEYS).hidden].sort()).toEqual([
      "${…}.title",
      '… + ".title"',
    ]);
  });

  it("tells an import() that runs before the later sentences are here from one deferred holds", () => {
    const code =
      'const words = () => import("./Undo"); deferred(() => import("./Dialog").then((m) => m.D));';
    expect(keysNamed(parseAst(code), KEYS).bareImports).toEqual(["./Undo"]);
  });
});
