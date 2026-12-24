// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- A test's Codex package is a gzipped tar, made here with Node's zlib.
import * as NodeZlib from "node:zlib";
import { assert, describe, it } from "@effect/vitest";
import { type HarnessCopy, ProviderId, type SignInHarness } from "@j3-bots/contracts";
import { TestEngineControl } from "@j3-bots/engine-t3/testing";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Duration from "effect/Duration";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";
import { ServerConfig } from "../config.ts";
import { Layout } from "../Layout.ts";
import * as TestDomain from "../testing/domain.ts";
import { claudeCode, codex, onlyTo } from "./distributions.ts";
import { type HarnessPrepared, type Harnesses, make, withCopies } from "./Harnesses.ts";
import { sha256Hex } from "../hash.ts";
import { DOWNLOAD_STALL, installRelease, type Probe, versionIn } from "./install.ts";
import { copyLayout } from "./layout.ts";

const CLAUDE_BASE = "https://downloads.test/claude-code-releases";
const CODEX_BASE = "https://releases.test/codex";
interface Machine {
  readonly platform: string;
  readonly arch: string;
}
const MACHINE: Machine = { platform: "linux", arch: "x64" };
/** The machine the test runs on, whose file system and processes a real copy meets. */
const HOST: Machine = { platform: process.platform, arch: process.arch };

/** What each maker calls `machine`, and the file names its builds take there. */
const builds = (machine: Machine) => {
  const windows = machine.platform === "win32";
  const os = windows ? "win32" : machine.platform;
  const cpu = machine.arch === "arm64" ? "arm64" : "x64";
  const target =
    machine.platform === "win32"
      ? "x86_64-pc-windows-msvc"
      : machine.platform === "darwin"
        ? "aarch64-apple-darwin"
        : `${cpu === "arm64" ? "aarch64" : "x86_64"}-unknown-linux-musl`;
  return {
    claudePlatform: `${os}-${cpu}`,
    claudeFile: windows ? "claude.exe" : "claude",
    codexPackage: `codex-package-${target}.tar.gz`,
    codexEntry: windows ? "bin/codex.exe" : "bin/codex",
  };
};

const bytes = (text: string) => new TextEncoder().encode(text);

/** What a fake Claude Code binary of `version` holds: what the probe reads as its `--version`. */
const claudeBinary = (version: string) => bytes(`${"#".repeat(4096)}\n${version} (Claude Code)\n`);

/** A tar archive of `entries` (a folder when its content is null), gzipped. */
const tarGz = (entries: ReadonlyArray<readonly [string, Uint8Array | null]>): Uint8Array => {
  const blocks: Array<Uint8Array> = [];
  for (const [name, content] of entries) {
    const header = new Uint8Array(512);
    const put = (offset: number, text: string) => header.set(bytes(text), offset);
    const octal = (value: number, width: number) =>
      `${value.toString(8).padStart(width - 1, "0")}\0`;
    put(0, name);
    put(100, octal(0o755, 8));
    put(108, octal(0, 8));
    put(116, octal(0, 8));
    put(124, octal(content?.byteLength ?? 0, 12));
    put(136, octal(0, 12));
    put(148, "        ");
    put(156, content === null ? "5" : "0");
    put(257, "ustar\0");
    put(263, "00");
    const sum = header.reduce((total, byte) => total + byte, 0);
    put(148, `${sum.toString(8).padStart(6, "0")}\0 `);
    blocks.push(header);
    if (content !== null) {
      const padded = new Uint8Array(Math.ceil(content.byteLength / 512) * 512);
      padded.set(content);
      blocks.push(padded);
    }
  }
  blocks.push(new Uint8Array(1024));
  const tar = new Uint8Array(blocks.reduce((total, block) => total + block.byteLength, 0));
  let offset = 0;
  for (const block of blocks) {
    tar.set(block, offset);
    offset += block.byteLength;
  }
  return new Uint8Array(NodeZlib.gzipSync(tar));
};

/** How the fake answers one file: whole, cut off after some bytes, or never finished. */
type Serving =
  | { readonly _tag: "whole" }
  | { readonly _tag: "cut"; readonly after: number }
  | { readonly _tag: "hang"; readonly after: number };

interface FakeDistributions {
  readonly files: Map<string, Uint8Array>;
  readonly serving: Map<string, Serving>;
  /** Each request, by path, with the range it asked for. */
  readonly asked: Array<{ readonly path: string; readonly range: string | null }>;
}

const fakeClient = (fake: FakeDistributions) =>
  HttpClient.make((request, url) =>
    Effect.sync(() => {
      const range = request.headers["range"] ?? null;
      fake.asked.push({ path: url.pathname, range });
      const file = fake.files.get(url.pathname);
      if (file === undefined) {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 404 }));
      }
      const from = range === null ? 0 : Number(/^bytes=(\d+)-$/.exec(range)?.[1] ?? 0);
      if (from >= file.byteLength && range !== null) {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 416 }));
      }
      const rest = file.slice(from);
      const serving = fake.serving.get(url.pathname) ?? { _tag: "whole" };
      // Served once as asked: a cut or a hang applies to one request.
      fake.serving.delete(url.pathname);
      // The first bytes arrive; then the connection resets, or nothing more comes.
      const body =
        serving._tag === "whole"
          ? rest
          : new ReadableStream<Uint8Array>({
              start: (controller) => controller.enqueue(rest.slice(0, serving.after)),
              pull: (controller) =>
                serving._tag === "cut"
                  ? controller.error(new Error("connection reset"))
                  : new Promise<void>(() => {}),
            });
      return HttpClientResponse.fromWeb(
        request,
        new Response(body, {
          status: range === null ? 200 : 206,
          headers: serving._tag === "whole" ? { "content-length": String(rest.byteLength) } : {},
        }),
      );
    }),
  );

/** Puts Claude Code `version` on the fake's stable channel, whose binary hashes to `digest` if given. */
const publishClaude = (
  fake: FakeDistributions,
  version: string,
  binary: Uint8Array = claudeBinary(version),
  digest: string = sha256Hex(binary),
  machine: Machine = MACHINE,
) => {
  const { claudePlatform, claudeFile } = builds(machine);
  fake.files.set("/claude-code-releases/stable", bytes(`${version}\n`));
  fake.files.set(
    `/claude-code-releases/${version}/manifest.json`,
    bytes(
      JSON.stringify({
        version,
        platforms: {
          [claudePlatform]: { binary: claudeFile, checksum: digest, size: binary.byteLength },
        },
      }),
    ),
  );
  fake.files.set(`/claude-code-releases/${version}/${claudePlatform}/${claudeFile}`, binary);
};

/** Puts Codex `version` on the fake's latest channel, as a package whose entrypoint says it. */
const publishCodex = (fake: FakeDistributions, version: string, machine: Machine = MACHINE) => {
  const { codexPackage, codexEntry } = builds(machine);
  const archive = tarGz([
    [
      "codex-package.json",
      bytes(JSON.stringify({ layoutVersion: 1, version, entrypoint: codexEntry })),
    ],
    ["bin/", null],
    [codexEntry, bytes(`codex-cli ${version}\n`)],
  ]);
  const sums = bytes(`${sha256Hex(archive)}  ${codexPackage}\n`);
  fake.files.set(
    "/codex/channels/latest",
    bytes(
      JSON.stringify({
        tag_name: `rust-v${version}`,
        assets: [
          { name: codexPackage, digest: `sha256:${sha256Hex(archive)}` },
          { name: "codex-package_SHA256SUMS", digest: `sha256:${sha256Hex(sums)}` },
        ],
      }),
    ),
  );
  fake.files.set(`/codex/releases/${version}/codex-package_SHA256SUMS`, sums);
  fake.files.set(`/codex/releases/${version}/${codexPackage}`, archive);
};

/** A probe that reads what a fake binary says it is, without running it. */
const readsVersion =
  (fs: FileSystem.FileSystem): Probe =>
  (executable) =>
    fs.readFileString(executable).pipe(Effect.map(versionIn), Effect.orElseSucceed(Option.none));

interface Setup {
  readonly harnesses: Harnesses["Service"];
  readonly fake: FakeDistributions;
  readonly home: string;
  /** How many bots on each provider have work running, as the switch sees it. */
  readonly running: Ref.Ref<number>;
  /** Whether the engine released every session on the provider when asked, after a switch. */
  readonly released: Ref.Ref<boolean>;
  /** How many switches held every bot's first send. */
  readonly pauses: Ref.Ref<number>;
  /** The operator's `autoUpdateHarnesses`. */
  readonly autoUpdate: SubscriptionRef.SubscriptionRef<boolean>;
  /** The harnesses the operator has on `PATH`. */
  readonly onPath: Ref.Ref<ReadonlyArray<SignInHarness>>;
  /** How each install or update ended, as usage data was told. */
  readonly told: Ref.Ref<ReadonlyArray<HarnessPrepared>>;
}

/**
 * The service over the test domain's home, with fake distributions of both
 * harnesses, a probe that reads what a fake binary says it is, and the
 * operator's own on `PATH` as `onPath` says.
 */
const setup = Effect.fn(function* (options?: {
  readonly onPath?: ReadonlyArray<SignInHarness>;
  readonly prepare?: (fake: FakeDistributions) => void;
  /** The machine the distributions are read for; the fake's own by default. */
  readonly machine?: Machine;
  /** How a new copy is run once; by default, what the fake binary says is read. */
  readonly probe?: Probe;
  /** The operator's `autoUpdateHarnesses` as the service starts; on by default. */
  readonly autoUpdate?: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Apart from the test domain's own service, which keeps the home's copies.
  const home = path.join((yield* ServerConfig).home, "own");
  const fake: FakeDistributions = { files: new Map(), serving: new Map(), asked: [] };
  options?.prepare?.(fake);
  const client = onlyTo(["https://downloads.test", "https://releases.test"])(fakeClient(fake));
  const running = yield* Ref.make(0);
  const released = yield* Ref.make(false);
  const pauses = yield* Ref.make(0);
  const autoUpdate = yield* SubscriptionRef.make(options?.autoUpdate ?? true);
  const onPath = yield* Ref.make(options?.onPath ?? []);
  const machine = options?.machine ?? MACHINE;
  const told = yield* Ref.make<ReadonlyArray<HarnessPrepared>>([]);
  const harnesses = yield* make({
    home,
    platform: machine.platform,
    distributions: {
      "claude-code": claudeCode(client, CLAUDE_BASE, machine),
      codex: codex(client, CODEX_BASE, machine),
    },
    probe: () => options?.probe ?? readsVersion(fs),
    onPath: (harness) => Effect.map(Ref.get(onPath), (found) => found.includes(harness)),
    autoUpdate: SubscriptionRef.changes(autoUpdate),
    told: (event) => Ref.update(told, (before) => [...before, event]),
    work: {
      paused: (effect) =>
        Effect.andThen(
          Ref.update(pauses, (count) => count + 1),
          effect,
        ),
      running: () => Ref.get(running),
      release: () => Ref.get(released),
    },
  });
  return {
    harnesses,
    fake,
    home,
    running,
    released,
    pauses,
    autoUpdate,
    onPath,
    told,
  } satisfies Setup;
});

/** The first state of `harness`'s copy that `until` holds for. */
const copyWhen = (
  harnesses: Harnesses["Service"],
  harness: SignInHarness,
  until: (copy: HarnessCopy) => boolean,
) =>
  harnesses.copies.pipe(
    Stream.map((copies) => copies[harness]),
    Stream.filter(until),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );

const ended = (copy: HarnessCopy) => copy.task === null && copy.last !== null;

/** Whether the last install ended with `version` installed. */
const installed = (version: string) => (copy: HarnessCopy) =>
  ended(copy) && copy.last?._tag === "installed" && copy.last.version === version;

/** Each executable the engine's providers were switched to, in order. */
const switchedTo = Effect.flatMap(TestEngineControl, (control) => control.harnessExecutables);

describe("J3 Bots' own copies of the harnesses", () => {
  it.effect("installs Claude Code from its manifest, and runs the engine's provider on it", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const { harnesses, home } = yield* setup({
        prepare: (fake) => publishClaude(fake, "2.1.326"),
      });

      yield* harnesses.install("claude-code");
      const copy = yield* copyWhen(harnesses, "claude-code", ended);
      assert.strictEqual(copy.source, "j3");
      assert.strictEqual(copy.version, "2.1.326");
      assert.strictEqual(copy.last?._tag, "installed");

      const layout = copyLayout(path, home, "claude-code");
      const executable = path.join(layout.version("2.1.326"), "claude");
      assert.deepStrictEqual(yield* switchedTo, [
        { harness: "claude-code", executable, version: "2.1.326" },
      ]);
      assert.deepStrictEqual(JSON.parse(yield* fs.readFileString(layout.current)), {
        version: "2.1.326",
        executable: "claude",
      });
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("installs Codex from its package, checked against the listing and its SHA256SUMS", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { harnesses, home } = yield* setup({
        prepare: (fake) => publishCodex(fake, "0.172.0"),
      });

      yield* harnesses.install("codex");
      const copy = yield* copyWhen(harnesses, "codex", ended);
      assert.strictEqual(copy.last?._tag, "installed");
      assert.deepStrictEqual(yield* switchedTo, [
        {
          harness: "codex",
          executable: path.join(copyLayout(path, home, "codex").version("0.172.0"), "bin", "codex"),
          version: "0.172.0",
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("refuses a download whose SHA-256 is not the manifest's, and keeps nothing of it", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const { harnesses, home } = yield* setup({
        prepare: (fake) => publishClaude(fake, "2.1.326", claudeBinary("2.1.326"), "0".repeat(64)),
      });

      yield* harnesses.install("claude-code");
      const copy = yield* copyWhen(harnesses, "claude-code", ended);
      assert.deepStrictEqual(copy.last?._tag === "failed" ? copy.last.reason : null, "checksum");
      assert.strictEqual(copy.source, "none");
      assert.deepStrictEqual(yield* switchedTo, []);
      const layout = copyLayout(path, home, "claude-code");
      assert.isFalse(yield* fs.exists(layout.partial("2.1.326")));
      assert.isFalse(yield* fs.exists(layout.version("2.1.326")));
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("resumes a download that was cut off from where it stopped", () =>
    Effect.gen(function* () {
      const { harnesses, fake } = yield* setup({
        prepare: (fake) => {
          publishClaude(fake, "2.1.326");
          fake.serving.set("/claude-code-releases/2.1.326/linux-x64/claude", {
            _tag: "cut",
            after: 1000,
          });
        },
      });

      yield* harnesses.install("claude-code");
      const cut = yield* copyWhen(harnesses, "claude-code", ended);
      assert.deepStrictEqual(cut.last?._tag === "failed" ? cut.last.reason : null, "unreachable");

      yield* harnesses.install("claude-code");
      const resumed = yield* copyWhen(harnesses, "claude-code", installed("2.1.326"));
      assert.strictEqual(resumed.version, "2.1.326");
      const downloads = fake.asked.filter(({ path }) => path.endsWith("/linux-x64/claude"));
      assert.deepStrictEqual(
        downloads.map(({ range }) => range),
        [null, "bytes=1000-"],
      );
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("fails a download that stops arriving, and keeps what came for the next try", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const { harnesses, home, told } = yield* setup({
        // The clock below goes on until the download fails, perhaps past the check that would resume it.
        autoUpdate: false,
        prepare: (fake) => {
          publishClaude(fake, "2.1.326");
          fake.serving.set("/claude-code-releases/2.1.326/linux-x64/claude", {
            _tag: "hang",
            after: 1000,
          });
        },
      });

      yield* harnesses.install("claude-code");
      const ending = yield* copyWhen(harnesses, "claude-code", ended).pipe(Effect.forkChild);
      // The wait for the next bytes starts once the first are written, which takes real time.
      while (ending.pollUnsafe() === undefined) {
        yield* TestClock.adjust(DOWNLOAD_STALL);
        yield* TestClock.withLive(Effect.sleep("10 millis"));
      }
      const stalled = yield* Fiber.join(ending);
      assert.deepStrictEqual(
        stalled.last?._tag === "failed" ? stalled.last.reason : null,
        "unreachable",
      );
      const partial = copyLayout(path, home, "claude-code").partial("2.1.326");
      assert.strictEqual((yield* fs.stat(partial)).size, 1000n);
      // Usage data says which harness failed and why, never more.
      assert.deepStrictEqual(
        (yield* Ref.get(told))
          .filter(({ properties }) => properties.harness === "claude-code")
          .map(({ properties: { durationSeconds: _, ...rest } }) => rest),
        [{ harness: "claude-code", kind: "install", outcome: "failed", failure: "unreachable" }],
      );
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("stops an install a client cancels, and drops what it downloaded", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const { harnesses, home } = yield* setup({
        prepare: (fake) => {
          publishClaude(fake, "2.1.326");
          fake.serving.set("/claude-code-releases/2.1.326/linux-x64/claude", {
            _tag: "hang",
            after: 1000,
          });
        },
      });

      yield* harnesses.install("claude-code");
      const downloading = yield* copyWhen(
        harnesses,
        "claude-code",
        (copy) => copy.task?._tag === "downloading" && copy.task.receivedBytes > 0,
      );
      assert.strictEqual(downloading.source, "none");
      yield* harnesses.cancel("claude-code");
      const copy = yield* copyWhen(harnesses, "claude-code", ended);
      assert.strictEqual(copy.last?._tag, "cancelled");
      assert.deepStrictEqual(yield* switchedTo, []);
      assert.isFalse(yield* fs.exists(copyLayout(path, home, "claude-code").partial("2.1.326")));
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect(
    "keeps the version it runs when a newer one does not say it is that version, and replaces it once one does",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const fs = yield* FileSystem.FileSystem;
        const { harnesses, fake, home } = yield* setup({
          prepare: (fake) => publishClaude(fake, "2.1.326"),
        });
        const layout = copyLayout(path, home, "claude-code");
        yield* harnesses.install("claude-code");
        yield* copyWhen(harnesses, "claude-code", installed("2.1.326"));

        // A binary that hashes as listed, but runs as another version.
        publishClaude(fake, "2.1.330", claudeBinary("2.1.329"));
        yield* harnesses.install("claude-code");
        const refused = yield* copyWhen(
          harnesses,
          "claude-code",
          (copy) => ended(copy) && copy.last?._tag === "failed",
        );
        assert.deepStrictEqual(
          refused.last?._tag === "failed" ? refused.last.reason : null,
          "check",
        );
        assert.strictEqual(refused.version, "2.1.326");
        assert.isTrue(yield* fs.exists(path.join(layout.version("2.1.326"), "claude")));
        assert.isFalse(yield* fs.exists(layout.version("2.1.330")));

        publishClaude(fake, "2.1.330");
        yield* harnesses.install("claude-code");
        const updated = yield* copyWhen(harnesses, "claude-code", installed("2.1.330"));
        assert.strictEqual(updated.last?._tag, "installed");
        assert.deepStrictEqual(
          (yield* switchedTo).map(({ executable }) => executable),
          [
            path.join(layout.version("2.1.326"), "claude"),
            path.join(layout.version("2.1.330"), "claude"),
          ],
        );
        // The engine's open sessions may still run the copy before, until it starts again.
        assert.sameMembers(yield* fs.readDirectory(layout.versions), ["2.1.326", "2.1.330"]);
      }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("removes the copy before at once when the engine released every session on it", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const { harnesses, fake, home, released } = yield* setup({
        prepare: (fake) => publishClaude(fake, "2.1.326"),
      });
      const layout = copyLayout(path, home, "claude-code");
      yield* harnesses.install("claude-code");
      yield* copyWhen(harnesses, "claude-code", installed("2.1.326"));
      yield* Ref.set(released, true);
      publishClaude(fake, "2.1.330");
      yield* harnesses.install("claude-code");
      yield* copyWhen(harnesses, "claude-code", installed("2.1.330"));
      assert.deepStrictEqual(yield* fs.readDirectory(layout.versions), ["2.1.330"]);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.live("keeps the copy before while a session may run it, until the engine starts again", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const control = yield* TestEngineControl;
      const { harnesses, fake, home } = yield* setup({
        prepare: (fake) => publishClaude(fake, "2.1.326"),
      });
      const layout = copyLayout(path, home, "claude-code");
      yield* harnesses.install("claude-code");
      yield* copyWhen(harnesses, "claude-code", installed("2.1.326"));
      publishClaude(fake, "2.1.330");
      yield* harnesses.install("claude-code");
      yield* copyWhen(harnesses, "claude-code", installed("2.1.330"));
      assert.sameMembers(yield* fs.readDirectory(layout.versions), ["2.1.326", "2.1.330"]);

      yield* control.setReachable(false);
      yield* control.setReachable(true);
      const left = yield* fs.readDirectory(layout.versions).pipe(
        Effect.repeat({
          until: (versions) => versions.length === 1,
          schedule: Schedule.spaced("20 millis"),
          times: 100,
        }),
      );
      assert.deepStrictEqual(left, ["2.1.330"]);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("updates on its own at its check, once no bot on the provider has work running", () =>
    Effect.gen(function* () {
      const { harnesses, fake, running } = yield* setup({
        prepare: (fake) => publishClaude(fake, "2.1.326"),
      });
      yield* harnesses.install("claude-code");
      yield* copyWhen(harnesses, "claude-code", installed("2.1.326"));

      publishClaude(fake, "2.1.330");
      yield* Ref.set(running, 1);
      // The first check, a minute after the start.
      yield* TestClock.adjust("1 minute");
      const waiting = yield* copyWhen(
        harnesses,
        "claude-code",
        (copy) => copy.task?._tag === "waiting",
      );
      assert.strictEqual(waiting.version, "2.1.326");
      assert.strictEqual(waiting.latest, "2.1.330");
      assert.lengthOf(yield* switchedTo, 1);

      // Still running at the next look: it waits on.
      yield* TestClock.adjust("30 seconds");
      assert.lengthOf(yield* switchedTo, 1);

      yield* Ref.set(running, 0);
      yield* TestClock.adjust("30 seconds");
      const updated = yield* copyWhen(harnesses, "claude-code", installed("2.1.330"));
      assert.isNull(updated.task);
      assert.lengthOf(yield* switchedTo, 2);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect(
    "holds no bot's send while it switches to a first copy, and every one for an update",
    () =>
      Effect.gen(function* () {
        const { harnesses, fake, pauses } = yield* setup({
          onPath: ["codex"],
          prepare: (fake) => publishClaude(fake, "2.1.326"),
        });
        yield* copyWhen(harnesses, "claude-code", installed("2.1.326"));
        assert.strictEqual(yield* Ref.get(pauses), 0);

        publishClaude(fake, "2.1.330");
        yield* harnesses.install("claude-code");
        yield* copyWhen(harnesses, "claude-code", installed("2.1.330"));
        assert.strictEqual(yield* Ref.get(pauses), 1);
      }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("stops at once while the engine has yet to show it runs a new copy", () =>
    Effect.gen(function* () {
      const control = yield* TestEngineControl;
      // The engine never answers here: a stop that waited for it would never end.
      const held = yield* control.holdNextAnswer("setHarnessExecutable");
      const service = yield* Scope.make();
      yield* setup({ prepare: (fake) => publishClaude(fake, "2.1.326") }).pipe(
        Scope.provide(service),
      );
      yield* held.entered;
      yield* Scope.close(service, Exit.void);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("keeps the new copy when a cancel lands while the provider switches to it", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const control = yield* TestEngineControl;
      const { harnesses, fake, home } = yield* setup({
        prepare: (fake) => publishClaude(fake, "2.1.326"),
      });
      const layout = copyLayout(path, home, "claude-code");
      yield* harnesses.install("claude-code");
      yield* copyWhen(harnesses, "claude-code", installed("2.1.326"));

      publishClaude(fake, "2.1.330");
      const held = yield* control.holdNextAnswer("setHarnessExecutable");
      yield* harnesses.install("claude-code");
      yield* held.entered;
      yield* harnesses.cancel("claude-code");
      yield* held.release;
      // It ends recorded as installed, not as cancelled.
      const copy = yield* copyWhen(harnesses, "claude-code", installed("2.1.330"));
      assert.strictEqual(copy.version, "2.1.330");
      assert.isTrue(yield* fs.exists(path.join(layout.version("2.1.330"), "claude")));
      assert.deepStrictEqual(JSON.parse(yield* fs.readFileString(layout.current)), {
        version: "2.1.330",
        executable: "claude",
      });
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect(
    "keeps a copy the engine may run when it cannot be shown back on the one before, and reuses it",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const fs = yield* FileSystem.FileSystem;
        const control = yield* TestEngineControl;
        const { harnesses, fake, home } = yield* setup({
          prepare: (fake) => publishClaude(fake, "2.1.326"),
        });
        const layout = copyLayout(path, home, "claude-code");
        yield* harnesses.install("claude-code");
        yield* copyWhen(harnesses, "claude-code", installed("2.1.326"));

        publishClaude(fake, "2.1.330");
        // The switch's answer is lost, and the engine is gone before it is put back.
        const held = yield* control.holdNextAnswer("setHarnessExecutable");
        yield* control.loseNextReply;
        yield* harnesses.install("claude-code");
        yield* held.entered;
        yield* control.setReachable(false);
        yield* held.release;
        const failed = yield* copyWhen(
          harnesses,
          "claude-code",
          (copy) => ended(copy) && copy.last?._tag === "failed",
        );
        assert.strictEqual(failed.version, "2.1.326");
        assert.isTrue(yield* fs.exists(path.join(layout.version("2.1.330"), "claude")));

        // Asked again, it switches to the same copy, not a new download of it.
        yield* control.setReachable(true);
        const asked = fake.asked.length;
        yield* harnesses.install("claude-code");
        yield* copyWhen(harnesses, "claude-code", installed("2.1.330"));
        assert.isFalse(
          fake.asked.slice(asked).some(({ path: asked }) => asked.endsWith("/linux-x64/claude")),
        );
      }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("gives up an update its check started once updates are turned off while it waits", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const { harnesses, fake, home, running, autoUpdate } = yield* setup({
        prepare: (fake) => publishClaude(fake, "2.1.326"),
      });
      const layout = copyLayout(path, home, "claude-code");
      yield* harnesses.install("claude-code");
      yield* copyWhen(harnesses, "claude-code", installed("2.1.326"));

      publishClaude(fake, "2.1.330");
      yield* Ref.set(running, 1);
      yield* TestClock.adjust("1 minute");
      yield* copyWhen(harnesses, "claude-code", (copy) => copy.task?._tag === "waiting");
      yield* SubscriptionRef.set(autoUpdate, false);
      yield* Ref.set(running, 0);
      yield* TestClock.adjust("30 seconds");
      const copy = yield* copyWhen(harnesses, "claude-code", (copy) => copy.task === null);
      assert.strictEqual(copy.version, "2.1.326");
      assert.lengthOf(yield* switchedTo, 1);
      assert.deepStrictEqual(yield* fs.readDirectory(layout.versions), ["2.1.326"]);
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("gives up a first install when the operator installs the harness meanwhile", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const { harnesses, home, running, onPath } = yield* setup({
        prepare: (fake) => publishClaude(fake, "2.1.326"),
      });
      // A bot's work on the provider keeps the switch waiting.
      yield* Ref.set(running, 1);
      yield* harnesses.install("claude-code");
      yield* copyWhen(harnesses, "claude-code", (copy) => copy.task?._tag === "waiting");
      yield* Ref.set(onPath, ["claude-code"]);
      yield* TestClock.adjust("30 seconds");
      const copy = yield* copyWhen(harnesses, "claude-code", (copy) => copy.task === null);
      assert.strictEqual(copy.source, "operator");
      assert.deepStrictEqual(yield* switchedTo, []);
      assert.deepStrictEqual(
        yield* fs.readDirectory(copyLayout(path, home, "claude-code").versions),
        [],
      );
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect(
    "leaves a harness the operator installed alone: no install, and no check of its maker",
    () =>
      Effect.gen(function* () {
        const { harnesses, fake } = yield* setup({
          onPath: ["claude-code"],
          prepare: (fake) => publishClaude(fake, "2.1.326"),
        });
        const copy = yield* copyWhen(harnesses, "claude-code", () => true);
        assert.strictEqual(copy.source, "operator");

        const refused = yield* Effect.flip(harnesses.install("claude-code"));
        assert.strictEqual(refused.reason, "harness-not-installable");
        yield* TestClock.adjust("1 minute");
        assert.deepStrictEqual(
          fake.asked.filter(({ path }) => path.startsWith("/claude-code-releases")),
          [],
        );
        assert.deepStrictEqual(yield* switchedTo, []);
      }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("starts installing both harnesses at once as it starts, though updates are off", () =>
    Effect.gen(function* () {
      const { harnesses } = yield* setup({
        autoUpdate: false,
        prepare: (fake) => {
          publishClaude(fake, "2.1.326");
          publishCodex(fake, "0.172.0");
          // Neither download ends: both are seen under way together.
          fake.serving.set("/claude-code-releases/2.1.326/linux-x64/claude", {
            _tag: "hang",
            after: 1000,
          });
          fake.serving.set(`/codex/releases/0.172.0/${builds(MACHINE).codexPackage}`, {
            _tag: "hang",
            after: 100,
          });
        },
      });

      const both = yield* harnesses.copies.pipe(
        Stream.filter((copies) =>
          Object.values(copies).every(
            (copy) => copy.task?._tag === "downloading" && copy.task.receivedBytes > 0,
          ),
        ),
        Stream.runHead,
      );
      assert.isTrue(Option.isSome(both));
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it.effect("leaves a harness alone as it starts when the operator has their own", () =>
    Effect.gen(function* () {
      const { harnesses, fake } = yield* setup({
        onPath: ["claude-code"],
        prepare: (fake) => publishCodex(fake, "0.172.0"),
      });
      yield* copyWhen(harnesses, "codex", installed("0.172.0"));
      assert.isFalse(fake.asked.some(({ path }) => path.startsWith("/claude-code-releases")));
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );

  it("keeps the engine's update off J3 Bots' own copy, and offers it for the operator's", () => {
    const provider = {
      id: ProviderId.make("claude-code"),
      name: "Claude Code",
      harness: "claude-code",
      status: { _tag: "ready" },
      models: [],
      usage: [],
      version: { installed: "2.1.300", latest: "2.1.330", canUpdate: true },
    } as const;
    const copy = (source: HarnessCopy["source"]): HarnessCopy => ({
      source,
      version: source === "j3" ? "2.1.300" : null,
      latest: "2.1.330",
      installable: true,
      task: null,
      last: null,
    });
    const served = (source: HarnessCopy["source"]) =>
      withCopies(
        { state: { _tag: "ready" }, pinnedVersion: "0.7.1", providers: [provider] },
        { "claude-code": copy(source), codex: copy("none") },
      ).providers[0];
    // The engine would run Claude Code's own updater on J3 Bots' copy.
    assert.isUndefined(served("j3")?.version);
    assert.deepStrictEqual(served("operator")?.version, provider.version);
  });

  it("leaves an account that runs an executable the operator chose to what the engine says of it", () => {
    const account = {
      id: ProviderId.make("claude-code_second"),
      name: "Claude (work)",
      harness: "claude-code",
      status: { _tag: "ready" },
      models: [],
      usage: [],
      version: { installed: "2.1.300", latest: "2.1.330", canUpdate: true },
      setup: {
        enabled: true,
        added: true,
        binaryPath: "/opt/claude/bin/claude",
        launchArguments: "",
        home: "/srv/j3/providers/claude-code_second",
      },
    } as const;
    const j3Copy: HarnessCopy = {
      source: "j3",
      version: "2.1.300",
      latest: "2.1.330",
      installable: true,
      task: null,
      last: null,
    };
    const [served] = withCopies(
      { state: { _tag: "ready" }, pinnedVersion: "0.7.1", providers: [account] },
      { "claude-code": j3Copy, codex: { ...j3Copy, source: "none", version: null } },
    ).providers;
    assert.deepStrictEqual(served, account);
  });
});

/**
 * A probe that, once `probe` answered, keeps the copy open for `duration`
 * from another handle, as a scanner does with a new executable that just
 * ran, or a process that ran it while it ends.
 */
const holdingAfter =
  (probe: Probe, fs: FileSystem.FileSystem, duration: Duration.Input): Probe =>
  (executable) =>
    Effect.gen(function* () {
      const said = yield* probe(executable);
      const opened = yield* Deferred.make<void>();
      yield* fs
        .open(executable, { flag: "r" })
        .pipe(
          Effect.andThen(Deferred.succeed(opened, undefined)),
          Effect.andThen(Effect.sleep(duration)),
          Effect.scoped,
          Effect.ensuring(Deferred.succeed(opened, undefined)),
          Effect.forkDetach,
        );
      yield* Deferred.await(opened);
      return said;
    });

/** A probe that runs the copy with `--version`, as the server's does, for Node standing in. */
const runsIt =
  (spawner: ChildProcessSpawner.ChildProcessSpawner["Service"]): Probe =>
  (executable) =>
    spawner.string(ChildProcess.make(executable, ["--version"], { stdin: "ignore" })).pipe(
      // Node says `v24.1.0`; a harness says its version without the `v`.
      Effect.map((output) => versionIn(output.replace(/^v/, ""))),
      Effect.orElseSucceed(Option.none),
    );

// On the file system of the machine the test runs on, Windows' included:
// what a real copy meets there between its download and its first run.
describe("J3 Bots' own copies on this machine's file system", () => {
  it.live(
    "installs a copy that runs, from its download through its first run",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        // Node itself stands in for the harness: a real executable that says a version.
        const binary = yield* fs.readFile(process.execPath);
        const version = process.versions.node;
        const { harnesses, home } = yield* setup({
          machine: HOST,
          probe: runsIt(spawner),
          prepare: (fake) => publishClaude(fake, version, binary, sha256Hex(binary), HOST),
        });

        yield* harnesses.install("claude-code");
        const copy = yield* copyWhen(harnesses, "claude-code", ended);
        assert.deepStrictEqual(copy.last?._tag, "installed");
        const executable = path.join(
          copyLayout(path, home, "claude-code").version(version),
          builds(HOST).claudeFile,
        );
        assert.deepStrictEqual(
          (yield* switchedTo).map((switched) => switched.executable),
          [executable],
        );
      }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
    // Node is over a hundred megabytes, copied and hashed twice.
    60_000,
  );

  for (const harness of ["claude-code", "codex"] as const) {
    it.live(
      `installs ${harness} although another program holds its new copy for a moment after its first run`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const version = harness === "codex" ? "0.172.0" : "2.1.326";
          const { harnesses } = yield* setup({
            machine: HOST,
            probe: holdingAfter(readsVersion(fs), fs, "2 seconds"),
            prepare: (fake) =>
              harness === "codex"
                ? publishCodex(fake, version, HOST)
                : publishClaude(fake, version, claudeBinary(version), undefined, HOST),
          });

          yield* harnesses.install(harness);
          const copy = yield* copyWhen(harnesses, harness, ended);
          assert.deepStrictEqual(copy.last, { ...copy.last, _tag: "installed" });
        }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
    );
  }
});

describe("a harness download", () => {
  it.effect("ends the release's answer when it is stopped before reading it", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      const home = path.join((yield* ServerConfig).home, "own");
      // The signal each request is sent with, which ends its connection once aborted.
      const sent: Array<AbortSignal> = [];
      const neverEnding = HttpClient.make((request, _url, signal) =>
        Effect.sync(() => {
          sent.push(signal);
          return HttpClientResponse.fromWeb(
            request,
            new Response(new ReadableStream<Uint8Array>(), { status: 200 }),
          );
        }),
      );
      // The answer has come; the download stops here, before its body is read,
      // as the server's stop may find it.
      const answered = yield* Deferred.make<void>();
      const downloading = yield* installRelease({
        release: {
          version: "2.1.326",
          url: `${CLAUDE_BASE}/2.1.326/linux-x64/claude`,
          sha256: sha256Hex(claudeBinary("2.1.326")),
          size: null,
          format: "executable",
          fileName: "claude",
        },
        layout: copyLayout(path, home, "claude-code"),
        files: yield* Layout,
        client: onlyTo(["https://downloads.test"])(neverEnding),
        probe: readsVersion(fs),
        platform: MACHINE.platform,
        report: (task) =>
          task._tag === "downloading"
            ? Deferred.succeed(answered, undefined).pipe(Effect.andThen(Effect.never))
            : Effect.void,
      }).pipe(Effect.forkChild);
      yield* Deferred.await(answered);

      yield* Fiber.interrupt(downloading);

      assert.deepStrictEqual(
        sent.map((signal) => signal.aborted),
        [true],
      );
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
  );
});
