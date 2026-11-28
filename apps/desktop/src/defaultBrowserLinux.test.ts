// SPDX-License-Identifier: AGPL-3.0-or-later
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { isDefaultOnLinux, makeDefaultOnLinux } from "./defaultBrowserLinux.ts";
import { renderBrowserEntry } from "./desktopEntry.ts";

/** A user's own desktop, empty but for what the test writes, apart from this machine's. */
const freshDesktop = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped();
  const env = {
    PATH: "/usr/local/bin:/usr/bin:/bin",
    HOME: home,
    XDG_DATA_HOME: path.join(home, "data"),
    XDG_CONFIG_HOME: path.join(home, "config"),
    XDG_DATA_DIRS: path.join(home, "system"),
    XDG_CURRENT_DESKTOP: "GNOME",
  };
  return { env, applications: path.join(env.XDG_DATA_HOME, "applications") };
});

/** What the system itself names its web browser. */
const systemBrowser = Effect.fn(function* (env: Readonly<Record<string, string>>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const handle = yield* spawner.spawn(
    ChildProcess.make("xdg-settings", ["get", "default-web-browser"], {
      env: { ...env },
      extendEnv: false,
      stdin: "ignore",
      stderr: "ignore",
    }),
  );
  return (yield* handle.stdout.pipe(Stream.decodeText, Stream.mkString)).trim();
}, Effect.scoped);

describe("the app as Linux's web browser", () => {
  it.effect("writes its entry, and the system names it its web browser for both schemes", () =>
    Effect.gen(function* () {
      const { env, applications } = yield* freshDesktop;
      const entry = {
        applications,
        name: "j3bots-dev-browser.desktop",
        text: renderBrowserEntry({ name: "J3 Bots", command: ["/opt/J3 Bots/j3-bots"] }),
        env,
      };
      assert.strictEqual(yield* isDefaultOnLinux(entry), "no");
      assert.isTrue(yield* makeDefaultOnLinux(entry));
      assert.strictEqual(yield* isDefaultOnLinux(entry), "yes");
      assert.strictEqual(yield* systemBrowser(env), "j3bots-dev-browser.desktop");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
