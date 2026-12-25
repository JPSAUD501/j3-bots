// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Where J3 Bots' source code is, with its license and those of what it is made with. */
export const SOURCE_CODE = "https://github.com/JPSAUD501/j3-bots";

/**
 * The licenses an app carries, as its packaging writes them for the Licenses
 * page (scripts/notices.ts): `licenses.json` in the web client's folder and
 * among the Android app's assets. A build from source has none.
 */
const LicenseSection = Schema.Struct({
  /** The software: a package and its version, or one of J3 Bots' own license files. */
  title: Schema.String,
  text: Schema.String,
});
export type LicenseSection = typeof LicenseSection.Type;

const decodeLicenses = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ sections: Schema.Array(LicenseSection) })),
);

/** The sections `json` holds, or null when it is not what the packaging writes. */
export const readLicenses = (json: string): ReadonlyArray<LicenseSection> | null =>
  Option.match(decodeLicenses(json), { onNone: () => null, onSome: ({ sections }) => sections });
