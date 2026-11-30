// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserExtensionId } from "@j3-bots/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { verifyCrx } from "./crx.ts";
import { installExtensionArchive } from "./install.ts";
import { compareVersions, type ExtensionManifest } from "./manifest.ts";

// The Chrome Web Store, as J3 Bots asks it for an extension: through the
// update service Chrome asks, in its JSON protocol 3.1, with the asking
// browser's own user agent and Chromium version. The same question installs
// an extension (asked from version 0.0.0.0) and keeps it up to date. An
// answer names the package's address, size and SHA-256, and whether Google
// withdrew the extension, which Chromium reads from `_malware`,
// `_policy_violation` and `_potentially_uws` (**Read**:
// `chrome/browser/extensions/omaha_attributes_handler.cc` at Chromium
// ceb0caaad899b1fa84dab5848551b2b568aacc6e). **Verified** against the
// service on 2026-11-29: uBO Lite's package, a check that finds it current,
// an unknown id, and an extension Google withdrew as malware.

export const STORE_UPDATE_SERVICE = "https://update.googleapis.com/service/update2/json";

/** The store's pages: an extension's is `/detail/<name>/<id>`, or `/detail/<id>`. */
const STORE_HOSTS = new Set(["chromewebstore.google.com", "chrome.google.com"]);

/**
 * The extension `from` names: its id, or a link to its page in the Chrome
 * Web Store (the store's, or the older one under `chrome.google.com/webstore`).
 */
export const storeExtensionOf = (from: string): BrowserExtensionId | null => {
  const given = from.trim();
  const bare = Schema.decodeOption(BrowserExtensionId)(given);
  if (Option.isSome(bare)) return bare.value;
  const url = URL.parse(given);
  if (url === null || url.protocol !== "https:" || !STORE_HOSTS.has(url.hostname)) return null;
  const parts = url.pathname.split("/").filter((part) => part !== "");
  const at = parts.indexOf("detail");
  const named =
    at === -1 || (url.hostname === "chrome.google.com" && parts[0] !== "webstore")
      ? undefined
      : parts.slice(at + 1).findLast((part) => /^[a-p]{32}$/.test(part));
  return named === undefined ? null : BrowserExtensionId.make(named);
};

/** The version an extension not installed yet is asked from. */
const NOT_INSTALLED = "0.0.0.0";

/** The largest package J3 Bots takes from the store. */
const MOST_BYTES = 256 * 1024 * 1024;
/** The largest answer the update service gives, for up to 200 extensions at once, with room. */
const MOST_ANSWER_BYTES = 1024 * 1024;
/** How long the update service may take to answer, whole. */
const ASK_TIMEOUT = Duration.seconds(30);
/** How long a package may take to download, whole. */
const DOWNLOAD_TIMEOUT = Duration.minutes(10);

/** Why Google withdrew an extension from the store, as the update service says it. */
export const StoreWithdrawal = Schema.Literals(["malware", "policy", "unwanted"]);
export type StoreWithdrawal = typeof StoreWithdrawal.Type;

/** What the store says of one extension. */
export type StoreAnswer =
  | { readonly _tag: "current"; readonly withdrawn: StoreWithdrawal | null }
  | {
      readonly _tag: "available";
      readonly version: string;
      readonly url: string;
      readonly size: number;
      readonly sha256: string;
      readonly withdrawn: StoreWithdrawal | null;
    }
  /** The store has no such extension, or none it serves to this browser. */
  | { readonly _tag: "unknown" };

/** Why the store could not be asked, or its package was not one J3 takes. */
export class StoreFailed extends Schema.TaggedError<StoreFailed>()("StoreFailed", {
  /**
   * - `unreachable`: the store did not answer, or not as its protocol says.
   * - `package`: the package was not the one the store named, or not one J3 takes.
   */
  reason: Schema.Literals(["unreachable", "package"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return `The Chrome Web Store (${this.reason}): ${this.detail}`;
  }
}

/** Who asks: the asking browser's user agent and the Chromium version extensions will run on. */
export interface StoreAsker {
  readonly userAgent: string;
  readonly chromiumVersion: string;
}

const Flag = Schema.optionalKey(Schema.String);

const UpdateCheck = Schema.Struct({
  status: Schema.String,
  _malware: Flag,
  _policy_violation: Flag,
  _potentially_uws: Flag,
  urls: Schema.optionalKey(
    Schema.Struct({ url: Schema.Array(Schema.Struct({ codebase: Schema.String })) }),
  ),
  manifest: Schema.optionalKey(
    Schema.Struct({
      version: Schema.String,
      packages: Schema.Struct({
        package: Schema.Array(
          Schema.Struct({ name: Schema.String, size: Schema.Int, hash_sha256: Schema.String }),
        ),
      }),
    }),
  ),
});

const Answer = Schema.Struct({
  response: Schema.Struct({
    app: Schema.Array(
      Schema.Struct({
        appid: Schema.String,
        status: Schema.String,
        updatecheck: Schema.optionalKey(UpdateCheck),
      }),
    ),
  }),
});
const decodeAnswer = Schema.decodeUnknownEffect(Schema.fromJsonString(Answer));

/** The service's JSON comes after a guard line, `)]}'`, as Google's JSON does. */
const GUARD = ")]}'";

const withdrawalOf = (check: typeof UpdateCheck.Type): StoreWithdrawal | null =>
  check._malware === "true"
    ? "malware"
    : check._policy_violation === "true"
      ? "policy"
      : check._potentially_uws === "true"
        ? "unwanted"
        : null;

const answerOf = (app: (typeof Answer.Type)["response"]["app"][number]): StoreAnswer => {
  const check = app.updatecheck;
  if (app.status !== "ok" || check === undefined) return { _tag: "unknown" };
  const withdrawn = withdrawalOf(check);
  const pack = check.manifest?.packages.package[0];
  const base = check.urls?.url.find((url) => url.codebase.startsWith("https://"))?.codebase;
  if (
    check.status === "ok" &&
    check.manifest !== undefined &&
    pack !== undefined &&
    base !== undefined
  )
    return {
      _tag: "available",
      version: check.manifest.version,
      url: new URL(pack.name, base).href,
      size: pack.size,
      sha256: pack.hash_sha256.toLowerCase(),
      withdrawn,
    };
  if (check.status === "noupdate") return { _tag: "current", withdrawn };
  return { _tag: "unknown" };
};

const unreachable = (detail: string) => new StoreFailed({ reason: "unreachable", detail });

/**
 * Asks the store about `extensions`, each with the version installed, or
 * `null` for one not installed yet. Answers by id.
 */
export const askStore = Effect.fn("extensions.askStore")(function* (
  extensions: ReadonlyArray<{ readonly id: BrowserExtensionId; readonly version: string | null }>,
  asker: StoreAsker,
) {
  const client = yield* HttpClient.HttpClient;
  const request = HttpClientRequest.post(STORE_UPDATE_SERVICE).pipe(
    HttpClientRequest.setHeader("user-agent", asker.userAgent),
    HttpClientRequest.bodyJsonUnsafe({
      request: {
        protocol: "3.1",
        acceptformat: "crx3",
        prodversion: asker.chromiumVersion,
        app: extensions.map((extension) => ({
          appid: extension.id,
          version: extension.version ?? NOT_INSTALLED,
          ...(extension.version === null ? { installsource: "ondemand" } : {}),
          updatecheck: {},
        })),
      },
    }),
  );
  const text = yield* Effect.gen(function* () {
    const response = yield* HttpClient.withScope(client)
      .execute(request)
      .pipe(Effect.mapError((cause) => unreachable(String(cause))));
    if (response.status !== 200) return yield* unreachable(`It answered ${response.status}.`);
    const chunks: Array<Uint8Array> = [];
    let received = 0;
    yield* response.stream.pipe(
      Stream.mapError((cause) => unreachable(String(cause))),
      Stream.runForEach((chunk) => {
        received += chunk.byteLength;
        if (received > MOST_ANSWER_BYTES)
          return Effect.fail(unreachable("Its answer is longer than the protocol's."));
        chunks.push(chunk);
        return Effect.void;
      }),
    );
    const bytes = new Uint8Array(received);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: ASK_TIMEOUT,
      orElse: () => Effect.fail(unreachable("It did not answer in time.")),
    }),
  );
  const body = text.startsWith(GUARD) ? text.slice(GUARD.length) : text;
  const answer = yield* decodeAnswer(body).pipe(
    Effect.mapError(() => unreachable("Its answer is not the update protocol's.")),
  );
  const answers = new Map<BrowserExtensionId, StoreAnswer>();
  for (const app of answer.response.app) {
    const id = Schema.decodeOption(BrowserExtensionId)(app.appid);
    if (id._tag === "Some") answers.set(id.value, answerOf(app));
  }
  return answers;
});

/**
 * Downloads the package the store named for `id`, checks it is that size
 * and SHA-256, and verifies it as signed by `publisher` (`verifyCrx`): the
 * store's is `CHROME_WEB_STORE_PUBLISHER`. Answers the extension's key and
 * its zip.
 */
export const downloadFromStore = Effect.fn("extensions.downloadFromStore")(function* (
  id: BrowserExtensionId,
  available: Extract<StoreAnswer, { readonly _tag: "available" }>,
  input: { readonly asker: StoreAsker; readonly publisher: string },
) {
  const { asker } = input;
  const client = yield* HttpClient.HttpClient;
  const refused = (detail: string) => new StoreFailed({ reason: "package", detail });
  if (available.size > MOST_BYTES) return yield* refused("It is larger than J3 Bots takes.");
  if (!available.url.startsWith("https://")) return yield* refused("Its address is not https.");
  const bytes = new Uint8Array(available.size);
  let received = 0;
  yield* Effect.gen(function* () {
    const response = yield* HttpClient.withScope(client)
      .execute(
        HttpClientRequest.get(available.url).pipe(
          HttpClientRequest.setHeader("user-agent", asker.userAgent),
        ),
      )
      .pipe(Effect.mapError((cause) => unreachable(String(cause))));
    if (response.status !== 200) return yield* unreachable(`It answered ${response.status}.`);
    yield* response.stream.pipe(
      Stream.mapError((cause) => unreachable(String(cause))),
      Stream.runForEach((chunk) => {
        if (received + chunk.byteLength > available.size)
          return Effect.fail(refused("It is larger than the store said."));
        bytes.set(chunk, received);
        received += chunk.byteLength;
        return Effect.void;
      }),
    );
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: DOWNLOAD_TIMEOUT,
      orElse: () => Effect.fail(unreachable("Its package did not download in time.")),
    }),
  );
  if (received !== available.size) return yield* refused("It is smaller than the store said.");
  const digest = yield* Effect.promise(() => crypto.subtle.digest("SHA-256", bytes));
  const hex = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  if (hex !== available.sha256) return yield* refused("Its SHA-256 is not the one the store said.");
  return yield* verifyCrx(bytes, { id, publisher: input.publisher }).pipe(
    Effect.mapError((cause) => refused(cause.message)),
  );
});

/** Why an extension could not be had from the store. */
export class StoreFetchFailed extends Schema.TaggedError<StoreFetchFailed>()("StoreFetchFailed", {
  /**
   * - `unreachable`: the store did not answer, or not as its protocol says.
   * - `unknown`: the store has no such extension, or none it serves to this browser.
   * - `withdrawn`: Google withdrew it from the store, and it is not installed here.
   * - `package`: its package was not the one the store named, not one J3 takes, or not
   *   a Manifest V3 extension.
   */
  reason: Schema.Literals(["unreachable", "unknown", "withdrawn", "package"]),
}) {
  override get message(): string {
    return `The extension could not be had from the Chrome Web Store: ${this.reason}.`;
  }
}

/** What the store has of an extension past the version asked from. */
export type StoreFetched =
  /** Its newer version, unpacked into the folder asked for, with its manifest. */
  | { readonly _tag: "fetched"; readonly manifest: ExtensionManifest }
  /** None newer: the version asked from is the store's, or Google withdrew it. */
  | { readonly _tag: "current"; readonly withdrawn: StoreWithdrawal | null };

/**
 * Installs into `into` the version of `id` the store makes `available`, as
 * downloaded, verified as signed by `publisher` and unpacked, its key
 * written into its manifest. Only a version newer than `installed` (`null`
 * for none), as Chromium orders them, and only a package whose manifest is
 * that version and Manifest V3. Chromium refuses a package of a version
 * other than the update service named, and one older than the version
 * installed (**Read**: `MISMATCHED_VERSION` and `CANT_DOWNGRADE_VERSION` in
 * `extensions/browser/crx_installer.cc` at Chromium
 * ceb0caaad899b1fa84dab5848551b2b568aacc6e); J3 refuses the same version
 * again too, which nothing would come of. So the store's answer cannot take
 * an extension back to an older version, nor give one other than it named. Nothing is left of one refused. Answers its manifest.
 */
export const installFromStore = Effect.fn("extensions.installFromStore")(function* (
  id: BrowserExtensionId,
  available: Extract<StoreAnswer, { readonly _tag: "available" }>,
  input: {
    readonly installed: string | null;
    readonly into: string;
    readonly asker: StoreAsker;
    readonly publisher: string;
  },
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const failed = (reason: StoreFetchFailed["reason"]) => new StoreFetchFailed({ reason });
  // Not back to an older version, nor to the same one again.
  const order = compareVersions(available.version, input.installed ?? "0");
  if (order === null || order <= 0) return yield* failed("package");
  const crx = yield* downloadFromStore(id, available, input).pipe(
    Effect.mapError((cause) => failed(cause.reason === "unreachable" ? "unreachable" : "package")),
  );
  const archive = `${input.into}.zip.partial`;
  const manifest = yield* fs.makeDirectory(path.dirname(input.into), { recursive: true }).pipe(
    Effect.andThen(fs.writeFile(archive, crx.archive)),
    Effect.andThen(installExtensionArchive({ archive, into: input.into, id, key: crx.key })),
    Effect.mapError(() => failed("package")),
    Effect.ensuring(fs.remove(archive, { force: true }).pipe(Effect.ignore)),
  );
  // Chromium runs Manifest V3 extensions only: one of another version would load and do nothing.
  if (
    manifest.manifest_version !== 3 ||
    compareVersions(manifest.version, available.version) !== 0
  ) {
    yield* fs.remove(input.into, { recursive: true, force: true }).pipe(Effect.ignore);
    return yield* failed("package");
  }
  return manifest;
});

/**
 * What the store has of `id` past `version` (`null` for one not installed
 * here), installed into `into` as `installFromStore` does. One Google
 * withdrew is never downloaded: it fails as `withdrawn` when not installed,
 * and is `current`, with why, when it is.
 */
export const fetchFromStore = Effect.fn("extensions.fetchFromStore")(function* (
  id: BrowserExtensionId,
  input: {
    readonly version: string | null;
    readonly into: string;
    readonly asker: StoreAsker;
    readonly publisher: string;
  },
) {
  const failed = (reason: StoreFetchFailed["reason"]) => new StoreFetchFailed({ reason });
  const answers = yield* askStore([{ id, version: input.version }], input.asker).pipe(
    Effect.mapError(() => failed("unreachable")),
  );
  const answer = answers.get(id);
  if (answer === undefined || answer._tag === "unknown") return yield* failed("unknown");
  if (answer.withdrawn !== null && input.version === null) return yield* failed("withdrawn");
  if (answer._tag === "current" || answer.withdrawn !== null)
    return { _tag: "current", withdrawn: answer.withdrawn } satisfies StoreFetched;
  const manifest = yield* installFromStore(id, answer, { ...input, installed: input.version });
  return { _tag: "fetched", manifest } satisfies StoreFetched;
});
