// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- Builds source files as the app's bundler does and runs them in Node.
import { type NodePath as BabelPath, transformFileSync, traverse, type types } from "@babel/core";
import * as Tokens from "@j3-bots/design-tokens";
import babelPresetExpo from "babel-preset-expo";
import * as Schema from "effect/Schema";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeVm from "node:vm";
import { describe, expect, it } from "vite-plus/test";

// Android runs the app's worklets as react-native-worklets' Babel plugin
// builds them, which the other tests never do. The plugin turns each
// `function f() { "worklet"; … }` into `const f = f_Factory([…])()`: the
// values f uses are captured where f is declared, so a name the module sets
// only further down is captured as `undefined` (Hermes has no temporal dead
// zone) and f throws when it runs, on the UI thread and the JS thread alike.

declare module "@babel/core" {
  interface TransformCaller {
    readonly bundler?: string;
    readonly platform?: string;
    readonly isDev?: boolean;
  }
}

const ROOT = NodeURL.fileURLToPath(new URL("../../../", import.meta.url));
const APP = NodePath.join(ROOT, "apps/mobile");

/** What Babel builds a file into: its syntax tree and its code. */
interface Built {
  readonly ast: types.File;
  readonly code: string;
}

const builds = new Map<string, Built>();

/**
 * `file` as Metro builds it for an Android release, with Expo's preset and
 * the worklets plugin it adds. Babel's helpers are written inline rather than
 * imported from `@babel/runtime`, which changes nothing a worklet captures.
 */
const build = (file: string): Built => {
  const found = builds.get(file);
  if (found !== undefined) return found;
  const result = transformFileSync(file, {
    babelrc: false,
    configFile: false,
    ast: true,
    presets: [[babelPresetExpo, { enableBabelRuntime: false }]],
    caller: { name: "metro", bundler: "metro", platform: "android", isDev: false },
  });
  if (result?.ast == null || result.code == null)
    throw new Error(`Babel built nothing of ${file}.`);
  const built = { ast: result.ast, code: result.code };
  builds.set(file, built);
  return built;
};

// Babel takes a second or two to build a large module, more with every other
// test file running beside it.
const BUILDING = { timeout: 60_000 };

const PackageJson = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  }),
);
const readPackage = (dir: string) =>
  Schema.decodeSync(PackageJson)(NodeFS.readFileSync(NodePath.join(dir, "package.json"), "utf8"));

/** The source folders the app bundles: its own and every workspace package it depends on. */
const bundledSources = (): ReadonlyArray<string> => {
  const packages = new Map(
    NodeFS.readdirSync(NodePath.join(ROOT, "packages")).flatMap((name) => {
      const dir = NodePath.join(ROOT, "packages", name);
      return NodeFS.existsSync(NodePath.join(dir, "package.json"))
        ? [[readPackage(dir).name, dir] as const]
        : [];
    }),
  );
  const reached = new Set<string>([APP]);
  const visit = (dir: string) => {
    for (const [name, version] of Object.entries(readPackage(dir).dependencies ?? {})) {
      const found = packages.get(name);
      if (!version.startsWith("workspace:") || found === undefined || reached.has(found)) continue;
      reached.add(found);
      visit(found);
    }
  };
  visit(APP);
  return [...reached].map((dir) => NodePath.join(dir, "src"));
};

/** Every module the app bundles that holds a worklet. */
const workletModules = (): ReadonlyArray<string> =>
  bundledSources().flatMap((src) =>
    NodeFS.readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .map((file) => NodePath.join(src, file))
      .filter((file) => NodeFS.readFileSync(file, "utf8").includes('"worklet"')),
  );

/** The index of the module's top-level statement `path` sits in. */
const statementOf = (path: BabelPath): number => {
  const top = path.find((at) => at.parentPath?.isProgram() === true);
  return typeof top?.key === "number" ? top.key : -1;
};

/**
 * The worklets a built module makes, and those made as it loads that capture
 * a name of the module set only in that statement or further down. A worklet
 * made inside a function is made when the function runs, once the module has
 * loaded, and a function declaration is set before anything runs.
 */
const capturesOf = (ast: types.File) => {
  let made = 0;
  const early: Array<string> = [];
  traverse(ast, {
    CallExpression(path) {
      const { callee } = path.node;
      if (callee.type !== "FunctionExpression" || callee.id?.name.endsWith("Factory") !== true) {
        return;
      }
      made += 1;
      if (path.getFunctionParent() !== null) return;
      const captured = path.node.arguments[0];
      if (captured?.type !== "ArrayExpression") return;
      const at = statementOf(path);
      for (const value of captured.elements) {
        if (value?.type !== "Identifier") continue;
        const binding = path.scope.getBinding(value.name);
        if (binding === undefined || binding.kind === "hoisted" || binding.kind === "module")
          continue;
        if (statementOf(binding.path) >= at) {
          early.push(`${callee.id.name.replace(/_[^_]*Factory$/, "")} captures ${value.name}`);
        }
      }
    },
  });
  return { made, early };
};

describe("the app's worklets, as Android builds them", BUILDING, () => {
  const modules = workletModules();

  it("are found in the app and the packages it bundles", () => {
    const names = modules.map((file) => NodePath.relative(ROOT, file));
    expect(names).toContain("packages/design-tokens/src/avatarMotion.ts");
    expect(names).toContain("apps/mobile/src/components/avatar/BotAvatar.tsx");
  });

  it.each(modules.map((file) => [NodePath.relative(ROOT, file), file]))(
    "capture only what %s has set by then",
    (_name, file) => {
      const { made, early } = capturesOf(build(file).ast);
      expect(made).toBeGreaterThan(0);
      expect(early).toEqual([]);
    },
  );
});

/**
 * Loads `file` as the app runs it: built, then run as a CommonJS module,
 * with the modules it imports from its own folder built the same way.
 */
const loadBuilt = (
  file: string,
  loaded: Map<string, Record<string, unknown>>,
): Readonly<Record<string, unknown>> => {
  const found = loaded.get(file);
  if (found !== undefined) return found;
  const module: { exports: Record<string, unknown> } = { exports: {} };
  loaded.set(file, module.exports);
  const require = (id: string) => {
    if (!id.startsWith(".")) throw new Error(`${file} imports ${id}, which is not built here.`);
    return loadBuilt(NodePath.resolve(NodePath.dirname(file), id), loaded);
  };
  const run = NodeVm.compileFunction(build(file).code, ["require", "module", "exports"], {
    filename: file,
  });
  Reflect.apply(run, undefined, [require, module, module.exports]);
  return module.exports;
};

/** Calls the avatar model's function `name`, from the source or as built. */
type Model = (name: string, ...args: ReadonlyArray<unknown>) => unknown;

const modelOf =
  (...modules: ReadonlyArray<Readonly<Record<string, unknown>>>): Model =>
  (name, ...args) => {
    const found = modules.map((module) => module[name]).find((f) => typeof f === "function");
    if (typeof found !== "function") throw new Error(`The avatar model has no ${name}.`);
    return Reflect.apply(found, undefined, args);
  };

/**
 * Ten seconds of a large avatar in each state, as BotAvatar runs it on the
 * UI thread: taps in a row, a press held and let go, and every frame laid out.
 */
const tenSeconds = (model: Model): ReadonlyArray<unknown> => {
  const frames: Array<unknown> = [];
  for (const state of Tokens.avatarStates) {
    let sim = model("setAvatarShape", model("createAvatar", 2718, state), "bean");
    for (let frame = 0; frame < 10 * 60; frame++) {
      const beat = frame % 300;
      if (beat === 30 || beat === 45 || beat === 60) sim = model("pokeAvatar", sim, "tap");
      if (beat === 150) sim = model("pokeAvatar", sim, "press");
      if (beat === 200) sim = model("pokeAvatar", sim, "release");
      const life = model("avatarLife", sim, frame % 2 === 0, null);
      sim = model("stepAvatar", sim, 1 / 60, null, life);
      frames.push(model("avatarFrame", "bean", model("avatarFace", sim), 96));
    }
    const rested = model("restAvatar", sim, 1 / 60);
    frames.push(model("avatarFrame", "bean", model("restingFace", rested), 96));
  }
  return frames;
};

describe("the avatar model, as Android builds it", BUILDING, () => {
  it("draws every frame the source draws", () => {
    const src = NodePath.join(ROOT, "packages/design-tokens/src");
    const loaded = new Map<string, Record<string, unknown>>();
    const built = modelOf(
      loadBuilt(NodePath.join(src, "avatarMotion.ts"), loaded),
      loadBuilt(NodePath.join(src, "avatar.ts"), loaded),
    );
    expect(tenSeconds(built)).toEqual(tenSeconds(modelOf(Tokens)));
  });
});
