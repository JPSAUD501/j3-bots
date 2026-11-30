// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the packages' SHA-256, as the store names it.
import * as NodeCrypto from "node:crypto";
import type { BrowserExtensionId } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { strToU8, zipSync } from "fflate";
import { STORE_UPDATE_SERVICE, type StoreWithdrawal } from "../extensions/store.ts";
import { idOf, type KeyPair, packageOf, pair, publisherOf } from "./crx.ts";

// A Chrome Web Store of a test's own: it answers the update protocol for
// the extensions it holds, each at one version, as the store does, and
// serves their packages, signed by their own keys and by a publisher that
// stands for the store's.

const Asked = Schema.fromJsonString(
  Schema.Struct({
    request: Schema.Struct({
      app: Schema.Array(Schema.Struct({ appid: Schema.String, version: Schema.String })),
    }),
  }),
);
const decodeAsked = Schema.decodeUnknownSync(Asked);

const sha256 = (bytes: Uint8Array) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

const BLOBS = "https://store.test/blobs/";

/** Compares two dotted versions, as Chromium does: by each number in turn. */
const newer = (left: string, right: string) => {
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let at = 0; at < Math.max(a.length, b.length); at++) {
    const difference = (a[at] ?? 0) - (b[at] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
};

interface Held {
  readonly version: string;
  /** The version its answer names, which is `version` unless a test says otherwise. */
  readonly claims: string;
  readonly always: boolean;
  readonly crx: Uint8Array<ArrayBuffer>;
  readonly withdrawn: StoreWithdrawal | null;
}

export interface FakeStore {
  /** The store's client, as the update service and the packages' host. */
  readonly client: HttpClient.HttpClient;
  /** The SHA-256 of the key that signs its packages, as `verifyCrx` takes a publisher. */
  readonly publisher: string;
  /**
   * Holds the extension whose key is `own`, at `manifest`'s version from now
   * on, or `withdrawn`. Answers its id. A store gone wrong can also be
   * made: one whose answer `claims` a version other than its package's, or
   * that `always` offers its version, even to a browser asking from a newer one.
   */
  readonly put: (
    own: KeyPair,
    manifest: { readonly version: string } & Record<string, unknown>,
    options?: {
      readonly withdrawn?: StoreWithdrawal;
      readonly signed?: boolean;
      readonly claims?: string;
      readonly always?: boolean;
    },
  ) => BrowserExtensionId;
  /** Whether it answers, fails every request, never answers one, or answers each 20 seconds late. */
  readonly reachable: (state: "answers" | "fails" | "hangs" | "slow") => void;
  /** How many times it was asked, answering or not, and the packages it served, by id. */
  readonly asks: () => number;
  readonly downloads: () => ReadonlyArray<BrowserExtensionId>;
}

export const makeFakeStore = (): FakeStore => {
  const signer = pair("ec");
  const held = new Map<BrowserExtensionId, Held>();
  const byName = new Map<string, BrowserExtensionId>();
  let state: "answers" | "fails" | "hangs" | "slow" = "answers";
  let asks = 0;
  const downloads: Array<BrowserExtensionId> = [];
  const respond = (
    request: Parameters<Parameters<typeof HttpClient.make>[0]>[0],
    body: Response,
  ) => {
    const response = Effect.succeed(HttpClientResponse.fromWeb(request, body));
    return state === "slow" ? Effect.delay(response, "20 seconds") : response;
  };
  const client = HttpClient.make((request) => {
    if (request.url === STORE_UPDATE_SERVICE) asks += 1;
    if (state === "hangs") return Effect.never;
    if (state === "fails") return respond(request, new Response(null, { status: 503 }));
    if (request.url === STORE_UPDATE_SERVICE && request.body._tag === "Uint8Array") {
      const app = decodeAsked(new TextDecoder().decode(request.body.body)).request.app.map(
        ({ appid, version }) => {
          const one = [...held].find(([id]) => id === appid)?.[1];
          if (one === undefined) return { appid, status: "error-unknownApplication" };
          const flags = one.withdrawn === null ? {} : { _malware: "true" };
          if (one.withdrawn !== null || (!one.always && !newer(one.version, version)))
            return { appid, status: "ok", updatecheck: { status: "noupdate", ...flags } };
          return {
            appid,
            status: "ok",
            updatecheck: {
              status: "ok",
              urls: { url: [{ codebase: BLOBS }] },
              manifest: {
                version: one.claims,
                packages: {
                  package: [
                    {
                      name: `${appid}_${one.version}.crx`,
                      size: one.crx.length,
                      hash_sha256: sha256(one.crx),
                    },
                  ],
                },
              },
            },
          };
        },
      );
      return respond(request, new Response(`)]}'${JSON.stringify({ response: { app } })}`));
    }
    const id = byName.get(request.url);
    const one = id === undefined ? undefined : held.get(id);
    if (id === undefined || one === undefined)
      return respond(request, new Response(null, { status: 404 }));
    downloads.push(id);
    return respond(request, new Response(one.crx));
  });
  return {
    client,
    publisher: publisherOf(signer),
    put: (own, manifest, options = {}) => {
      const id = idOf(own);
      const crx = packageOf({
        zip: zipSync({ "manifest.json": strToU8(JSON.stringify(manifest)) }),
        own,
        signers: options.signed === false ? [own] : [own, signer],
      });
      held.set(id, {
        version: manifest.version,
        claims: options.claims ?? manifest.version,
        always: options.always ?? false,
        crx,
        withdrawn: options.withdrawn ?? null,
      });
      byName.set(`${BLOBS}${id}_${manifest.version}.crx`, id);
      return id;
    },
    reachable: (next) => {
      state = next;
    },
    asks: () => asks,
    downloads: () => [...downloads],
  };
};
