# Releasing J3 Bots

A release is a version tag: one version for the server, the web client it serves, the desktop app
and the Android app, with the one T3 Code version they were tested with. Pushing the tag builds a
draft GitHub release ([release.yml](../../.github/workflows/release.yml)). A maintainer reads the
draft and publishes it, and only then does an installed app or `install.sh` find it.
[Nightlies](#nightlies) are built by the same jobs and published with no review.

Why releases and updates work as they do is in [Updates](../internals/13_updates.md).

## Cutting a release

1. **Pick the version**: `1.4.0`, or `1.4.0-rc.1` for a release candidate. Nothing else is taken, and
   the numbers have limits, because Android's version code is made from them.
   [androidVersionCode.ts](../../apps/mobile/src/androidVersionCode.ts) and the workflow's `draft` job
   each hold the rule, since that job may write and so runs no code from the repository. Change both
   together.
2. **Check Electron.** Compare the pin with Electron's newest patch of the same major, and with its
   [security advisories](https://github.com/electron/electron/security/advisories)
   ([Electron](#electron)).
3. **Merge [the release's notes](#the-releases-notes) to `main`**, with their pictures and clips. A
   patch release needs notes too. A candidate uses the notes of the version it leads to.
4. **Tag a commit of `main` whose CI passed**, and push the tag:

   ```sh
   git tag -a v1.4.0 -m "J3 Bots 1.4.0"
   git push origin v1.4.0
   ```

5. **Watch the Release workflow.** It takes about 20 minutes.
6. **Read the draft.** It must hold every file [below](#what-a-release-contains), and open with the
   notes. Do not correct the text there: the apps show the notes file, not the draft. Do not add a
   file: it would be published with no signature.
7. **Publish it**, and leave a candidate marked as a pre-release. The mark is all that keeps
   it from everyone on stable.

Servers and the desktop app look every six hours, and the phone when it is opened.

### The release's notes

One typed file per release, `packages/i18n/src/releaseNotes/v<x.y.z>.ts`, listed in that folder's
`catalog.ts`, with its number in `index.ts`. The apps show it as "What's new", the workflow writes
the GitHub release from it, and the bots of that server know it.
[types.ts](../../packages/i18n/src/releaseNotes/types.ts) says what each part is, and the newest file
is the example. What the types cannot say:

- Write for someone who is not technical. No protocols, migrations or file names outside `updating`,
  and nothing about a fix unless people noticed the problem.
- `highlights` is what the update prompt shows before the update, the most important first. Each is a
  whole sentence that names its feature.
- `updating` says what a client or server that has not updated yet shows, what each part needs, and
  what this release's migrations change. Under "Rolling back" it says what going back puts back and
  what is lost.
- `limits` says honestly, under "Not tried for real yet", what only tests or fakes have checked, and
  under "Limits of this version", what does not work.
- Notes ship inside the apps, so those of a published release cannot be corrected without a new one.
- Its media goes in `docs/releases/media/v<x.y.z>/` ([Release media](release-media.md)). Installed
  apps load it from `main`, so a published file is never changed or removed. A correction gets
  another name.

## What a release contains

| Files                                                        | What they are                                                                             |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `j3-bots-<version>-linux-{x64,arm64}.tar.gz`, `install.sh`   | The server, with its web client and its own Node, and the installer                       |
| `J3-Bots-x86_64.AppImage`, `j3-bots_<version>_amd64.deb`     | The Linux app                                                                             |
| `J3-Bots-Setup-<version>-unsigned.exe`                       | The Windows app                                                                           |
| `J3-Bots-<version>-{x64,arm64}-unsigned.{dmg,zip}`           | The Mac app. The x64 one carries no server: it only connects to one                       |
| `latest.yml`, `latest-linux.yml`, `latest-mac.yml`, `*.blockmap` | What electron-updater reads. A pre-release has the same names                          |
| `j3-bots-<version>-android-arm64.apk`                        | The Android app                                                                           |
| `j3-bots-<version>-chrome-link.zip`                          | J3 Link for Chrome, which the desktop app also carries                                    |
| `j3-bots-<version>-symbols.tar.gz`                           | The source maps of every bundle ([below](#reading-a-stack-from-a-release))                |
| `SHA256SUMS`, `SHA256SUMS.sig`                               | The digest of every other file, and the release key's signature over that list             |

The AppImage's name carries no version on purpose: electron-updater then replaces it in place.

`releases/latest/download/install.sh` never answers with a pre-release. One is installed by name, from
its own address, and a nightly's tag has no `v`:

```sh
curl -fsSL https://github.com/JPSAUD501/j3-bots/releases/download/v1.4.0-rc.1/install.sh |
  sh -s -- --version 1.4.0-rc.1
```

### The licenses it carries

The server's archive, each desktop package, the APK and J3 Link's zip carry `LICENSE`,
`APP-STORE-PERMISSION` and `THIRD_PARTY_NOTICES`: at the top of the archive and the zip, beside
Electron's own license files in a desktop package, and among the APK's assets. `scripts/notices.ts`
makes the notices from what each bundle holds, and a package that declares no license and ships no
license file fails the build. So does an Android library that only names a license whose text must come
with it: put the text in `apps/mobile/notices/maven/`, in a file named for its Maven group.

What no bundler or package manager records is written by hand, so it goes stale without failing:

- **What electron-builder adds** to the AppImage and to the Windows installer, and two frameworks of
  Electron's in the Mac app: `apps/desktop/notices/`. Read them again when electron-builder, its
  AppImage toolset or Electron moves.
- **React Native's C++ libraries**: `apps/mobile/notices/react-native/`, from the versions in
  `gradle/libs.versions.toml` of its package. Read it again when React Native moves. What Hermes and the
  other compiled Android libraries hold inside them is not listed: neither their POMs nor their
  archives say.
- **What of Playwright's package a copy leaves out**: `PLAYWRIGHT` in `scripts/bundle-inputs.ts`. Its
  files hold packages of others, and the notices take the list Playwright keeps beside each. Two parts
  come with no list, so no copy carries them. When Playwright moves, look in its `lib/` for another.

### What verifies a release

`install.sh`, the server and the apps check the same two files in the same order: the signature over
`SHA256SUMS`, then that the list is that version's, then the file's digest. Any failure installs
nothing. The exact format is [verify.ts](../../packages/release/src/verify.ts)'s, and copies already
installed read it, so it cannot change.

A signature is good when any key in `release-keys/` made it. What cannot read that folder carries a
copy, and `scripts/release-keys.test.ts` fails when one differs.

### What electron-updater's install leaves

The app installs an update with electron-updater's own step, unmodified. These come with it (read in
electron-updater 6.8.9):

- **A renamed AppImage with a version in its name** is deleted, and the update goes beside it under
  the release's name, over any AppImage already there. Keep a second one in a folder of its own.
- **An AppImage update that fails after the old file is deleted**, as on a full disk, leaves nothing
  to start again. The person has to download the app.
- **A Windows installer that does not start** can still close the app. Opened again, it runs the old
  version and finds the update again.

### Reading a stack from a release

No package carries a source map, and no bundle names one. In a checkout with its dependencies
installed, give `symbolicate.ts` a log, or positions:

```sh
node scripts/symbolicate.ts j3-bots-1.4.0-symbols.tar.gz < server.log
node scripts/symbolicate.ts j3-bots-1.4.0-symbols.tar.gz server/bin.mjs:812:14 web/index-B1x2.js:9:2000
```

- **Use the symbols of the exact version.** `bin.mjs` and the desktop app's bundles have no hash in
  their names, so another version's symbols give a wrong line and no error.
- **An error of the Android app's Kotlin names only its classes.** R8 numbers the lines anew, even of
  classes it is told to keep (seen with R8 9.2.14), so the symbols do not hold them.

## If something goes wrong

- **A job failed.** For something that passes, re-run the failed jobs. Otherwise fix it on `main`,
  delete the draft and the tag (`git push --delete origin v1.4.0`, then `git tag -d v1.4.0`), and tag
  again. Never move the tag of a published release: someone may already run what it named.
- **A published release is broken.** Publish a newer one that fixes it. No app goes to an older
  version by itself, so withdrawing the release only spares those who have not downloaded it.
- **The draft holds a file nobody signed.** It was left by an earlier try, or added by hand. The lines
  marked `+` in the `publish` job name it. Delete it from the draft and re-run the failed jobs.
- **The draft's pre-release mark disagrees with the tag.** Set it back and re-run.
- **`sign` failed.** `RELEASE_SIGNING_KEY` is missing, or is not the private half of a key in
  `release-keys/`. Set the right one and re-run. Never commit a new public key to make a release
  pass: installed copies check with the keys they carry, not with a newer commit's.
- **`vmp` failed.** Only one of the two EVS secrets is set. Set both, or remove both to release with
  the development signature.
- **A macOS or Windows job failed at "Sign in to castlabs EVS" or at VMP.** The password is wrong, the
  account is locked, or EVS did not answer. When EVS is down, wait for it. To release without the
  production signature on purpose, remove both secrets, and the draft says so.
- **`symbols` warns that not every build made the same bundles.** Do not hold the release. Two jobs
  made different files of one name, so some positions have two meanings, and `symbolicate.ts` prints
  both. For the next release, compare the run's `symbols-*` artifacts. A difference that comes only
  from the system a job runs on is taken out in `scripts/symbols.ts`. Any other is a build that does
  not give the same result twice.
- **A job cannot find an artifact.** They are kept for 7 days. Use "Re-run all jobs".

## What guards the keys

A change to the workflows keeps these:

- **A job that reads a signing key runs nothing from the repository or the build.** `android-sign` and
  `sign` use only the runner's own tools. Gradle and `pnpm install` run dependencies' code, and a
  process one of them starts can outlive its step, so the key is never in a job that builds.
- **VMP is the exception.** Its signature goes between two of electron-builder's steps, so the macOS
  and Windows jobs hold an EVS session while they package. A stolen one can sign another app as our
  EVS account. It cannot change what we ship.
- **A job with `contents: write` checks out nothing.**
- **A job that hands over files** names its artifact `release-<something>` and is in the `needs` of
  both `checksums` and `publish`. Otherwise they start without it.
- **Separate jobs protect the keys, not what they sign.** A compromised dependency still gets its
  build signed. Reading the draft is the only gate of a release, and a nightly has none.

## One-time setup

### Who may use the keys

Two environments, `release-signing` and `android-signing`, hold the keys, and `vmp-signing` holds the
EVS account. Create each in Settings → Environments, and under "Deployment branches and tags" allow
the tag pattern `v*` **and** the branch `main`, which nightlies are built on. Put the secrets in the
environment only: any job of any workflow can read a repository secret of the same name.

Whoever may push a `v*` tag can then use the keys. So add a tag ruleset (Rules → Rulesets → New tag
ruleset) named "release tags", for tags matching `v*`, that restricts creations, updates and
deletions, with only the Repository admin role on its bypass list. **Give GitHub Actions no bypass:**
a workflow pushed on any branch could then make a `v*` tag, run on it and read the keys. A merge to
`main` reaches the keys too, so `main` keeps its required pull request and checks.

### The signing key

One Ed25519 key signs every release's `SHA256SUMS`. Its private half is the secret
`RELEASE_SIGNING_KEY` of the `release-signing` environment, in PEM. Its public half is a file in
`release-keys/`. A maintainer makes it on their own machine, outside any checkout:

```sh
openssl genpkey -algorithm ed25519 -out j3-bots-release-signing.pem
openssl pkey -in j3-bots-release-signing.pem -pubout -out <checkout>/release-keys/j3-bots-<n>.pem
gh secret set RELEASE_SIGNING_KEY --env release-signing < j3-bots-release-signing.pem
```

Back the private file up offline, then delete it from the machine.

#### Adding or rotating a key

Every installed copy checks with the keys it carries, so a key is carried one release before it is
used:

1. Add the public key as a new file in `release-keys/`, and the same PEM block to every copy
   `scripts/release-keys.test.ts` lists. Release that, signed with the old key.
2. Once servers and apps run it, set `RELEASE_SIGNING_KEY` to the new key.
3. In a later release, remove the old key from `release-keys/` and from every copy.

#### If the key leaks

Whoever holds the key can sign a list every installed copy accepts, though they still have to publish
it where those copies look. Installed copies trust only the keys they carry. So the way out is one
release signed with the leaked key that carries only a new one:

1. Check who has write access to the repository. Disable the Nightly workflow (Actions → Nightly →
   Disable workflow), so that nothing else is signed with the leaked key.
2. Make a new key as above, but **do not set it as the secret yet**. Add its public half to
   `release-keys/` and to every copy `scripts/release-keys.test.ts` lists. Move the leaked key's file
   to `release-keys/retiring/`, which `sign` accepts and nothing carries, and delete its PEM block
   from every copy.
3. Merge that and tag the recovery release. `sign` signs with the leaked key and says so in a warning.
   Say why in the notes. A copy that takes this release trusts only the new key.
4. Set `RELEASE_SIGNING_KEY` to the new key, delete `release-keys/retiring/` in the next change to
   `main`, and enable the nightly again. From then on `sign` refuses the leaked key.

The project cannot win this race for certain. Whoever holds the leaked key can publish the same kind
of release with a key of their own, and a copy that takes theirs first trusts only them. Tell people
to install again from the release page if a release nobody announced appeared.

#### If the key is lost

No signed release can update an installed copy any more. Each server is moved by hand to a release
that carries a new key: `j3-bots uninstall`, which keeps the data, then that release's `install.sh`.
Each app is installed again from the release page.

### Android signing

Android takes an update only when it is signed with the installed app's key. These are the secrets of
the `android-signing` environment:

| Secret                      | What it holds                                                                    |
| --------------------------- | -------------------------------------------------------------------------------- |
| `ANDROID_KEYSTORE_BASE64`   | The keystore file, in base64                                                     |
| `ANDROID_KEYSTORE_PASSWORD` | The keystore's password                                                          |
| `ANDROID_KEY_ALIAS`         | The key's alias in it                                                            |
| `ANDROID_KEY_PASSWORD`      | The key's password: the keystore's again, as a PKCS12 keystore has one for both  |

The repository variable `ANDROID_CERT_SHA256` holds the certificate's SHA-256, which is public:
`bfd3b598e6bd1c1ccdc969076a4254fd5a3696bddd5092df44b2bb51581431ff`. The job refuses an APK signed with
any other. It takes only lowercase hex without colons, which is not how `keytool -list` prints it.

A maintainer makes the key once, on their own machine, outside any checkout. It is valid for 100
years, so it never expires under the app:

```sh
keytool -genkeypair -v -storetype PKCS12 -keystore j3-bots-release.jks \
  -alias j3-bots -keyalg RSA -keysize 4096 -validity 36500 -dname "CN=J3 Bots"
base64 -w 0 j3-bots-release.jks > j3-bots-release.jks.base64   # macOS: base64 -i <in> -o <out>
gh secret set ANDROID_KEYSTORE_BASE64 --env android-signing < j3-bots-release.jks.base64
gh secret set ANDROID_KEYSTORE_PASSWORD --env android-signing   # asks for the value
gh secret set ANDROID_KEY_ALIAS --env android-signing --body j3-bots
gh secret set ANDROID_KEY_PASSWORD --env android-signing        # the keystore's password again
gh variable set ANDROID_CERT_SHA256 --body "$(keytool -exportcert -keystore j3-bots-release.jks -alias j3-bots | sha256sum | cut -d' ' -f1)"
rm j3-bots-release.jks.base64
```

**Back the keystore and its password up outside the repository.** Losing the key cannot be undone:
every phone would have to uninstall the app, with its pairing, drafts and unsent messages, to install
the next release. If it leaks, whoever has it can sign an APK that phones take as an update.

**Only its holder can replace it.** `apksigner rotate` writes a lineage, signed with the old key, that
vouches for the new one. Phones on Android 7 and 8, which the app supports, know only the original
key, so it keeps signing for them, and by default `apksigner` uses the new key only from Android 13
(read in Android's documentation of `apksigner`).

### VMP

On Windows and macOS, most streaming services give protected video only to a browser whose binaries
carry a production signature for Widevine's Verified Media Path. castlabs' EVS, a free service, makes
it for apps built on their Electron. Linux has no VMP.

The project has no EVS account yet, so the macOS and Windows apps keep castlabs' development
signature, which services such as Netflix refuse. The `vmp` job decides once per run, from whether
both secrets are set. With them, a build that cannot be signed fails: it never falls back.

The order matters. On macOS the signature goes after Electron's fuses are set and before the app is
code-signed. On Windows it goes after the executable is signed and before the installer is built. So
the fuses are set in `apps/desktop/scripts/afterPack.ts`, never by `electronFuses` in
`electron-builder.yml`, which writes them too late.

To turn production signing on, once, the repository's owner:

1. Reads castlabs' "Rules of Conduct" on [the EVS page of their wiki](https://github.com/castlabs/electron-releases/wiki/EVS).
   Using EVS is agreeing to them: one account, whose lost password is reset and never replaced by a
   new account; no forced signature while the existing one is valid; `streaming` signatures, which
   the workflow uses.
2. Signs up, on any computer with Python 3. It asks for an e-mail address, which receives a code, a
   name, an organization, an account name and a password:

   ```sh
   python3 -m pip install castlabs-evs
   python3 -m castlabs_evs.account signup
   ```

3. Gives the `vmp-signing` environment the [rules above](#who-may-use-the-keys), and the secrets
   `CASTLABS_EVS_ACCOUNT` and `CASTLABS_EVS_PASSWORD`. GitHub made that environment with no rules the
   first time the release ran.
4. Runs the nightly by hand, on a day that has none yet, and checks that `vmp` says "Production VMP
   signing" and that the "Package" step of macOS and Windows prints `VMP`, then `production signature`.
5. Corrects what says those apps lack it: this section and the README.

To turn it off, remove both secrets. To move the client, change `apps/desktop/vmp/requirements.in`
and generate the lock with the command written in it.

To sign a package you build on macOS or Windows, sign in with
`python3 -m castlabs_evs.account reauth`, then set `J3_VMP_SIGNING=production` and `J3_EVS_PYTHON` to
that Python's full path before you run `package`.

### Code signing

The macOS and Windows apps are not code-signed. macOS would need an Apple Developer ID certificate
and notarization, and only then could the Mac app update itself. Windows would need a certificate, and
`publisherName` in the build, so that electron-updater checks who signed an update. The secrets would
follow [what guards the keys](#what-guards-the-keys).

## Electron

The desktop app runs on castlabs' build of Electron, which has Widevine. It comes out a little after
Electron's own, as a `+wvcus` tag of
[castlabs/electron-releases](https://github.com/castlabs/electron-releases/releases).

To move it, change the tag in `apps/desktop/package.json`, run `pnpm install`, and commit both files.
When Electron has a security fix that castlabs has not built yet, say so under "Limits of this
version", and move as soon as it is out. A new major is a change of its own, not part of a release.

## Nightlies

[nightly.yml](../../.github/workflows/nightly.yml) builds `main` once a day, and when it is run by
hand on `main`. It names the version after the next patch, such as `0.3.1-nightly.20261124.57`, and
keeps the newest seven.

- **A day may have no nightly.** The run stops when `main` did not change, when that commit's CI did
  not pass, and when that day in UTC already has one, since Android's version code comes from the day.
- **A failed nightly needs nothing.** It was never published, and the next run builds that commit
  again. Its draft stays until a later nightly succeeds.
- **`secrets: inherit` must stay** on the call to `release.yml`. Without it, the jobs it calls find
  their own environments' secrets empty, and only on nightlies (seen on 2026-11-26 and 27).
- **A nightly's tag has no `v`**, which keeps it outside the protected `v*` tags, and no `/`, which
  electron-updater 6.8.9 would not read.
- **Nightly tags are unprotected.** GitHub refuses the GitHub Actions app on a ruleset's bypass list in
  a repository a user owns, so a ruleset would stop the nightly itself. Anyone with write access can
  delete a nightly or fake its tag, but not sign one, and every copy refuses what is not signed.

## Trying an install locally

`J3_RELEASE_BASE_URL` points `install.sh` and the server at a mirror of the release page. A mirror of
a published release verifies with the release's own signature. For one you built, sign it with a key
of your own and name its public half in `J3_RELEASE_PUBLIC_KEY`, which is taken only together with a
mirror.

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

Serve `mirror/` with any static HTTP server. Then install as a user kept for tests, never as one who
runs J3 Bots: the installer puts its files, its command and its service in that user's home.

```sh
curl -fsSL http://127.0.0.1:<port>/download/v$version/install.sh |
  J3_RELEASE_BASE_URL=http://127.0.0.1:<port> J3_RELEASE_PUBLIC_KEY="$(openssl pkey -in mirror-key.pem -pubout)" sh
```

`j3-bots uninstall --delete-data` removes it again, data included.

## The upgrade check

It installs one release as a real service, updates it to another, rolls it back and updates it again.
After each step it checks that what a person sees is what it should be, and that the bot goes on in
the same session ([upgrade.test.ts](../../apps/server/upgrade-check/upgrade.test.ts)). Run it when
the engine's pin moves, and when the update itself changes.

The simplest way is the **Upgrade check** workflow, run by hand on the branch. Its `from-engine` input
takes the full SHA of a commit whose engine the first release pins, so the update moves the engine
too.

By hand, it needs a systemd user manager with no J3 Bots service. It installs a real one, so **use a
machine kept for tests**:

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

Both archives must speak this checkout's client protocol: the check talks to both with this
checkout's code.
