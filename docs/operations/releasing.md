# Releasing J3 Bots

A release is a version tag, with one version for the server, the web client it serves, the desktop app and the Android app. Each release pins the exact T3 Code version it was tested with, and only that pairing is supported. Pushing the tag builds the desktop packages on Linux, macOS and Windows, each with the server runtime its platform runs local mode on, the server's archives on x64 and arm64 Linux and a signed Android APK, gathers their [symbols](#reading-a-stack-from-a-release), lists them all in a signed `SHA256SUMS`, and uploads them to a draft GitHub release. A maintainer checks the draft and publishes it. Every day `main` changed, a [nightly](#nightlies) is built the same way and published as a pre-release with no review. Installed apps are offered a release, and `install.sh` finds it, only once it is published. Every paired client then opens the update prompt, which updates the server first and the app after it ([Clients: the update prompt](../architecture/clients.md#the-update-prompt)). An AppImage and a Windows install download it in the background and, when the operator chose "Later", install it as they quit; with "Update automatically" turned off, they wait for the prompt or "Restart to update" in Settings → About. A deb and a Mac build say it is out and link to it ([Clients: desktop](../architecture/clients.md#desktop)).

The desktop builds are not code-signed yet. The macOS and Windows ones are signed for Widevine's Verified Media Path only once the project has a castlabs EVS account, which it does not have yet: until then they keep the development signature, and streaming services that require VMP refuse their protected video, while Linux plays it ([VMP](#vmp)). The Android APK is signed with the project's own key, and every file of a release is covered by `SHA256SUMS`, which the release key signs. See [Signing](#signing) below.

## What a release contains

The server:

| File | What it is |
| --- | --- |
| `j3-bots-<version>-linux-x64.tar.gz`, `j3-bots-<version>-linux-arm64.tar.gz` | The server, its web client and the Node it runs on ([decision 0015](../decisions/0015-a-release-is-a-self-contained-archive.md)) |
| `j3-bots-<version>-chrome-link.zip` | J3 Link for Chrome, the extension the desktop app carries for the person's own Chrome, Edge or Brave, to load unpacked ([decision 0141](../decisions/0141-the-persons-own-chrome-shares-chosen-sites-through-an-extension-the-desktop-relays.md)) |
| `SHA256SUMS` | The SHA-256 of every other file of the release, the desktop's, the APK and J3 Link's included ([What verifies a release](#what-verifies-a-release)) |
| `SHA256SUMS.sig` | The Ed25519 signature over `SHA256SUMS`, made with the [release key](#the-signing-key) |
| `install.sh` | The installer: `curl -fsSL https://github.com/JPSAUD501/j3-bots/releases/latest/download/install.sh \| sh`, and for a pre-release `curl -fsSL https://github.com/JPSAUD501/j3-bots/releases/download/v1.4.0-rc.1/install.sh \| sh -s -- --version 1.4.0-rc.1` |

`install.sh` installs the latest release unless `--version` names one: it reads the repository's `releases/latest` page, which never names a pre-release or a draft, and refuses an answer that is not a plain `x.y.z` (**Read** in T3 Code's `scripts/install.sh` at `db51b67`, `:190-197`, which reads the same page). A pre-release is installed only by name, and from its own tag's address: `releases/latest/download/install.sh` answers only once a release that is not a pre-release is published, so until then the per-tag form above is the only one that works. A [nightly](#nightlies)'s tag is its version with no `v`, so its address is `releases/download/0.3.1-nightly.20261124.57/install.sh`, and `install.sh` downloads its files from there. It checks the signature on `SHA256SUMS` first, then downloads the archive for the machine's architecture into a private temporary folder and installs it only if its digest is the one in `SHA256SUMS`. [Installing J3 Bots](install.md#install) describes what it installs where.

### What verifies a release

[Decision 0031](../decisions/0031-a-release-is-signed-and-a-nightly-is-a-pre-release-of-the-next-patch.md) sets these formats. `install.sh`, the server and the apps all check them the same way.

- **`SHA256SUMS`** has one line per file of the release, `<sha256>  <name>`: 64 lowercase hex digits, two spaces, and the file's name on the release, as `sha256sum` writes it. Lines end in LF and are sorted by name (`LC_ALL=C`). The file lists every other file of the release: the server archives, `install.sh`, the APK (from its bytes after `apksigner`), every desktop package and block map, the symbols, and the feed files. It doesn't list itself or its signature.
- **`SHA256SUMS.sig`** is the raw 64-byte Ed25519 signature (RFC 8032, with no prehash) over the exact bytes of `SHA256SUMS`. It's written in standard base64 with padding, 88 characters on one line, followed by one LF.
- **The public keys** are the files in `release-keys/` at the repository's root, one Ed25519 key per file in PEM (`-----BEGIN PUBLIC KEY-----`). A signature is good when any of them verifies it. Whatever can't read that folder when it runs carries a copy of the same text: `install.sh` does, and so does `RELEASE_KEYS` in `packages/release/src/keys.ts`, which the server and the apps verify with; and `scripts/release-keys.test.ts` fails when a copy differs from the folder. `release-keys/retiring/` exists only while a leaked key is being replaced ([If the key leaks](#if-the-key-leaks)): `sign` accepts a key there, and nothing carries it.

A verifier checks the signature before it reads a digest from `SHA256SUMS`, and installs nothing when either check fails. `install.sh` verifies with `openssl pkeyutl -verify -pubin -rawin`, which needs OpenSSL 3. On an older OpenSSL, or with LibreSSL, it refuses before it downloads anything and says to install OpenSSL 3. It never falls back to the digest alone.

The desktop app:

| Platform | Packages | Feed | Updates itself |
| --- | --- | --- | --- |
| Linux x64 | `J3-Bots-x86_64.AppImage`, `j3-bots_<version>_amd64.deb` | `latest-linux.yml` | The AppImage does: it is replaced in place, unless its folder is one the user cannot write to, as `/opt`, where it links to the release as the deb does. The deb does not: installing it takes root, which the app never asks for, so it links to the release |
| macOS x64 and arm64 | `J3-Bots-<version>-<arch>-unsigned.dmg` and `.zip`, with a `.blockmap` each | `latest-mac.yml` | No: macOS installs an update only for a signed app. The app links to the release, and each new version is downloaded by hand |
| Windows x64 | `J3-Bots-Setup-<version>-unsigned.exe` and its `.blockmap` | `latest.yml` | Yes. Windows SmartScreen warns before the first install of an unsigned installer |

Each desktop package for a platform the app runs local mode on carries the server runtime for it, in its resources as `server-runtime/` ([decision 0015](../decisions/0015-a-release-is-a-self-contained-archive.md)): the AppImage and the deb (`linux-x64`), the Windows installer (`win32-x64`), and the arm64 dmg and zip (`darwin-arm64`). The x64 Mac build carries none: on an Intel Mac the app only connects to a server. The runtime is the server archive's folder without `web/`, since the app brings its own web client, and without the `sh` launcher, since the app starts Node itself:

```
server-runtime/
  node/bin/node         the Node release package.json pins; node/node.exe on Windows
  server/               the server bundle, with its prompt files, the packages it
                        carries (node_modules/) and its codecs' WebAssembly (codecs/)
  release.json          version (the app's), platform, Node release and engine
  LICENSE
  APP-STORE-PERMISSION
  THIRD_PARTY_NOTICES   Node, and what the server bundle holds
```

`pnpm release --server-runtime` builds it into `dist/release/server-runtime/<platform>/`, and each platform's `extraResources` in `apps/desktop/electron-builder.yml` copies it into the package. electron-builder only warns when such a folder is missing, so a build hook, `apps/desktop/scripts/afterPack.ts`, fails the build of a package that lacks the runtime its platform needs, carries one of another version or platform, or carries one where local mode does not run. The engine is not in it: the server downloads it on its first start. The runtime on disk is 155 MB for Linux, 152 MB for macOS and 105 MB for Windows, almost all of it Node. Copied out of the AppImage and started with no Node on `PATH`, its server answered `/health` 0.3 s after it started, and had downloaded the engine and started it 8.2 s after (**Verified** on a Linux x64 VM).

What the runtime adds to each package (1 MB is 1,000,000 bytes):

| Package | Without it (`v0.2.0`) | With it | Added |
| --- | --- | --- | --- |
| `J3-Bots-x86_64.AppImage` | 121.5 MB | 169.0 MB | 47.5 MB |
| `j3-bots_<version>_amd64.deb` | 103.2 MB | 140.0 MB | 36.8 MB |
| `J3-Bots-Setup-<version>-unsigned.exe` | 123.8 MB | 152.2 MB | 28.4 MB |
| `J3-Bots-<version>-arm64-unsigned.dmg` | 135.0 MB | 180.9 MB | 46.0 MB |
| `J3-Bots-<version>-arm64-unsigned.zip` | 130.6 MB | 174.7 MB | 44.0 MB |
| `J3-Bots-<version>-x64-unsigned.dmg`, `.zip` | 140.3 MB, 136.0 MB | the same | none |

**Verified**: the sizes without it are `v0.2.0`'s, built from the commit before the runtime was added; the sizes with it are that commit's packages with the runtime, built on a Linux x64 VM and by CI on GitHub's macOS and Windows runners.

The feed files are electron-updater's: the version, each file's name, size and SHA-512. Installed apps read them from the latest published release. A pre-release has the same three names (**Verified** on Linux: a build for GitHub of `0.1.0-beta.1` wrote `latest-linux.yml`), so what keeps it from apps on a release version is only its pre-release mark. The block maps let an app download only what changed; the AppImage carries its own. The macOS and Windows files are named as the build configuration asks (**Verified** on GitHub's runners: `v0.1.0` built `J3-Bots-0.1.0-arm64-unsigned.dmg` and `J3-Bots-0.1.0-arm64-unsigned.zip`, the same for x64, each with its `.blockmap`, `J3-Bots-Setup-0.1.0-unsigned.exe` with its `.blockmap`, `latest-mac.yml` and `latest.yml`). The app they hold has not been run on macOS or Windows. The AppImage's name carries no version so that electron-updater replaces it in place: when the file's name has a version, it deletes that file and installs the new version under the release's name (**Read** in electron-updater 6.8.9, `AppImageUpdater.js:72-115`).

### What electron-updater's install leaves

The app installs an update with electron-updater's own install step, unmodified. These follow from it, and fixing them would mean replacing that step (**Read** in electron-updater 6.8.9):

- **A renamed AppImage with a version in its name is replaced under the release's name.** electron-updater deletes the running file and moves the update to `J3-Bots-x86_64.AppImage` beside it when the running file's name has an `x.y.z` and is not the release's (`AppImageUpdater.js`, `doInstall`). Someone who keeps a stable AppImage under the release's name and a renamed nightly beside it gets the stable one overwritten by the nightly's update. Keep a second AppImage in a folder of its own, or under a name without a version.
- **An AppImage install that fails after the old file is deleted leaves nothing to restart.** electron-updater deletes the running file before it moves the new one in. If the move then fails, as on a full disk, the app keeps running, says the install failed and links to the release, but a later plain restart starts nothing, since the file it would start is gone. Download the AppImage again from the link.
- **A Windows installer that fails to start can still close the app.** electron-updater starts the installer without waiting for it and schedules the quit at once (`NsisUpdater.js`, `doInstall`; `BaseUpdater.js`, `quitAndInstall`). If the launch fails, the app closes without updating and does not start again by itself. Started again, it runs the version it ran, and its check finds the download again.
- **An unpacked AppImage unpacks the new one twice.** Where FUSE is missing, electron-updater runs the new AppImage once to finish its install, then the app's restart runs it again, and each unpacks it into the temporary folder. It costs time only.

The Android app:

| File | What it is |
| --- | --- |
| `j3-bots-<version>-android-arm64.apk` | The app's production variant (`APP_VARIANT=production`: "J3 Bots", `dev.j3bots.mobile`), with its JavaScript bundled, for arm64 phones, signed with the release key ([Android signing](#android-signing)), whose certificate's SHA-256 is `bfd3b598e6bd1c1ccdc969076a4254fd5a3696bddd5092df44b2bb51581431ff` |

**Verified** on the published `j3-bots-0.1.0-rc.1-android-arm64.apk`, with build-tools 37.0.0: `apksigner verify --print-certs` verifies it, with schemes v2 and v3 and one signer, whose certificate's SHA-256 is the one above, and `aapt2 dump badging` reads package `dev.j3bots.mobile`, label "J3 Bots", version name `0.1.0-rc.1`, version code 10,001 (the formula of 0.3.0 and before), and native code for `arm64-v8a` only.

The APK carries the release's version as its version name, and a version code made from it (`apps/mobile/src/androidVersionCode.ts`). Android installs an APK over the app only when its version code is not lower than the installed one's, so the code grows with the version. The code is:

```
major * 100,000,000 + minor * 1,000,000 + patch * 10,000 + stage
```

The stage is 9,999 for the release, 9,000 + n for a release candidate `-rc.n`, and for a [nightly](#nightlies) the days from 2026-01-01 to its date, plus one. So `0.3.1-nightly.20261124.57` is 3,010,328, below `0.3.1-rc.1`, 3,019,001, which is below `0.3.1`, 3,019,999. A hotfix `1.4.1`, 104,019,999, stays below `1.5.0`, 105,009,999, whenever it is tagged. A nightly's run number takes no part in it; a day has one nightly at most ([Nightlies](#nightlies)), so no two nightlies share a code.

The major goes up to 20, the minor and the patch up to 99, a release candidate up to `rc.98`, and a nightly's date from 2026-01-01 to 2050-08-21. That keeps the code under 2,100,000,000, the largest Google Play takes. A version outside these, or with another pre-release label such as `-beta.1`, has no version code. So a tag is `x.y.z` or `x.y.z-rc.n` within these limits, and only the nightly workflow names an `x.y.z-nightly.YYYYMMDD.run`. The workflow's first job refuses any other version before anything is built. It checks the version in the shell, since it may write and so runs no code from the repository. Its check and `androidVersionCode` each name the other, and a change to one is made to both.

It needs no Expo or Firebase project: its notifications come over its own link to the server ([decision 0128](../decisions/0128-the-android-app-keeps-its-own-link-to-the-server-and-notifications-come-over-it.md)). It holds no development client: the generated project compiles `expo-dev-launcher` and `expo-dev-menu` for a release build from their stubs, which start no launcher, open no menu and never reach Metro (**Read** in `expo-dev-launcher` 58.0.21 and `expo-dev-menu` 58.0.13, `android/build.gradle`: their `release` source sets are `src/disableInRelease`, and the launcher's and the menu's own dependencies are `debugImplementation` only). The release build also runs R8, which the generated project turns on (`android.enableMinifyInReleaseBuilds`). `SHA256SUMS` lists it by its digest after signing, so an app that installs an update itself can check the download before it hands it to Android, which then checks the APK's signature itself. [Clients: installing the Android app](../architecture/clients.md#installing-the-android-app) describes the install.

### Reading a stack from a release

| File | What it is |
| --- | --- |
| `j3-bots-<version>-symbols.tar.gz` | The source maps of the server's, the web client's, the desktop app's and the Android app's bundles. J3 Link and the two scripts the desktop app runs in a page, `reader.js` and `presence.js`, are built without one |

No package carries a source map, and no bundle names one: they are megabytes that only someone reading an error uses. `scripts/symbolicate.ts` reads them from this file instead, with no network, in a checkout with its dependencies installed. It prints the text it is given with the function, the source file and the line of each position, from a stack, a whole server log or a list. React Native's own files do not parse as JavaScript, so there the function is the one Metro wrote into the map:

```sh
node scripts/symbolicate.ts j3-bots-1.4.0-symbols.tar.gz < server.log
node scripts/symbolicate.ts j3-bots-1.4.0-symbols.tar.gz server/bin.mjs:812:14 web/index-B1x2.js:9:2000
```

A bundle is named by its artifact and its file name, `server/<file>`, `web/<file>`, `desktop/<file>` or `android/index.android.bundle`, with the release's version beside it, whatever folder it runs from. Keep to that name wherever a position is written down. The version matters: `bin.mjs` and the desktop app's bundles have no hash in their names, so another release's symbols give a wrong line for them without an error.

An error of the Android app's Kotlin names only the classes it went through, `android/PhoneLinkService:0:0`, which the symbols do not hold and the script leaves as they are. R8 numbers the lines of a release anew, even of classes it is told to keep and not to rename, so a line would need the map R8 writes and the method's name beside it (**Verified** with R8 9.2.14, the one of the Android Gradle plugin 9.2.1). The names of the app's own classes stay as in the source (`modules/crash-notes/android/consumer-rules.pro`).

Every job that builds a bundle stages its maps (`scripts/stage-symbols.ts`), even one another job builds too, because pnpm cuts its folder names shorter on Windows, the bundler writes those names into the bundles as comments, and so a chunk that has a hash in its name gets another one there (**Verified** on 0.29.1's packages: `main-CoC8uGyV.mjs` on Windows, `main-DOY3YCnn.mjs` on Linux and macOS, with the same code). Staging takes what differs between systems out of the maps, so those of a bundle with the same name come out the same. When they do not, packing warns and keeps both, the other one in a folder named after its builds (`server/desktop-windows/bin.mjs.map`), and the script gives both places of a position that has two.

## Cutting a release

1. Pick the version. It is [semver](https://semver.org): `1.4.0` for a release, `1.4.0-rc.1` for a pre-release. A tag takes only these two forms, with a major version up to 20, a minor and a patch up to 99 and a release candidate up to `rc.98`, the versions the Android app can number ([its version code](#what-a-release-contains)). The tag is the version with a `v`: `v1.4.0`.
2. Write the release's notes as `packages/i18n/src/releaseNotes/v<x.y.z>.ts` ([decision 0124](../decisions/0124-a-releases-notes-are-one-typed-file-that-opens-after-an-update.md)), list it in that folder's `catalog.ts` and its number in its `index.ts`, put its pictures and clips in `docs/releases/media/v<x.y.z>/` ([Release media](release-media.md) says how to make them), and commit them to `main`. Release candidates use the notes of the version they lead to; a patch release needs notes too. Make sure the commit to release is on `main`, has the notes, runs on the newest Electron security release castlabs has built ([Electron](#electron)), and its CI passed: its tests check that the file is listed and that its media folder holds exactly the files it names, within their sizes. The notes are one `ReleaseNotes` value, every text in English and Brazilian Portuguese, which the apps show as **What's new** (opening by itself once after an update), the release workflow writes as the GitHub release's description, and the server's build writes into the `j3-app` skill, so a bot knows what its server's release brought. See [the release's notes](#the-releases-notes) for how each part is written.
3. Tag it and push the tag:

   ```sh
   git tag -a v1.4.0 -m "J3 Bots 1.4.0"
   git push origin v1.4.0
   ```

4. Watch the **Release** workflow in the repository's Actions tab. Its first job refuses a tag the Android app cannot number or whose commit has no `packages/i18n/src/releaseNotes/v<x.y.z>.ts`, and stops when `ANDROID_CERT_SHA256` is not a SHA-256, then creates a draft release for the tag, saying the desktop builds are not code-signed, and marks it a pre-release when the version has a suffix. Then one job per desktop platform builds the server runtime for its platform, the web client and the app, packages them with the tag's version (on macOS and Windows signed for [VMP](#vmp) in production when the `vmp` job found the EVS account, else with the development signature, which the job says) and checks the packaged runtime with `scripts/check-server-runtime.ts`: its files and `release.json` carry the tag's version, its Node is the pinned one, its server prints `j3-bots v<version>` and starts, answering `/health`, then stops with code 0 when its stdin ends, as the desktop app stops it. Its packaging fails when a package holds a source map. One job per Linux architecture builds the server's archive with the tag's version and runs the same smoke as CI on it: the archive with no Node on `PATH`, and `install.sh` from a local mirror; the linux-x64 one also writes the release's description from its notes (`scripts/release-notes.ts`). One job builds the APK unsigned, and another signs it. Before it builds, the APK's job resolves the build's Gradle plugins on its own, up to three times a minute or two apart, since the Gradle Plugin Portal now and then does not answer for a while, and a single try failed the job before it built anything (**Verified**: the runs of `v0.3.0`, `v0.4.0` and the first nightly failed so, and the first two passed when the job was run again). The second and third tries refresh the dependencies (`--refresh-dependencies`): a repository may also answer "not found" for a while for what it holds, and Gradle keeps that answer, so a plain retry fails at once with it (**Verified**: Maven Central did so for `kotlin-stdlib` 2.3.0 on 2026-12-01, and the plain tries 2 and 3 of a CI run took 4 seconds each). CI's Android job uses the same steps (`.github/actions/android-native`). The signing job fails at once when any of the [four signing secrets](#android-signing) is missing. `symbols` packs the source maps the building jobs staged into [one file](#reading-a-stack-from-a-release). Once all of those are done, another job writes `SHA256SUMS` of every file they made and `install.sh`, and `sign` signs it with the [release key](#the-signing-key), failing at once when the key is missing and when its signature does not verify with a key in `release-keys/`. A last job checks that `SHA256SUMS` lists exactly the files to upload, with their digests, that the release is still a draft marked as its version says, uploads every package, feed file, archive, the APK, `SHA256SUMS`, `SHA256SUMS.sig` and `install.sh` to it, and writes the description: the notes in English, then the install section the draft was made with. A run took about 12 minutes from the tag's push to the upload (**Verified** for `v0.1.0-rc.1` on GitHub's runners, before `checksums` waited for the desktop jobs and `sign` was added). For it and for `v0.1.0`, all ten jobs then passed, and each draft had every file in the tables above but `SHA256SUMS.sig`, 20 of them.
5. Open the draft under Releases. Check that it has every file in the tables above and that its description opens with the release's notes: what the release is for, "What's new" with the highlights first, whose bold leads the update prompt shows, then the features with their pictures, "Updating", "Known limits" and the install section. Change nothing there by hand that the notes file should say, since the apps show the file. Add no file: the upload job checked that the draft holds exactly the files `SHA256SUMS` lists, and a file added after that is published with no signature.
6. Publish it. Leave a pre-release marked as one. Apps on a release version read GitHub's latest release, which skips pre-releases, and look in it for `latest-linux.yml`, `latest-mac.yml` or `latest.yml`; a pre-release published as a release has them too, so every installed app would take it as an update (**Read** in electron-updater 6.8.9, `providers/GitHubProvider.js`, `getLatestTagName`, and `AppUpdater.js`, which turns pre-releases on only for an app that runs one). The workflow refuses to upload to a draft whose pre-release mark disagrees with its tag, as one drafted by hand before the tag was pushed can, both as it starts and again just before the upload, so a mark changed on the draft while the run built is refused too. Set it back and re-run the upload job.

Installed apps check at start and every six hours, so most see a release within six hours of its publication. Until the first release is published, their check fails and Settings says it couldn't get the latest version.

### The release's notes

One file per release, `packages/i18n/src/releaseNotes/v<x.y.z>.ts`, of type `ReleaseNotes` ([decision 0124](../decisions/0124-a-releases-notes-are-one-typed-file-that-opens-after-an-update.md)); `v0.18.0.ts` is a whole example. Every text is written in English and Brazilian Portuguese, and a language missing does not type-check. A word between backticks is code, such as a command; nothing else is marked up. Write in the order it is read:

- **`summary`:** one or two sentences on what the release is for the person using it, and the T3 Code version it pins.
- **`hero`** (optional): one picture or clip of the release's best feature, over its highlights.
- **`highlights`:** up to five, the most important first, each a whole short sentence of up to 160 characters that names the feature it is about. The update prompt shows them before the release is installed, read from the GitHub release, where the workflow puts them first under "What's new" as bold items: the layout every server reads, the ones before 0.19.0 included.
- **`areas`:** the features grouped by the part of J3 Bots they are in (the browser, the bots and conversations, updates, AI accounts, around the app, Android). A feature has a title of what you can now do, one or two short paragraphs, and, where they help, a picture or a clip (`media`), where to find it or turn it off (`where`) and the pull requests that brought it (`pulls`, which only the GitHub release links). Write them for someone who isn't technical: no protocols, migrations or file names, and nothing about what was fixed unless people noticed it. Define each feature as a constant, so a highlight can name it.
- **`updating`:** the protocol and whether it is the release before's, what an app or a server that has not updated yet shows, then each part: the server, from Settings → About or `j3-bots update` on its machine, with this release's migrations and what each changes; the desktop app and the Android app, which follow the server from the update prompt; the web client, which comes with the server. Then, under a "Rolling back" heading, what `j3-bots update --rollback` to the release before puts back, what is lost with it, and whether the apps still talk to the older server.
- **`limits`:** under a "Not tried for real yet" heading, what was checked only by tests or fakes; under "Limits of this version", what does not work yet.

The notes of 0.17.1 and earlier are only on their GitHub releases. The apps show every later release, up to the one their server runs, from the notes they shipped with, so notes cannot be changed for a release that is already out without shipping a newer app. Their media is never changed or removed once released: a fix comes under another name.

## If something goes wrong

- **A package or server job failed.** Fix the cause on `main`, delete the draft release and the tag (`git push --delete origin v1.4.0`, then `git tag -d v1.4.0`), and tag again. Never move a published tag: installed apps may already have the version it named.
- **A published release is broken.** Publish a newer version that fixes it. electron-updater does not downgrade, so withdrawing the release only stops apps that have not downloaded it yet.
- **The tag is not a version.** The workflow's first job refuses any tag that is not `v` and `x.y.z` or `x.y.z-rc.n` within the limits above (no leading zeros), before anything is built. That includes semver build metadata: `v1.2.3+build.1` is refused, since no version a release carries has any. The check runs in the C locale, so its letter and digit ranges are ASCII alone whatever the runner's locale. It also stops when the repository variable `ANDROID_CERT_SHA256` is not a SHA-256, before it writes the draft's notes, which give it.
- **The upload job says the draft holds a file nobody signed.** The draft existed before the run, from an earlier try or made by hand, and has a file `SHA256SUMS` does not list, or one that isn't fully uploaded. The lines marked `+` in the job's output name them. Delete those files from the draft and re-run the failed jobs. Nothing is published from a draft that fails this check.
- **The `sign` job failed.** It says why: `RELEASE_SIGNING_KEY` is missing from the `release-signing` environment, or the key in it isn't the one in `release-keys/`, so its signature doesn't verify. Set the right key ([The signing key](#the-signing-key)) and re-run the failed jobs. Never commit a new public key to make a release pass: every installed copy checks against the keys it carries, not against the ones in a newer commit.
- **The `vmp` job failed.** The `vmp-signing` environment holds only one of `CASTLABS_EVS_ACCOUNT` and `CASTLABS_EVS_PASSWORD`. Set both, or remove both to release with the development signature ([VMP](#vmp)), and re-run the failed jobs.
- **A macOS or Windows desktop job failed at "Sign in to castlabs EVS" or at VMP.** The secrets are set, so the release signs for production, and it says why it could not: the account's password is wrong or the account was locked, EVS did not answer, or the signature did not verify. Fix the secret ([VMP](#vmp)) and re-run the failed jobs. When EVS itself is down, as it was once in May 2022, wait for it rather than ship a release that streaming services refuse on those systems; to release without the signature on purpose, remove both secrets first, and the draft's notes say so.
- **The `symbols` job warns that not every build made the same bundles.** The release is good: do not hold it back. Two jobs built a file of the same name with different code or sources, so some positions in it have two meanings, and someone reading a stack has to know which system it is from. To fix it for the next release, compare the `symbols-*` artifacts of the run: a difference that comes only from the system a job runs on is taken out in `scripts/symbols.ts`, and any other is a build that does not give the same result twice.
- **The Android sign job failed, and its retry is more than 7 days after the build.** The unsigned APK it signs is an artifact kept for 7 days. Once it has expired, "Re-run failed jobs" fails to download it: use "Re-run all jobs", which builds it again.

## What the workflow may do

`.github/workflows/release.yml` runs when a tag matching `v*` is pushed, and when the [nightly](#nightlies) on `main` calls it: never on a pull request, so code from a fork never runs in it. It and the nightly are the only workflows with `contents: write`. Only three jobs that run steps have it, and none of them checks out or runs code from the repository. They're the one that creates the draft, the one that uploads to it, and the nightly's `prune`. The upload job takes the files the other jobs built as artifacts, and refuses to upload to a release that is no longer a draft. After the upload, it lists the draft's files through GitHub's API and fails unless they are exactly `SHA256SUMS`, `SHA256SUMS.sig` and the files `SHA256SUMS` lists, each fully uploaded, so a draft reused from an earlier try can't carry an unsigned file into a release. The nightly's `release` job grants `contents: write` only so that the release workflow it calls can give it to those two jobs. The jobs that install dependencies and build have `contents: read`, as every other workflow does. Each job that builds hands its files over as an artifact named `release-<something>` and is in the `needs` of both `checksums` and the upload job, which would otherwise start without waiting for it: the desktop jobs, the server jobs, `chrome-link`, `symbols`, and `android-sign`, which signs what `android` built. A job added later is added to both. `checksums` reads those files and runs none of them. The upload job refuses two files with the same name, and any file `SHA256SUMS` does not list with its digest. Before that, `checksums` refuses a file whose name GitHub would change on upload, anything but letters, digits, `.`, `_` and `-`, starting with a letter or a digit (GitHub turns a space into a dot, for one), so the names `SHA256SUMS` lists and checked for duplicates are the ones the release serves. Every job but the desktop jobs, `android-sign` and `sign` uses the run's own `GITHUB_TOKEN` and no other secret.

The Android app is built and signed by two jobs, so that the key never meets code from the repository or its dependencies:

- **`android`** builds the APK unsigned (`plugins/unsignedRelease.js`) and holds no secret. Gradle runs build scripts and plugins from `node_modules` and downloads from Maven repositories, and a process started by `pnpm install` or `expo prebuild` could outlive its step, so this job is never given the key. It hands the APK to the next job as `android-unsigned`, an artifact `publish` does not take.
- **`android-sign`** reads the four secrets of the `android-signing` environment, which admits only `v*` tags and `main`: neither a pull request nor another branch can reach them, and whoever may push a `v*` tag or merge to `main` can use the key. The repository's "release tags" ruleset lets only admins create, update or delete a `v*` tag; GitHub Actions has no bypass on it, since any workflow on any branch acts as GitHub Actions. A nightly's tag is outside `v*` ([Nightlies](#nightlies)), and `main` takes a change only through a pull request and its checks. It checks nothing out, installs nothing and runs nothing from the repository or the build: it downloads the unsigned APK, writes the keystore to the runner's temporary folder, readable by its user only, and signs with the runner image's own `apksigner`, which reads the passwords from its environment, never its command line. The keystore is deleted in the next step, which runs even when signing failed. The job then fails unless `apksigner verify` verifies the APK and every signature it carries is made with one certificate, whose SHA-256 is the repository variable `ANDROID_CERT_SHA256`: the digests it prints, one for each signature scheme, must come to exactly one distinct value, that one. It also fails unless `zipalign -c -P 16 4` finds the native libraries aligned to 16 KB pages. It hands the APK to `publish` as `release-android`.

`SHA256SUMS` is signed the same way: `sign` reads the one secret of the `release-signing` environment and runs only the runner's `openssl` ([The signing key](#the-signing-key)).

**VMP is signed in the job that builds.** Whether it is, is decided first by the `vmp` job, which reads only whether the two secrets are set, through the same environment, and passes `production` or `development` to the desktop jobs and the draft's notes. The signature goes between electron-builder's steps: on macOS after the fuses and before the app is code-signed, on Windows after the executable is signed and before the installer is built (castlabs' wiki, EVS), so a job of its own would have to repackage what another built. So the macOS and Windows desktop jobs read the EVS account from the `vmp-signing` environment, which admits only `v*` tags and `main`, as the others do. The password reaches only the step that signs in (`python -m castlabs_evs.account --no-ask reauth`), which installs nothing but the EVS client, from `apps/desktop/vmp/requirements.txt` with its hashes; the packaging uses the session that leaves in the runner's home, which a build dependency can read and use until the job ends. An EVS account signs VMP and nothing else: a stolen session could sign another ECS app as J3 Bots' account, not change what J3 Bots ships. The Linux job reads nothing from it.

**Separate jobs protect the keys, not what they sign.** The sign jobs sign whatever the build made: a compromised build dependency in a real release still gets its APK signed with the release key and its files listed in a signed `SHA256SUMS`, and the signed files can be downloaded as the run's artifacts before the draft is published. So the gate for every file of a stable release is the maintainer's review of the draft before publishing it; an approval on a sign job would check nothing that review does not. A nightly has no such review: it is published as soon as it is built, so a change merged to `main` reaches every server and app on the nightly channel the next day.

No step prints a secret: the sign jobs print only the certificate's DN and SHA-256 and which public key verified the signature, all public. The actions are pinned by commit, as in every workflow.

The Android jobs keep no cache. GitHub lets a run read only the caches of its own ref and of the default branch, and this workflow runs only on tags, so a cache a release saved would be read by nothing but a retry of that same tag.

## Electron

The desktop app runs on castlabs' Electron for Content Security (ECS), Electron with Widevine, for protected video ([decision 0177](../decisions/0177-the-desktops-browser-plays-protected-video-on-castlabs-electron.md)). castlabs builds each Electron release as a `+wvcus` tag of [castlabs/electron-releases](https://github.com/castlabs/electron-releases/releases), usually a little after Electron's own.

- **The pin.** `apps/desktop/package.json` names one tag, `github:castlabs/electron-releases#v<version>+wvcus`, and `pnpm-lock.yaml` pins it to that tag's commit. electron-builder downloads each platform's archive of the same version from castlabs' releases (`electronDownload` in `apps/desktop/electron-builder.yml`). Nothing else names the version.
- **Moving it.** Change the tag in `apps/desktop/package.json` to castlabs' `v<version>+wvcus`, run `pnpm install`, and commit both files. A tag castlabs has not built yet does not install. CI builds and checks every platform's package with it, the relay of J3 Link included; with an EVS account, the release then signs it for [VMP](#vmp), which EVS does only for an official ECS release.
- **Before each release, and when Electron announces a security fix**, compare the pin with Electron's newest release of the same major ([electron/electron releases](https://github.com/electron/electron/releases), and its [security advisories](https://github.com/electron/electron/security/advisories)). When Electron has a newer patch, move to castlabs' `+wvcus` of it; when castlabs has not built it yet, say so under "Limits of this version" in the release's notes if the fix matters to the app's browser, and move as soon as it is out. A new major is a change of its own, with the app's checks run on it, not part of a release.

## Signing

The desktop builds are not code-signed; the macOS and Windows ones carry a [VMP](#vmp) signature, the development one until the project has an EVS account. The Android APK is signed with its own key, and `SHA256SUMS`, which lists every file, with the [release key](#the-signing-key).

- **macOS** needs an Apple Developer ID certificate and notarization. Without them, Gatekeeper blocks the first open (right-click → Open, or System Settings → Privacy & Security, lets the operator through), and Squirrel.Mac, which installs updates on macOS, needs a signed app (**Assumed**, from Electron's documentation), so the app does not install updates there: it says when one is out. The build is signed ad hoc only (`identity: "-"`), which Apple Silicon needs to run it at all (**Assumed**: not yet tried on a Mac).
- **Windows** needs a code signing certificate (an OV certificate, or Azure Trusted Signing, which T3 Code uses). Without one, SmartScreen warns before the first install, and electron-updater cannot check that an update comes from the same publisher (see [Security: desktop updates](../architecture/security.md#desktop-updates)).
- **Linux** packages are not signed by convention; the feed's checksums are what electron-updater checks.

Adding code signing means secrets in the release workflow, read only by a job that signs and runs no code from the repository or the build, as [Android signing](#android-signing) does, and `publisherName` in the Windows build so that electron-updater verifies an update's signature before installing it. On macOS VMP must still come before the code signature, on Windows after it ([VMP](#vmp)).

### VMP

Widevine's Verified Media Path: on Windows and macOS, a streaming service's license server gives keys for production content only to a browser whose binaries carry a VMP signature chained to a certificate Google issued, and most services refuse protected video without one ([decision 0177](../decisions/0177-the-desktops-browser-plays-protected-video-on-castlabs-electron.md)). Linux has no VMP.

| Platform | Without an EVS account (now) | With one |
| --- | --- | --- |
| Linux | Widevine works; nothing is signed. | The same. |
| Windows, macOS | Development signature: Widevine loads and pages get it, but services that require VMP, such as Netflix, refuse their licenses, and the browser offers to open the page in Chrome. Services that accept development clients play. | Production signature: those services play. |

- **Development signature.** Every ECS release comes signed for development, which only license servers that accept development clients take. Every build keeps it but a release run whose `vmp-signing` environment holds the EVS account: a pull request's, CI's, one built locally, and every release and nightly until the account is set up.
- **Which one a release gets** is decided once per run by the `vmp` job, from whether `CASTLABS_EVS_ACCOUNT` and `CASTLABS_EVS_PASSWORD` are set in the `vmp-signing` environment, never by trying and failing. Neither: the macOS and Windows jobs keep the development signature, the run shows a notice "Production VMP signing skipped", and the draft's notes say those builds are not signed for VMP. Both: production signing, below. One alone: the run stops.
- **Production signature.** castlabs' EVS, a free service, signs a package derived from an official ECS release. The release's macOS and Windows jobs sign in to the EVS account in the `vmp-signing` environment, and electron-builder's hooks (`apps/desktop/scripts/vmp.ts`, run from `afterPack.ts` on macOS and `afterSign.ts` on Windows) sign the app for streaming (`python -m castlabs_evs.vmp sign-pkg --streaming`), then verify it (`verify-pkg`). Any failure fails the job; a release with the account set up never ships with the development signature or half-signed. The hooks sign only with `J3_VMP_SIGNING=production`, which only that workflow step sets, and otherwise print `VMP development signature`.
- **The client** is `castlabs-evs`, pinned with its dependencies and their hashes in `apps/desktop/vmp/requirements.txt`, generated from `requirements.in` with `uv pip compile` (the command is in the file). To move it, change the pin in `requirements.in` and generate the lock again.
- **Session.** EVS's authorization lasts about a month (castlabs' wiki, EVS); the workflow signs in anew each run, so no session is kept between runs.

**Turning production signing on**, once, by the repository's owner:

1. Read castlabs' rules for EVS, the "Rules of Conduct" of [the EVS page of castlabs' wiki](https://github.com/castlabs/electron-releases/wiki/EVS): one account (a lost password is reset, never replaced by a new account), no forced signature when the existing one is valid, and `streaming` signatures, which the workflow uses. Using EVS is agreeing to them, and castlabs may change them, as Widevine asked it to once.
2. On any computer with Python 3, install the client and sign up:

   ```sh
   python3 -m pip install castlabs-evs
   python3 -m castlabs_evs.account signup
   ```

   It asks for an e-mail address, which receives a confirmation code, a first name, a last name, an organization, an account name and a password of at least 8 characters, twice, then the code from the e-mail. The account name and the password are what the workflow signs in with.
3. In the repository's Settings → Environments, open `vmp-signing`, or create it: GitHub makes it, empty and with no rules, the first time the release runs. Under its deployment branches and tags, allow only the tag pattern `v*` and the branch `main`, as `android-signing` and `release-signing` do. Add two environment secrets: `CASTLABS_EVS_ACCOUNT`, the account name, and `CASTLABS_EVS_PASSWORD`, its password. Never put them anywhere else.
4. Run the nightly by hand, or push a tag, and check that the `vmp` job says "Production VMP signing", that the macOS and Windows desktop jobs pass "Sign in to castlabs EVS", and that their "Package" step prints `VMP production signature` for each package, not `VMP development signature`.
5. Rewrite what says the macOS and Windows builds lack it: the table above, [decision 0177](../decisions/0177-the-desktops-browser-plays-protected-video-on-castlabs-electron.md), [Architecture: protected video](../architecture/browser.md#protected-video) and the README.

To turn it off again, remove both secrets.

### Android signing

Android installs an update only when it is signed with the same key as the installed app. The release workflow signs with one key, held in four secrets of the repository's `android-signing` environment, which only the sign job reads:

| Secret | What it holds |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | The keystore file, in base64 |
| `ANDROID_KEYSTORE_PASSWORD` | The keystore's password |
| `ANDROID_KEY_ALIAS` | The key's alias in the keystore |
| `ANDROID_KEY_PASSWORD` | The key's password. A PKCS12 keystore, which `keytool` makes by default, has one password for both, so this is the keystore's password again |

Beside them, the repository variable `ANDROID_CERT_SHA256` holds the release certificate's SHA-256, in lowercase hex without colons, as `apksigner verify --print-certs` prints it: `bfd3b598e6bd1c1ccdc969076a4254fd5a3696bddd5092df44b2bb51581431ff`. It is public. The sign job refuses an APK with a signature made with any other certificate, and anyone can compare a downloaded APK with it ([Clients: installing the Android app](../architecture/clients.md#installing-the-android-app)).

The generated project would sign a release build with the debug key; `plugins/unsignedRelease.js` takes that signing config away, so Gradle writes `app-release-unsigned.apk`, and the repository holds no signing config and no key.

A maintainer creates the key once, on their own machine, outside any checkout:

```sh
keytool -genkeypair -v -storetype PKCS12 -keystore j3-bots-release.jks \
  -alias j3-bots -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=J3 Bots"
base64 -w 0 j3-bots-release.jks > j3-bots-release.jks.base64   # macOS: base64 -i j3-bots-release.jks -o j3-bots-release.jks.base64
```

`keytool` asks for the password. The key is valid for 100 years, so it never expires under the app.

Then, in the repository's settings, create the environment (Environments → New environment): name it `android-signing`, and under Deployment branches and tags allow only tags matching `v*`. Since that lets anyone who may push a `v*` tag use the key, add a tag ruleset too (Rules → Rulesets → New tag ruleset): name it "release tags", target tags matching `v*`, restrict creations, updates and deletions, and let only the Repository admin role bypass it. Give no app a bypass, GitHub Actions least of all: a workflow pushed on any branch could then create a `v*` tag, dispatch a workflow on it and read the environment's secrets. Set the four secrets in the environment, then the variable, with `gh`, which reads a secret from its input without echoing it:

```sh
gh secret set ANDROID_KEYSTORE_BASE64 --env android-signing < j3-bots-release.jks.base64
gh secret set ANDROID_KEYSTORE_PASSWORD --env android-signing   # asks for the value
gh secret set ANDROID_KEY_ALIAS --env android-signing --body j3-bots
gh secret set ANDROID_KEY_PASSWORD --env android-signing        # the keystore's password again
gh variable set ANDROID_CERT_SHA256 --body "$(keytool -exportcert -keystore j3-bots-release.jks -alias j3-bots | sha256sum | cut -d' ' -f1)"
rm j3-bots-release.jks.base64
```

`keytool -exportcert` writes the certificate in DER, whose SHA-256 is the digest `apksigner` prints (**Verified**: they matched for a test key). The secrets belong in the environment only: a repository secret of the same name would be readable by any job of any workflow.

**Keep the keystore and its password backed up outside the repository**, in a password manager or an encrypted backup. A leaked key lets anyone sign an APK a phone takes as an update. `.gitignore` keeps `*.jks` and `*.keystore` files out of commits.

**A key can be replaced, but only by its holder.** APK Signature Scheme v3 lets a new key take over on Android 9 and later: `apksigner rotate` writes a lineage, signed with the old key, that vouches for the new one, and releases from then on are signed with the new key and that lineage. Phones on Android 7 and 8, which the app still supports (`minSdk` 24), check only the original key, so it keeps signing for them, and `apksigner` by default applies the new key only from Android 13, through scheme v3.1 (**Read** in Android's documentation of `apksigner` and of the APK signature schemes). Every step of a rotation needs the old key. **Losing it cannot be undone**: no release can then be installed over an installed app, and every phone has to uninstall the app, which deletes its pairing, drafts and unsent messages, before it installs the next one.

### The signing key

One Ed25519 key signs every release's `SHA256SUMS` ([decision 0031](../decisions/0031-a-release-is-signed-and-a-nightly-is-a-pre-release-of-the-next-patch.md)). Its private half is the secret `RELEASE_SIGNING_KEY`, in PEM (PKCS #8, `-----BEGIN PRIVATE KEY-----`), in the repository's `release-signing` environment. Only the `sign` job reads it, and the owner keeps an offline backup. Its public half is `release-keys/j3-bots-1.pem`.

`sign` downloads `SHA256SUMS`, writes the key to the runner's temporary folder, readable by its user only, signs with `openssl pkeyutl -sign -rawin`, and deletes the key in the next step, which runs even when signing failed. It checks out only `release-keys/`, which is data, and runs nothing else from the repository or the build. It then verifies its signature with each key in `release-keys/`, then each in `release-keys/retiring/`, and fails unless one does. A wrong secret therefore stops the release before anything is uploaded. The check trusts the keys of the commit being built, so a commit that adds a key passes it: what keeps a key out of `release-keys/` is the review of changes to `main` and an admin's tag, not this check.

A maintainer makes a key once, on their own machine, outside any checkout:

```sh
openssl genpkey -algorithm ed25519 -out j3-bots-release-signing.pem
openssl pkey -in j3-bots-release-signing.pem -pubout -out release-keys/j3-bots-<n>.pem
gh secret set RELEASE_SIGNING_KEY --env release-signing < j3-bots-release-signing.pem
```

The environment is made as `android-signing` is ([Android signing](#android-signing)): Environments → New environment, named `release-signing`. Its deployment branches and tags are tags matching `v*` and the branch `main`, the refs the release runs on. The secret belongs in the environment only. The key file is backed up offline, like the keystore, and deleted from the machine.

#### Adding or rotating a key

Every copy of J3 Bots checks against the keys it carries, so a key is added one release before it's used:

1. Add the new public key as a new file in `release-keys/`, and add the same PEM block to `release_keys` in `scripts/install.sh` and to every other copy `scripts/release-keys.test.ts` lists. Release that, still signed with the old key.
2. Once servers and apps run it, set `RELEASE_SIGNING_KEY` to the new key. The next release is signed with it, and `sign` checks it against the folder, which holds both keys.
3. A release after that removes the old key from `release-keys/` and every copy.

#### If the key leaks

Whoever holds a leaked key can sign a `SHA256SUMS` that every installed copy accepts, though they still need to publish the files where those copies look. Installed copies trust only the keys they carry, so the only way to move them to a new key is a release signed with the leaked one that carries only the new one. `sign` normally accepts only the keys a build carries; for this one release, the leaked key is moved to `release-keys/retiring/`, which `sign` also accepts and nothing carries:

1. Disable the Nightly workflow (Actions → Nightly → Disable workflow), so that no other build is signed with the leaked key while this runs.
2. Make a new key as above, but don't set it as `RELEASE_SIGNING_KEY` yet. Add its public half as a new file in `release-keys/`, and its PEM block to every copy `scripts/release-keys.test.ts` lists. Move the leaked key's file from `release-keys/` to `release-keys/retiring/`, and delete its PEM block from every copy.
3. Merge that and tag the recovery release. `RELEASE_SIGNING_KEY` still holds the leaked key: `sign` signs with it, accepts it because it is in `release-keys/retiring/`, and says so in a warning. Copies that carry only the leaked key accept the release. Once they run it, they carry only the new key. Say in its notes why.
4. Set `RELEASE_SIGNING_KEY` to the new key, delete `release-keys/retiring/` in the next change to `main`, and enable the nightly again. From then on, `sign` refuses the leaked key, and every copy that took the recovery release refuses a release signed with it.

This is a race the project can't win outright. Whoever holds the leaked key can publish the same kind of release, carrying a key of their own, and a copy that takes theirs first trusts only them from then on. They still need write access to the releases or a mirror an operator named, so check who has access to the repository before step 3, and tell operators to reinstall from the release page if a release they didn't expect appeared.

#### If the key is lost

No installed copy can be updated by a signed release any more. Each server is updated by hand to a release that carries a new key: its `install.sh` with `--version`, after `j3-bots uninstall`, which keeps the data. Each app is updated from the release page. That's why the backup matters.

## Nightlies

`.github/workflows/nightly.yml` builds `main` once a day, at 04:41 UTC, and whenever it's run by hand (Actions → Nightly → Run workflow, on `main`). It has three jobs:

1. **`plan`** finds the newest published nightly. When `main` is at the commit that nightly was built from, it stops there: `main` didn't change, so there's no nightly that day. It stops too when that nightly is of the same day, in UTC: a nightly's Android version code comes from its patch and its day, not its run, so a second nightly that day, from a run by hand after the scheduled one, would share the first one's code, and it waits for the next day. It also stops, with a warning, unless the CI run for that commit on `main` passed: a nightly has no review, so it's never built from a commit whose checks failed, were cancelled or are still running. Otherwise it names the version with `scripts/nightly-version.sh`: the patch after the newest published release or release candidate, then `-nightly.`, the day in UTC and the workflow's run number. With `0.3.0` as the newest release, run 57 on 24 November 2026 builds `0.3.1-nightly.20261124.57`. Semver puts it after `0.3.0` and before `0.3.1-rc.1` and `0.3.1`, and orders nightlies by day, then run. Once `0.3.1-rc.1` is published, the next nightly is `0.3.2-nightly.*`, so a nightly always sorts above the newest candidate. A run on a branch other than `main` fails here.
2. **`release`** calls `release.yml` with that version and passes its secrets on (`secrets: inherit`), so a nightly is built, checked and signed by the same jobs as a release, with the same files and the same signed `SHA256SUMS`. A called workflow's jobs get the secrets of the environment they name only when the caller passes its secrets on: without it, `android-sign` found the four signing secrets empty on every nightly (**Verified** on the nightlies of 2026-11-26 and 2026-11-27), while the same job signed every tag's release. Only `android-sign` and `sign` read a secret, as on a tag. Its desktop feed files are `latest-linux.yml`, `latest-mac.yml` and `latest.yml`, as a release's: electron-builder names the feed after the version's first pre-release identifier only for a generic server, never for GitHub (**Read** in app-builder-lib 26.16.1, `out/publish/PublishManager.js:413-436`, `out/publish/updateInfoBuilder.js:36-41`), and the app reads `latest*.yml` from whichever release it chose ([Clients: desktop](../architecture/clients.md#desktop)). The draft is made on the commit the run builds, with no tag. Once every file is up, and the draft holds nothing else, `publish` publishes it as a pre-release, never as the latest, which makes its tag on that commit. A nightly's tag is its version with no `v`, such as `0.3.1-nightly.20261124.57`, so it is outside the `v*` tags the signing environments admit. electron-updater reads it as it reads a `v` tag (**Read** in electron-updater 6.8.9, `out/providers/GitHubProvider.js`: it takes a tag matching `/\/tag\/(v?[^/]+)$/` that semver parses, and the channel from its first pre-release identifier). A tag with a `/`, such as `nightly/0.3.1-…`, would not match, and the app would never see the nightly.
3. **`prune`** keeps the seven newest published nightlies. It deletes older ones with their tags, and the drafts that failed runs left. It runs only `gh` on the release list, and only after a nightly is built: a draft a failed run left stays until the next run that succeeds. Delete one by hand to clear it sooner.

A nightly that failed was never published, so the next run builds that commit again. Stable releases never see nightlies: `install.sh` and `j3-bots update` read the latest release, which is never a pre-release, and an app on a stable version doesn't take pre-releases. A server takes nightlies only when its channel setting says so, and a desktop app or phone only when its server's does, or, before it reaches one, the channel it followed last.

The nightly needs these repository settings beyond what a tag release needs. A maintainer makes them before the first scheduled run:

| Setting | What it needs |
| --- | --- |
| Environment `release-signing` → Deployment branches and tags | Tags `v*` **and** the branch `main` (a branch rule, not a tag rule) |
| Environment `android-signing` → Deployment branches and tags | Tags `v*` **and** the branch `main` (a branch rule, not a tag rule) |
| Ruleset "release tags" (`v*`) | Unchanged: only the Repository admin role may bypass it. **No bypass for GitHub Actions.** |
| Branch `main` | Protected as it is: a pull request and its checks before anything merges. A change on `main` reaches both keys, as a `v*` tag does. |

**Nightly tags are unprotected.** No ruleset covers them: GitHub refuses the GitHub Actions app as a ruleset's bypass actor on a repository a user owns, as this one is (**Verified** when the ruleset was tried), so a ruleset on them would stop the nightly itself. The nightly's `GITHUB_TOKEN` creates a nightly's tag when it publishes and deletes one when it prunes, and so can any workflow on any branch, or anyone with write access. That reaches no key: a nightly's tag matches neither environment's `v*` tag rule nor its `main` branch rule, and a tag `v…-nightly.*` is under "release tags". A nightly's integrity rests on its signature alone. A tag or release someone fakes is refused by every copy that verifies, since only a run on `main` or on an admin's `v*` tag can sign. The worst such a write can do is delete nightlies or make the plan skip a day.

A tag the nightly makes doesn't start the release workflow, since GitHub starts no workflow for a push made with a run's `GITHUB_TOKEN`, and the release workflow starts only for `v*` tags anyway. A `v*-nightly.*` tag pushed by an admin does start it, and the first job refuses that version: only the nightly names one.

## Trying an install locally

`J3_RELEASE_BASE_URL` points `install.sh` at a mirror of the release page that serves `latest` and `download/<tag>/<file>`, where a release's tag is `v<version>` and a nightly's its version alone. Its `SHA256SUMS` must carry a good signature too. A mirror of a published release serves the release's own `SHA256SUMS` and `SHA256SUMS.sig`, which verify with the keys `install.sh` carries. A mirror of a release you built yourself signs it with a key of your own, and names that key's public half in `J3_RELEASE_PUBLIC_KEY`, in PEM, which `install.sh` and the server then accept as well as the release keys. They take that variable only together with `J3_RELEASE_BASE_URL`, so the release page is always checked against the release keys alone.

```sh
pnpm release
version=0.0.0   # what the archive's name says
mkdir -p mirror/download/v$version
cp dist/release/j3-bots-$version-linux-*.tar.gz scripts/install.sh mirror/download/v$version/
(cd mirror/download/v$version && sha256sum -- *.tar.gz install.sh | LC_ALL=C sort -k2 > SHA256SUMS)
openssl genpkey -algorithm ed25519 -out mirror-key.pem   # outside mirror/: never served
openssl pkeyutl -sign -inkey mirror-key.pem -rawin -in mirror/download/v$version/SHA256SUMS |
  openssl base64 -A > mirror/download/v$version/SHA256SUMS.sig
echo >> mirror/download/v$version/SHA256SUMS.sig
printf '{"tag_name":"v%s"}' "$version" > mirror/latest
```

Serve `mirror/` from a port with any static HTTP server, then, as the user to install for:

```sh
curl -fsSL http://127.0.0.1:<port>/download/v$version/install.sh |
  J3_RELEASE_BASE_URL=http://127.0.0.1:<port> J3_RELEASE_PUBLIC_KEY="$(openssl pkey -in mirror-key.pem -pubout)" sh
```

`j3-bots uninstall --delete-data` removes it again, data included. CI does the same without the service, in the server's release smoke (`apps/server/smoke/install.test.ts`), whose mirror signs with a key made for the run. `scripts/install.test.ts` checks the refusals with a stand-in archive: a signature by another key, a `SHA256SUMS` changed after it was signed, a missing or malformed signature, an archive that doesn't match its digest, and OpenSSL older than 3, LibreSSL or none.

## The upgrade check

`apps/server/upgrade-check` moves one install between two release archives, A and B, through the service, as an operator would, and checks that nothing the operator sees is lost on the way:

1. It installs A with `install.sh` from a local mirror, with the service, for a scratch `HOME`. That `HOME` is the installer's and the `j3-bots` command's, so the install, the command and the data directory are in it. The unit names the data directory (`J3_HOME`) but not `HOME`, so the service runs with the user manager's `HOME`: the engine's `--base-dir` and the harnesses' homes are under the data directory, so nothing the service writes leaves it. Before the first start it writes a `config.json` with free ports and `scriptedAgent` set, so the service's bots run their turns on the scripted agent, with no model. The unit goes where this user's systemd manager reads units; the check refuses to run where a `j3-bots` unit exists already.
2. A device pairs through the admin socket and `/api/pair`. It creates two bots, a room and a webhook routine, and runs a reply, an approval (allowed once), a question (answered), a reply in the room and one run of the routine.
3. It runs `j3-bots update` to B, `j3-bots update --rollback` to A and `j3-bots update` to B again. After each it compares what the device reads (the roster, every entry of both conversations and of the room, the routine and its runs) with what that release should show: after the rollback, A's view from before the first update; after each update, the view of the release it left. It checks the snapshot the update took, which names both releases and their engines, and the migration the engine reports its database holds: the rollback puts A's back, and the second update the same as the first. It checks what the update or the rollback promises once it has finished: `versions/` holds A and B and nothing else, `backups/` at most two snapshots and the lock, and the engine's runtime folder the engines both releases pin, read from disk since a failure to prune only warns; no snapshot is marked as a rollback not finished, `backups/update.lock` is free, the command and the unit run the same release, and `j3-bots doctor` reports Configuration, Snapshot, Server, Engine, Service, Command and Pairing and passes every check of the install but the scripted agent's, which warns. Its checks of the machine itself, its user and the harnesses it has, are left out. The second update must take a snapshot of its own. Then the bot takes one more turn, which must run in the main session it had, in the same engine thread, with no rotation and no session lost; the other bot, which takes no turn, keeps its main session as it was.
4. `j3-bots uninstall --delete-data` removes it all, and the check sees no unit left.

To run it, build two archives that differ in version. A and B may come from different commits, as long as both have `scriptedAgent` (a release refuses a `config.json` key it does not know, so A must include the commit that added it, `d290b1c`) and both speak this checkout's client protocol: the check talks to both with this checkout's contracts and its scripted agent. To move the engine too, build A with an earlier commit's `engine.json`, which names the engine a release pins and its digests:

```sh
git show <earlier commit>:engine.json > engine.json   # leave it out to keep this commit's pin
(cd apps/server && npm pkg set version=0.0.1)
pnpm exec node scripts/build-release.ts --out /tmp/releases
git checkout engine.json
(cd apps/server && npm pkg set version=0.0.2)
pnpm exec node scripts/build-release.ts --out /tmp/releases
git checkout apps/server/package.json
J3_UPGRADE_FROM=/tmp/releases/j3-bots-0.0.1-linux-x64.tar.gz \
J3_UPGRADE_TO=/tmp/releases/j3-bots-0.0.2-linux-x64.tar.gz \
  pnpm --filter @j3-bots/server upgrade-check
```

It needs a systemd user manager and the network, to download the engine. It installs a real service under the user who runs it, so run it on a machine kept for tests.

The **Upgrade check** workflow (`.github/workflows/upgrade-check.yml`) runs it on demand on x64 and arm64 runners, with both archives built from the commit it runs on, and A pinned to the engine of the commit its `from-engine` input names, if it names one. It lets the runner's user linger to get a systemd user manager. It reads the repository and uses no secret.

## Building packages locally

```sh
pnpm --filter @j3-bots/desktop package
```

builds the web client, J3 Link for Chrome (`apps/chrome-link`, which the app carries), the app, the extensions that come with its browser (`apps/desktop/scripts/bundleExtensions.ts`: each downloaded at its pinned version, checked against its pinned SHA-256 and readied in `apps/desktop/bundled-extensions/`; the workflows keep the downloaded archives between runs in a cache keyed by the pins, which the script checks again before it uses one, [decision 0129](../decisions/0129-j3s-browsers-run-extensions-and-ublock-origin-lite-comes-with-them.md)) and the server runtime for the platform it runs on (`pnpm release --server-runtime`), then the packages for that platform, into `apps/desktop/release/`, without publishing anything. `afterPack.ts` fails a package that lacks those extensions, at their pinned versions, or their `NOTICE`. It runs on Linux x64, Windows x64 and Apple Silicon, the platforms a runtime is built for; on an Intel Mac, `node scripts/bundleExtensions.ts` and then `electron-builder --publish never` build the x64 packages, which carry no runtime. A Linux AppImage needs no FUSE 2: the build uses the static AppImage runtime, as T3 Code does. [What a release contains](#what-a-release-contains) gives each package's size.

A package built locally keeps ECS's development VMP signature, as CI's do: the hooks sign for production only in the release workflow ([VMP](#vmp)). To try a production signature by hand, sign in to EVS on that machine and set `J3_VMP_SIGNING=production` and `J3_EVS_PYTHON`, the Python the EVS client is installed in, before packaging on macOS or Windows.

CI builds the same packages on Linux, macOS and Windows for every pull request, readies the bundled extensions as the release does, sets the server's version to `0.0.0-ci.<run>` as the release sets the tag's, checks each packaged runtime where it was packaged as the release does, starts each package as J3 Link's relay through its launcher (`apps/desktop/test/chromeLinkRelay.test.ts`), and writes each package's size to the job's summary (`.github/workflows/ci.yml`, `packages`).

To try an update without publishing, build two versions against a feed on loopback. Copy `apps/desktop/electron-builder.yml`, change its `publish` to `{ provider: generic, url: http://127.0.0.1:<port>/ }`, and build with `--config <that copy> -c.extraMetadata.version=<version>`. Serve the newer build's `.AppImage` and `.yml` from that port with any static HTTP server, and start the older AppImage. A version with a suffix reads a feed named after it: `0.0.2-test` writes `test-linux.yml`.

## Building the APK locally

The same two steps as the release jobs, with a key of your own (any keystore will do for a phone that has no release installed) and the ABI of the device: `arm64-v8a` for a phone, `x86_64` for an emulator. `apksigner` and `zipalign` are in the Android SDK's `build-tools/<version>/`.

```sh
cd apps/mobile
APP_VARIANT=production pnpm exec expo prebuild --platform android --clean --no-install
cd android
APP_VARIANT=production ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
KS_PASS=<password> apksigner sign --ks <keystore> --ks-key-alias <alias> \
  --ks-pass env:KS_PASS --key-pass env:KS_PASS \
  --out j3-bots.apk app/build/outputs/apk/release/app-release-unsigned.apk
```

`APP_VARIANT` is needed for the Gradle build too: it bundles the app's config with the JavaScript. Run `pnpm android` afterwards to go back to the development variant, whose prebuild replaces the native project.

CI compiles the app as the release builds it, up to its Kotlin and Java, for every pull request and push to `main` that changes what the APK is made of: the app, the workspace packages it depends on, the dependencies and their patches, or the job itself (`.github/workflows/ci.yml`, `android`). It generates the native project and resolves the Gradle plugins with the release job's own steps, in `.github/actions/android-native`, then runs `./gradlew :app:compileReleaseSources`, which bundles the JavaScript too, since the build's resources take the bundle's images. It packages and signs nothing and reads no secret. A change that touches none of those skips every step, and the job passes. CI keeps Gradle's downloads in the Actions cache, keyed by the lockfile; the release build does not, so it takes nothing from an earlier run.
