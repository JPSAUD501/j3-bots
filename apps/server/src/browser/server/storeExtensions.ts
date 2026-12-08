// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  askedBeyond,
  askStore,
  BUNDLED_EXTENSIONS,
  cardOf,
  compareVersions,
  type ExtensionAccess,
  type ExtensionManifest,
  ExtensionManifestJson,
  installFromStore,
  narrowestSites,
  placeWithSites,
  type StoreAnswer,
} from "@j3-bots/browser/extensions";
import {
  type BrowserExtensionCard,
  type BrowserExtensionChanges,
  BrowserExtensionId,
  BrowserHeldExtension,
  BrowserStoreExtension,
  DeviceId,
  MAX_BROWSER_STORE_EXTENSIONS,
} from "@j3-bots/contracts";
import * as Base64 from "effect/encoding/Base64";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import type { Layout } from "../../Layout.ts";
import { CHROME_VERSION } from "./chrome.ts";

// The extensions the person added from the Chrome Web Store on their
// desktops, which the server's browser runs too, so a bot sees a page there
// as it would in the app (decision 0129). Each desktop tells the server
// which it runs (`extensions.store`), with what the person agreed each may
// use; the server keeps what each desktop last told, in
// `<home>/browser/extensions/followed.json`, so the browser runs them while
// no desktop is connected, and forgets a desktop's once it is revoked.
//
// Each extension any desktop runs is kept in
// `<home>/browser/extensions/store/<id>/`, and the browser runs it while it
// is within what the person agreed to on some desktop. As the browser
// starts, the store is asked about all of them in one question, as J3 Bots
// itself, by name, with the Chromium the browser is: at most once an hour,
// unless one is followed that it was not asked about. A newer version is
// downloaded, verified as the store's and kept in `.next/<id>/` if it asks
// for nothing beyond what the person agreed to; one that asks for more
// waits until a desktop runs it, which the person's yes there brings. It
// takes the place of the one installed as the browser next starts, never
// under a running browser. One Google withdrew is never downloaded, and one
// installed is removed and not run, even while no desktop is connected to
// hear of it; once Google lifts that, it is downloaded again. The browser
// waits for the store only so long as it starts, then runs what it has: the
// store's answer counts from its next start.
//
// What the person says yes to on a bot's card is for every desktop the
// server follows: each is told to add or remove the extension as it next
// connects, at once if it is connected (`changes` in `followed.json`, until
// it has done it). A removal counts here at once: the server's browser stops
// running the extension from its next start, though a desktop that is away
// still lists it, and a list a desktop tells before it has removed it does
// not bring it back.
//
// Each desktop tells too where the person lets each extension read and
// change sites there (decision 0180). The browser runs an extension on no
// site beyond what every desktop that runs it lets it: its sites narrowed
// to each one's, and every site any one blocks, in a copy of it in
// `<home>/browser/extensions/sites/<id>/` whose manifest says so, as the
// desktop loads one.

/** How long the browser, as it starts, waits for the store before it runs what it has. */
const READY_DEADLINE = Duration.seconds(10);
/** How often, at most, the store is asked about the same extensions, answering or not. */
const ASK_EVERY = Duration.hours(1);
/** In `store/`: the newer versions, verified, waiting for the browser's next start. */
const NEXT = ".next";
/** In `store/`: where each package is unpacked, one folder per attempt. */
const FETCHING = ".fetch";
/** In `store/`: an installed version moved aside while a newer one takes its place. */
const OLD = ".old";
/** Beside `store/`: the copies narrowed to the sites the desktops let each extension reach. */
const SITES = "sites";

/** Who asks the store: J3 Bots by name, for the Chromium its browser is. */
const ASKER = { userAgent: "j3-bots", chromiumVersion: CHROME_VERSION };

/**
 * The most changes that wait for one desktop, as many as one
 * `extensions.change` takes. A bot's ask is refused while the changes
 * waiting for a desktop and the asks still open could reach it, so the
 * person's yes always fits.
 */
export const MAX_WAITING_CHANGES = MAX_BROWSER_STORE_EXTENSIONS;
/** How long an add the store does not give is tried again, from the person's yes. */
const GIVE_UP_AFTER = Duration.days(7);
/** An add the person said yes to, waiting for a desktop, since `decidedAt` (epoch milliseconds). */
const WaitingAdd = Schema.Struct({ extension: BrowserStoreExtension, decidedAt: Schema.Int });
type WaitingAdd = typeof WaitingAdd.Type;
const Followed = Schema.Struct({
  devices: Schema.Array(
    Schema.Struct({
      device: DeviceId,
      extensions: Schema.Array(BrowserHeldExtension).check(
        Schema.isMaxLength(MAX_BROWSER_STORE_EXTENSIONS),
      ),
    }),
  ),
  /** What each desktop still has to do of what the person said yes to on bots' cards. */
  changes: Schema.Array(
    Schema.Struct({
      device: DeviceId,
      add: Schema.Array(WaitingAdd).check(Schema.isMaxLength(MAX_WAITING_CHANGES)),
      remove: Schema.Array(BrowserExtensionId).check(Schema.isMaxLength(MAX_WAITING_CHANGES)),
    }),
  ),
});
export type Followed = typeof Followed.Type;
const FollowedJson = Schema.fromJsonString(Followed);
const decodeFollowed = Schema.decodeUnknownEffect(FollowedJson);
const encodeFollowed = Schema.encodeEffect(FollowedJson);
const decodeManifest = Schema.decodeUnknownEffect(ExtensionManifestJson);
const isExtensionId = Schema.is(BrowserExtensionId);

/** The ones that come with J3 Bots, which are never the store's here. */
const BUNDLED = new Set<BrowserExtensionId>(BUNDLED_EXTENSIONS.map((extension) => extension.id));

/** The longest icon a card carries, as a data URL. */
const MOST_ICON = 200_000;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Why no card could be read for an extension from the store. */
export type CardFailure = "unknown" | "withdrawn" | "unreachable" | "package";

/** A change the person said yes to on a bot's card, for every desktop. */
export const ExtensionDecision = Schema.Union([
  Schema.TaggedStruct("add", { extension: BrowserStoreExtension }),
  Schema.TaggedStruct("remove", { id: BrowserExtensionId }),
]);
export type ExtensionDecision = typeof ExtensionDecision.Type;

/**
 * Why an add the person said yes to was dropped: a desktop found the
 * store's version asks for more than the card showed (`asks-more`), or
 * the store did not give it for `GIVE_UP_AFTER` (`unreachable`).
 */
type NotAddedReason = "asks-more" | "unreachable";
export interface NotAdded {
  readonly id: BrowserExtensionId;
  readonly reason: NotAddedReason;
}

interface Waiting {
  readonly add: ReadonlyArray<WaitingAdd>;
  readonly remove: ReadonlyArray<BrowserExtensionId>;
}
const NOTHING_WAITING: Waiting = { add: [], remove: [] };

const waitingIn = (followed: Followed, device: DeviceId): Waiting =>
  followed.changes.find((each) => each.device === device) ?? NOTHING_WAITING;

/** What `device` still has to do, in `followed`. */
export const changesIn = (followed: Followed, device: DeviceId): BrowserExtensionChanges => {
  const { add, remove } = waitingIn(followed, device);
  return { add: add.map((each) => each.extension), remove };
};

/** The most changes that wait for one desktop, in `followed`. */
export const mostWaitingIn = (followed: Followed): number =>
  Math.max(0, ...followed.changes.map(({ add, remove }) => add.length + remove.length));

/** `followed` with `device`'s changes made `update` of them, none kept once it has none. */
const withChanges = (
  followed: Followed,
  device: DeviceId,
  update: (waiting: Waiting) => Waiting,
): Followed => {
  const next = update(waitingIn(followed, device));
  return {
    ...followed,
    changes: [
      ...followed.changes.filter((each) => each.device !== device),
      ...(next.add.length === 0 && next.remove.length === 0 ? [] : [{ device, ...next }]),
    ],
  };
};

/** `followed` with the adds of `ids` waiting for no desktop. */
const withoutAdds = (followed: Followed, ids: ReadonlySet<BrowserExtensionId>): Followed =>
  followed.changes.reduce(
    (next, { device }) =>
      withChanges(next, device, (waiting) => ({
        ...waiting,
        add: waiting.add.filter((each) => !ids.has(each.extension.id)),
      })),
    followed,
  );

/**
 * `followed` once `device` told it has `extensions`, but those the person
 * removed through a card, which stay removed until the desktop has removed
 * them. A desktop that has none is still one that runs extensions from the
 * store, which a card's change reaches.
 */
export const heardIn = (
  followed: Followed,
  device: DeviceId,
  extensions: ReadonlyArray<BrowserHeldExtension>,
): Followed => {
  const removing = new Set(waitingIn(followed, device).remove);
  return {
    ...followed,
    devices: [
      ...followed.devices.filter((each) => each.device !== device),
      { device, extensions: extensions.filter((each) => !removing.has(each.id)) },
    ],
  };
};

/** `followed` once `device` was revoked, or no longer runs extensions: nothing of it is kept. */
export const forgottenIn = (followed: Followed, device: DeviceId): Followed => ({
  devices: followed.devices.filter((each) => each.device !== device),
  changes: followed.changes.filter((each) => each.device !== device),
});

/** Whether a desktop has `id`, running or not, as it last told, or is still to add it. */
export const followsIn = (followed: Followed, id: BrowserExtensionId): boolean =>
  followed.devices.some(({ extensions }) => extensions.some((each) => each.id === id)) ||
  followed.changes.some(({ add }) => add.some((each) => each.extension.id === id));

/**
 * `followed` with `decision`, the person's yes at `at`, for every desktop
 * heard from. A removal counts at once: it leaves what each desktop told,
 * though one away still has it.
 */
export const decidedIn = (
  followed: Followed,
  decision: ExtensionDecision,
  at: number,
): Followed => {
  const id = decision._tag === "add" ? decision.extension.id : decision.id;
  let next: Followed =
    decision._tag === "add"
      ? followed
      : {
          ...followed,
          devices: followed.devices.map(({ device, extensions }) => ({
            device,
            extensions: extensions.filter((each) => each.id !== id),
          })),
        };
  for (const { device } of followed.devices)
    next = withChanges(next, device, (waiting) => ({
      add: [
        ...waiting.add.filter((each) => each.extension.id !== id),
        ...(decision._tag === "add" ? [{ extension: decision.extension, decidedAt: at }] : []),
      ],
      remove: [
        ...waiting.remove.filter((each) => each !== id),
        ...(decision._tag === "remove" ? [id] : []),
      ],
    }));
  return next;
};

/** What a desktop answered to the changes it was given. */
export interface ChangeOutcome {
  /** Those the store did not answer for, to give again at its next connection. */
  readonly retry: ReadonlyArray<BrowserExtensionId>;
  /** Those whose version from the store now asks for more than the card showed. */
  readonly refused: ReadonlyArray<BrowserExtensionId>;
}

/**
 * `followed` once `device` did `done`, as `outcome` says, at `now`, and
 * the adds dropped for every desktop: one a desktop refused, and one the
 * store has not given since `GIVE_UP_AFTER` after the person's yes.
 */
export const changedIn = (
  followed: Followed,
  device: DeviceId,
  done: BrowserExtensionChanges,
  outcome: ChangeOutcome,
  now: number,
): { readonly followed: Followed; readonly notAdded: ReadonlyArray<NotAdded> } => {
  const again = new Set(outcome.retry);
  const refused = new Set(outcome.refused);
  const given = new Set(done.add.map((each) => each.id));
  const waiting = waitingIn(followed, device);
  const givenUp = new Set(
    waiting.add.flatMap(({ extension, decidedAt }) =>
      given.has(extension.id) &&
      again.has(extension.id) &&
      !refused.has(extension.id) &&
      now - decidedAt >= Duration.toMillis(GIVE_UP_AFTER)
        ? [extension.id]
        : [],
    ),
  );
  const removed = new Set(done.remove);
  const changed = withChanges(followed, device, ({ add, remove }) => ({
    add: add.filter((each) => !given.has(each.extension.id) || again.has(each.extension.id)),
    remove: remove.filter((each) => !removed.has(each)),
  }));
  const dropped = new Set([...refused, ...givenUp]);
  return {
    followed: dropped.size === 0 ? changed : withoutAdds(changed, dropped),
    notAdded: [
      ...[...refused].map((id) => ({ id, reason: "asks-more" as const })),
      ...[...givenUp].map((id) => ({ id, reason: "unreachable" as const })),
    ],
  };
};

/** The desktops' extensions from the store, as the server's browser follows them. */
export interface FollowedExtensions {
  /** What `device` has now, as it told. */
  readonly heard: (
    device: DeviceId,
    extensions: ReadonlyArray<BrowserHeldExtension>,
  ) => Effect.Effect<void>;
  /** `device` was revoked, or runs no extension: what it has is no longer followed. */
  readonly forget: (device: DeviceId) => Effect.Effect<void>;
  /** The desktops heard from: each runs extensions from the store, none perhaps. */
  readonly devices: Effect.Effect<ReadonlyArray<DeviceId>>;
  /** Whether a desktop has `id`, running or not, as it last told, or is still to add it. */
  readonly follows: (id: BrowserExtensionId) => Effect.Effect<boolean>;
  /** The most changes that wait for one desktop. */
  readonly mostWaiting: Effect.Effect<number>;
  /**
   * What a bot's card to add `id` shows: its newest version, downloaded
   * from the store and verified, or, for one the server keeps already, that
   * one, read as the review before it is added reads it.
   */
  readonly cardToAdd: (id: BrowserExtensionId) => Effect.Effect<BrowserExtensionCard, CardFailure>;
  /** What a bot's card to remove `id` shows, read from the copy the server keeps, if it keeps one. */
  readonly keptCard: (id: BrowserExtensionId) => Effect.Effect<Option.Option<BrowserExtensionCard>>;
  /** Records a change the person said yes to, now, for every desktop heard from. */
  readonly decide: (decision: ExtensionDecision) => Effect.Effect<void>;
  /** What `device` still has to do of the changes the person said yes to. */
  readonly changesFor: (device: DeviceId) => Effect.Effect<BrowserExtensionChanges>;
  /**
   * `device` did `done`, as `outcome` says: the adds dropped for every
   * desktop, which the person and the bot that asked are to be told of.
   */
  readonly changed: (
    device: DeviceId,
    done: BrowserExtensionChanges,
    outcome: ChangeOutcome,
  ) => Effect.Effect<ReadonlyArray<NotAdded>>;
  /**
   * The folders of the extensions the desktops run, as the browser starts,
   * once the store has answered or the browser can wait no longer. One that
   * is not ready is left out, and the browser runs without it.
   */
  readonly ready: Effect.Effect<ReadonlyArray<string>>;
}

/** The extensions from the store the server's browser follows, kept under `home`. */
export const makeFollowedExtensions = Effect.fn("browser.followedExtensions")(function* (input: {
  readonly home: string;
  readonly files: Layout["Service"];
  readonly client: HttpClient.HttpClient;
  /** Whose proof a package must carry: `CHROME_WEB_STORE_PUBLISHER`, the store's. */
  readonly publisher: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { files, client } = input;
  const root = path.join(input.home, "browser", "extensions");
  const file = path.join(root, "followed.json");
  const lock = yield* Semaphore.make(1);
  const scope = yield* Effect.scope;
  const provided = <A, E>(
    effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | HttpClient.HttpClient>,
  ) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HttpClient.HttpClient, client),
    );
  /** The store's last answers, and when it was last asked, and about which. */
  let answers: ReadonlyMap<BrowserExtensionId, StoreAnswer> = new Map();
  let askedAt: number | null = null;
  let asked: ReadonlySet<BrowserExtensionId> = new Set();
  /** When a package the store named last failed, by extension. */
  const failedAt = new Map<BrowserExtensionId, number>();
  /** A version downloaded that asked for more than the person agreed to, by extension. */
  const beyond = new Map<BrowserExtensionId, ExtensionManifest>();
  /** The store being asked, and the packages fetched, which a start that could wait no longer left going. */
  let refreshing: { readonly run: object; readonly fiber: Fiber.Fiber<void> } | null = null;
  const read = fs.readFileString(file).pipe(
    Effect.flatMap(decodeFollowed),
    Effect.orElseSucceed((): Followed => ({ devices: [], changes: [] })),
  );
  /** Keeps `update` of what is followed, and answers what it says besides. */
  const changeWith = <A>(update: (followed: Followed) => readonly [Followed, A], none: A) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const before = yield* read;
        const [after, said] = update(before);
        const [was, now] = yield* Effect.all([encodeFollowed(before), encodeFollowed(after)]);
        if (now !== was) yield* files.writeFile(file, new TextEncoder().encode(now));
        return said;
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("The extensions the desktops run were not kept", cause).pipe(
            Effect.as(none),
          ),
        ),
      ),
    );
  const change = (update: (followed: Followed) => Followed) =>
    changeWith((followed) => [update(followed), undefined] as const, undefined);

  /** The manifest of the extension in `folder`, if one is there. */
  const installed = (folder: string) =>
    fs
      .readFileString(path.join(folder, "manifest.json"))
      .pipe(Effect.flatMap(decodeManifest), Effect.option);

  const removed = (folder: string) => fs.remove(folder, { recursive: true, force: true });

  type Agreements = ReadonlyMap<BrowserExtensionId, ReadonlyArray<ExtensionAccess>>;
  const withinOf = (agreements: ReadonlyArray<ExtensionAccess>) => (manifest: ExtensionManifest) =>
    agreements.some((agreement) => {
      const asked = askedBeyond(manifest, agreement);
      return asked.permissions.length === 0 && asked.hosts.length === 0;
    });
  const versionOf = (manifest: Option.Option<ExtensionManifest>) =>
    Option.match(manifest, { onNone: () => null, onSome: (one) => one.version });

  /**
   * Asks the store about every extension followed, in one question, unless
   * it was asked about them all within the hour, and fetches into `.next`
   * the newer versions within what the person agreed to.
   */
  const refresh = Effect.fn("browser.followedExtensions.refresh")(function* (
    agreed: Agreements,
    store: string,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const ids = [...agreed.keys()];
    const fetching = path.join(store, FETCHING);
    yield* removed(fetching).pipe(Effect.ignore);
    if (
      askedAt === null ||
      now - askedAt >= Duration.toMillis(ASK_EVERY) ||
      ids.some((id) => !asked.has(id))
    ) {
      const versions = yield* Effect.forEach(ids, (id) =>
        Effect.map(installed(path.join(store, id)), (manifest) => ({
          id,
          version: versionOf(manifest),
        })),
      );
      askedAt = now;
      asked = new Set(ids);
      const got = yield* provided(askStore(versions, ASKER)).pipe(Effect.result);
      if (got._tag === "Failure")
        yield* Effect.logWarning(
          "The store did not answer about the extensions the desktops run",
          got.failure,
        );
      else answers = got.success;
    }
    for (const [id, agreements] of agreed) {
      const answer = answers.get(id);
      if (answer?._tag !== "available" || answer.withdrawn !== null) continue;
      const failed = failedAt.get(id);
      if (failed !== undefined && now - failed < Duration.toMillis(ASK_EVERY)) continue;
      const within = withinOf(agreements);
      const was = beyond.get(id);
      if (was?.version === answer.version && !within(was)) continue;
      // Not one this has, or has waiting, already.
      const version = versionOf(yield* installed(path.join(store, id)));
      const waiting = versionOf(yield* installed(path.join(store, NEXT, id)));
      if (
        [version, waiting].some(
          (have) => have !== null && (compareVersions(have, answer.version) ?? 0) >= 0,
        )
      )
        continue;
      yield* fs.makeDirectory(fetching, { recursive: true, mode: 0o700 });
      const attempt = yield* fs.makeTempDirectory({ directory: fetching, prefix: `${id}-` });
      const into = path.join(attempt, id);
      const got = yield* provided(
        installFromStore(id, answer, {
          installed: version,
          into,
          asker: ASKER,
          publisher: input.publisher,
        }),
      ).pipe(Effect.result);
      if (got._tag === "Failure") {
        failedAt.set(id, now);
        yield* Effect.logWarning("The store did not give an extension a desktop runs", got.failure);
      } else if (!within(got.success)) beyond.set(id, got.success);
      else {
        failedAt.delete(id);
        beyond.delete(id);
        const next = path.join(store, NEXT, id);
        yield* fs.makeDirectory(path.dirname(next), { recursive: true, mode: 0o700 });
        yield* removed(next).pipe(Effect.andThen(fs.rename(into, next)));
      }
      yield* removed(attempt).pipe(Effect.ignore);
    }
  });

  /** Puts the newer version waiting for `id` in place of the one installed, the browser not running. */
  const swapIn = Effect.fn("browser.followedExtensions.swapIn")(function* (
    id: BrowserExtensionId,
    agreements: ReadonlyArray<ExtensionAccess>,
    store: string,
  ) {
    const next = path.join(store, NEXT, id);
    const waiting = yield* installed(next);
    if (Option.isNone(waiting)) return;
    const folder = path.join(store, id);
    const version = versionOf(yield* installed(folder));
    const newer = version === null || (compareVersions(waiting.value.version, version) ?? 0) > 0;
    if (newer && withinOf(agreements)(waiting.value)) {
      const old = path.join(store, OLD, id);
      yield* fs.makeDirectory(path.dirname(old), { recursive: true, mode: 0o700 });
      yield* removed(old);
      if (yield* fs.exists(folder)) yield* fs.rename(folder, old);
      yield* fs.rename(next, folder);
    }
    yield* removed(next);
  });

  const ready = lock
    .withPermits(1)(
      Effect.gen(function* () {
        const followed = yield* read;
        const agreed = new Map<BrowserExtensionId, Array<BrowserHeldExtension>>();
        for (const { extensions } of followed.devices)
          for (const extension of extensions) {
            if (BUNDLED.has(extension.id) || !extension.runs) continue;
            const each = agreed.get(extension.id) ?? [];
            each.push(extension);
            agreed.set(extension.id, each);
          }
        const store = yield* files.writable(path.join(root, "store"));
        yield* fs.makeDirectory(store, { recursive: true, mode: 0o700 });
        // A version a swap had moved aside, should the server have stopped halfway, comes back.
        const old = path.join(store, OLD);
        if (yield* fs.exists(old)) {
          for (const name of yield* fs.readDirectory(old))
            if (!(yield* fs.exists(path.join(store, name))))
              yield* fs.rename(path.join(old, name), path.join(store, name));
          yield* removed(old);
        }
        // What no desktop runs any more goes.
        const next = path.join(store, NEXT);
        for (const [folder, names] of [
          [store, yield* fs.readDirectory(store)],
          [next, (yield* fs.exists(next)) ? yield* fs.readDirectory(next) : []],
        ] as const)
          for (const name of names)
            if (name !== NEXT && name !== FETCHING && !(isExtensionId(name) && agreed.has(name)))
              yield* removed(path.join(folder, name)).pipe(Effect.ignore);
        // The store, for as long as the browser can wait for it.
        if (refreshing === null && agreed.size > 0) {
          const run = {};
          const fiber = yield* refresh(agreed, store).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Asking the store about the desktops' extensions failed", cause),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                if (refreshing?.run === run) refreshing = null;
              }),
            ),
            Effect.forkIn(scope),
          );
          refreshing = { run, fiber };
        }
        const going = refreshing;
        const done =
          going === null
            ? true
            : Option.isSome(
                yield* Fiber.join(going.fiber).pipe(Effect.timeoutOption(READY_DEADLINE)),
              );
        const sites = yield* files.writable(path.join(root, SITES));
        yield* fs.makeDirectory(sites, { recursive: true, mode: 0o700 });
        for (const name of yield* fs.readDirectory(sites)) {
          const id = name.split(".")[0];
          if (!(isExtensionId(id) && agreed.has(id)))
            yield* removed(path.join(sites, name)).pipe(Effect.ignore);
        }
        const folders: Array<string> = [];
        for (const [id, agreements] of agreed) {
          const folder = path.join(store, id);
          const answer = answers.get(id);
          if (answer !== undefined && answer._tag !== "unknown" && answer.withdrawn !== null) {
            yield* removed(folder).pipe(Effect.ignore);
            yield* removed(path.join(next, id)).pipe(Effect.ignore);
            continue;
          }
          if (done)
            yield* swapIn(id, agreements, store).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("A newer version of an extension was not put in place", cause),
              ),
            );
          const manifest = yield* installed(folder);
          if (Option.isNone(manifest) || !withinOf(agreements)(manifest.value)) continue;
          // One whose copy cannot be made is left out, never run reaching more than the person lets.
          const placed = yield* provided(
            placeWithSites({
              source: folder,
              target: path.join(sites, id),
              sites: narrowestSites(agreements.map((each) => each.sites)),
              fresh: false,
            }),
          ).pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("An extension's copy for its sites was not made", cause),
            ),
            Effect.option,
          );
          if (Option.isSome(placed)) folders.push(placed.value);
        }
        return folders;
      }),
    )
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("The server's browser runs no extension from the store", cause).pipe(
          Effect.as([]),
        ),
      ),
    );

  /** The icon a card shows: the extension's own PNG of 32 pixels or the nearest larger, as it is. */
  const cardIcon = Effect.fnUntraced(function* (folder: string, manifest: ExtensionManifest) {
    const icons = Object.entries(manifest.icons ?? {})
      .map(([size, name]) => ({ size: Number.parseInt(size, 10), name }))
      .filter((icon) => Number.isFinite(icon.size))
      .toSorted((a, b) => a.size - b.size);
    const icon = icons.find((each) => each.size >= 32) ?? icons.at(-1);
    if (icon === undefined) return null;
    const file = path.resolve(folder, icon.name);
    // A file of the extension's own, never one beside its folder.
    if (!file.startsWith(`${path.resolve(folder)}${path.sep}`)) return null;
    const bytes = yield* fs.readFile(file).pipe(Effect.option);
    if (Option.isNone(bytes) || !PNG.every((byte, at) => bytes.value[at] === byte)) return null;
    const url = `data:image/png;base64,${Base64.encode(bytes.value)}`;
    return url.length <= MOST_ICON ? url : null;
  });

  /** The card of the extension `id` unpacked in `folder`, its name and description in each language. */
  const cardIn = (id: BrowserExtensionId, folder: string, manifest: ExtensionManifest) =>
    provided(
      Effect.flatMap(cardIcon(folder, manifest), (icon) => cardOf({ id, folder, manifest, icon })),
    );

  const keptCard = Effect.fn("browser.followedExtensions.keptCard")(function* (
    id: BrowserExtensionId,
  ) {
    const kept = path.join(root, "store", id);
    const manifest = yield* installed(kept);
    if (Option.isNone(manifest)) return Option.none<BrowserExtensionCard>();
    return yield* cardIn(id, kept, manifest.value).pipe(Effect.option);
  });

  const cardToAdd = Effect.fn("browser.followedExtensions.cardToAdd")(function* (
    id: BrowserExtensionId,
  ) {
    const kept = yield* keptCard(id);
    if (Option.isSome(kept)) return kept.value;
    const answers = yield* provided(askStore([{ id, version: null }], ASKER)).pipe(
      Effect.mapError((): CardFailure => "unreachable"),
    );
    const answer = answers.get(id);
    if (answer?._tag !== "available") return yield* Effect.fail<CardFailure>("unknown");
    if (answer.withdrawn !== null) return yield* Effect.fail<CardFailure>("withdrawn");
    const fetching = path.join(root, FETCHING);
    return yield* Effect.acquireUseRelease(
      fs.makeDirectory(fetching, { recursive: true, mode: 0o700 }).pipe(
        Effect.andThen(fs.makeTempDirectory({ directory: fetching, prefix: `${id}-` })),
        Effect.mapError((): CardFailure => "package"),
      ),
      (attempt) => {
        const into = path.join(attempt, id);
        return provided(
          installFromStore(id, answer, {
            installed: null,
            into,
            asker: ASKER,
            publisher: input.publisher,
          }),
        ).pipe(
          Effect.mapError((cause): CardFailure =>
            cause.reason === "unreachable" ? "unreachable" : "package",
          ),
          Effect.flatMap((manifest) =>
            cardIn(id, into, manifest).pipe(Effect.mapError((): CardFailure => "package")),
          ),
        );
      },
      (attempt) => removed(attempt).pipe(Effect.ignore),
    );
  });

  return {
    heard: (device, extensions) => change((followed) => heardIn(followed, device, extensions)),
    forget: (device) => change((followed) => forgottenIn(followed, device)),
    devices: Effect.map(read, (followed) => followed.devices.map((each) => each.device)),
    follows: (id) => Effect.map(read, (followed) => followsIn(followed, id)),
    mostWaiting: Effect.map(read, mostWaitingIn),
    cardToAdd,
    keptCard,
    decide: (decision) =>
      Effect.flatMap(Clock.currentTimeMillis, (at) =>
        change((followed) => decidedIn(followed, decision, at)),
      ),
    changesFor: (device) => Effect.map(read, (followed) => changesIn(followed, device)),
    changed: (device, done, outcome) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        changeWith((followed) => {
          const next = changedIn(followed, device, done, outcome, now);
          return [next.followed, next.notAdded] as const;
        }, []),
      ),
    ready,
  } satisfies FollowedExtensions;
});
