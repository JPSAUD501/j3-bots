# Development

## First checkout

You need Git, [pnpm](https://pnpm.io) and Node, in the exact versions the root `package.json` names:
Node is pinned to the patch, since it is the Node a release carries.

```sh
git clone https://github.com/JPSAUD501/j3-bots.git
cd j3-bots
pnpm install --frozen-lockfile
```

The checks to run are in [AGENTS.md](../../AGENTS.md#verifying), and what makes a test worth keeping
is in [Testing](../internals/12_testing.md).

### Running J3 Bots itself from it

To use a commit no release has, on Linux, as the service that holds your real bots:

```sh
pnpm build
mkdir -p ~/.local/bin
ln -sf "$PWD/apps/server/dist/bin.mjs" ~/.local/bin/j3-bots
j3-bots doctor
j3-bots service install
```

- **`j3-bots update` refuses it.** Update it with `git pull`, `pnpm install --frozen-lockfile`,
  `pnpm build`, then `j3-bots service install`. That keeps no copy to roll back to, so
  [back up](../user/backup-and-moving.md) first.
- **The service names the Node that installed it,** by its real path. Run `service install` again after
  Node moves.
- **`install.sh` refuses to replace this link, and `j3-bots uninstall` refuses a checkout.** Remove it
  with `j3-bots service uninstall`.

## A development server

**Give it a home of its own.** `~/.j3-bots` holds a person's real bots, and it is where a server from
this checkout looks by default. The scripted agent answers through the real engine with no model, so
it spends nothing.

```sh
export J3_HOME="$(mktemp -d)" && echo "$J3_HOME"
J3_HOST=127.0.0.1 J3_PORT=4871 J3_TOOL_PORT=4872 J3_ENGINE_PORT=4873 \
  J3_SCRIPTED_AGENT="$PWD/packages/engine-t3/scripted-agent/agent.ts" \
  pnpm --filter @j3-bots/server start
```

- **The home cannot be inside a Git checkout,** this one included.
- **The first start of each home downloads the engine.** `J3_ENGINE_BINARY`, the path of an engine you
  already have, skips that. It must be the pinned version.
- **Leave `J3_SCRIPTED_AGENT` out to use real models.** Then every turn spends your allowance.

In another shell, make a pairing code and start the web client. Set `J3_HOME` there first: without it,
`pair` talks to your own server.

```sh
export J3_HOME=<the folder printed above>
node apps/server/src/bin.ts pair
VITE_J3_SERVER=http://127.0.0.1:4871 pnpm --filter @j3-bots/web dev   # http://localhost:5833
```

Without `VITE_J3_SERVER` the web client shows a sample team and needs no server. `/gallery` shows
every component in every state.

### The scripted agent

A message chooses what the bot does, as in `[[script:speak text=Hello]]`. `question` and `approval`
give a card to answer, and `slow` a turn long enough to stop.
[agent.ts](../../packages/engine-t3/scripted-agent/agent.ts) has the rest. Any other message gets
"Scripted reply."

## The desktop app

```sh
pnpm --filter @j3-bots/desktop dev       # builds what it needs, then starts it
pnpm --filter @j3-bots/desktop package   # this system's packages, in apps/desktop/release/
```

The development app keeps its data, its links and its autostart apart from an installed J3 Bots.
`package` publishes nothing, and runs on Linux x64, Windows x64 and Apple silicon. Most streaming
services refuse its macOS and Windows packages, unless you [sign them](releasing.md#vmp).

Its tests drive the packed app, **not the source**. Pack again after each change to the app, and build
the web client again after each change to that. Run `dev` once before them: it fetches Electron and the
extensions.

```sh
pnpm --filter @j3-bots/web build
cd apps/desktop
pnpm exec vp pack
dbus-run-session -- xvfb-run -a pnpm exec vp test run --config ../../vite.config.ts test/<file>
```

**A packaged app cannot be pointed at a feed of your own.** It always asks this repository's GitHub
releases, whatever `publish` says in `electron-builder.yml`, and installs only what their signed list
names. So the whole update is seen only from one published release to the next.

## The Android app

`pnpm --filter @j3-bots/mobile android` builds the development variant, installs it on a phone or an
emulator and starts Metro. `dev` starts only Metro. The variant installs beside a released J3 Bots.

An APK as the release makes it needs a key of your own. Use `x86_64` for an emulator:

```sh
cd apps/mobile
APP_VARIANT=production pnpm exec expo prebuild --platform android --clean --no-install
cd android
APP_VARIANT=production ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
KS_PASS=<password> apksigner sign --ks <keystore> --ks-key-alias <alias> \
  --ks-pass env:KS_PASS --key-pass env:KS_PASS \
  --out j3-bots.apk app/build/outputs/apk/release/app-release-unsigned.apk
```

`apksigner` is in the Android SDK, under `build-tools/<version>/`.

- **Gradle needs `APP_VARIANT` too.** It bundles the app's config with the JavaScript.
- **It has the released app's id and another key,** so Android refuses it over a released J3 Bots. Use
  a device without one, rather than uninstall it: that deletes its pairing and unsent messages.
- **`--clean` replaces the native project.** Run `pnpm --filter @j3-bots/mobile android` to go back to
  the development variant.

## One scenario on the real engine

This is the quickest way to see what T3 Code really does with a command. It uses no model.

```sh
cd packages/engine-t3
J3_CONFORMANCE_HOME="$HOME/.cache/j3-conformance" \
  pnpm exec vp test run --config conformance/vite.config.ts --dir . -t "<the scenario's name>"
```

It takes a minute or two, and downloads the engine only the first time. Port 3791 must be free, so run
one at a time. A turn the scenario does not perform never ends: end it with `engine.stop`.

## When a check fails

- **Exit code 137 is not a type error.** The system killed the process for lack of memory. The root
  `pnpm typecheck` checks packages at the same time, and web and desktop are the largest: typecheck the
  killed one alone.
- **`pnpm test` stops at the first package that fails.** The ones after it did not run. Run them on
  their own before you say they pass.
- **A test that times out on a busy machine** may be only slow. Run it alone with
  `--testTimeout 60000` before you blame the change, or clear it.
- **A desktop test hangs on "Connecting…" after it pairs.** The system's keyring is locked, and the
  app waits for it. `dbus-run-session` gives the test a session with no keyring.
- **`browserExtensions` fails alone.** Its extensions run only in Chromium's sandbox, which Ubuntu
  refuses to a program it does not know, so the tests run without it. CI installs the sandbox's helper,
  and CI decides.
- **A desktop test hangs only in CI.** Suspect an uncaught exception in Electron's main process: it
  opens a box that waits for a click and logs nothing (seen on 2026-12-23).
- **The emulator does not start, or is killed.** Gradle's daemons keep their memory after a build. Run
  `./gradlew --stop` in `apps/mobile/android` first.
- **`pnpm web-budget` grows in every window.** Look for a schema that moved into the first load before
  you raise a budget. A route's `validateSearch` is in every window, with the whole module its schema
  lives in. Give that schema a module of its own.
