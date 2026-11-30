// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { strToU8, zipSync } from "fflate";
import { verifyCrx } from "./crx.ts";
import { der, idOf, packageOf, pair, publisherOf } from "../testing/crx.ts";

const own = pair("rsa");
const publisher = pair("ec");
const id = idOf(own);
const zip = zipSync({
  "manifest.json": strToU8('{"manifest_version":3,"name":"T","version":"1"}'),
});
const expected = { id, publisher: publisherOf(publisher) };

it.effect("passes a package signed by the extension's key and the publisher's", () =>
  Effect.gen(function* () {
    const crx = yield* verifyCrx(packageOf({ zip, own, signers: [own, publisher] }), expected);
    assert.strictEqual(crx.id, id);
    assert.deepStrictEqual(crx.key, der(own));
    assert.deepStrictEqual(crx.archive, zip);
  }),
);

it.effect("refuses a package whose zip was changed after it was signed", () =>
  Effect.gen(function* () {
    const file = packageOf({ zip, own, signers: [own, publisher] });
    const at = file.length - 30;
    file[at] = (file[at] ?? 0) ^ 0xff;
    const error = yield* Effect.flip(verifyCrx(file, expected));
    assert.strictEqual(error.reason, "signature");
  }),
);

it.effect("refuses another extension's package, though it is signed", () =>
  Effect.gen(function* () {
    const other = pair("rsa");
    const file = packageOf({ zip, own: other, signers: [other, publisher] });
    const error = yield* Effect.flip(verifyCrx(file, expected));
    assert.strictEqual(error.reason, "id");
  }),
);

it.effect("refuses a package the publisher did not sign", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(verifyCrx(packageOf({ zip, own, signers: [own] }), expected));
    assert.strictEqual(error.reason, "publisher");
  }),
);

it.effect("refuses a package whose own key never signed it", () =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(
      verifyCrx(packageOf({ zip, own, signers: [publisher] }), expected),
    );
    assert.strictEqual(error.reason, "id");
  }),
);
