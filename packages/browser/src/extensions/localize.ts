// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type { ExtensionManifest } from "./manifest.ts";

// An extension's name and description in the person's language. A manifest
// may name a message (`__MSG_extName__`) instead of the text, which its
// `_locales/<locale>/messages.json` holds, as Chromium's own reader resolves
// it: the language asked for, then the language alone, then the extension's
// `default_locale`. A message's name matches whatever its case.

const Messages = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Struct({ message: Schema.String })),
);
const decodeMessages = Schema.decodeUnknownOption(Messages);

const MESSAGE = /^__MSG_([A-Za-z0-9_@]+)__$/;

/** `language` as an extension's folder names it, `pt-BR` as `pt_BR`, then the language alone. */
const localesFor = (language: string): ReadonlyArray<string> => {
  const locale = language.replace("-", "_");
  const alone = locale.split("_")[0] ?? locale;
  return alone === locale ? [locale] : [locale, alone];
};

export interface LocalizedManifest {
  readonly name: string;
  readonly description: string;
}

/** The name and description of the extension in `folder`, for a person who reads `language`. */
export const localizedManifest = Effect.fn("extensions.localizedManifest")(function* (
  folder: string,
  manifest: ExtensionManifest,
  language: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const locales = [
    ...localesFor(language),
    ...(manifest.default_locale === undefined ? [] : [manifest.default_locale]),
  ];
  const tables: Array<ReadonlyMap<string, string>> = [];
  for (const locale of new Set(locales)) {
    // A locale's folder is a name of the extension's own: one that leads out of it is not read.
    if (locale.includes("/") || locale.includes("\\") || locale.startsWith(".")) continue;
    const text = yield* fs
      .readFileString(path.join(folder, "_locales", locale, "messages.json"))
      .pipe(Effect.option);
    const messages = Option.flatMap(text, decodeMessages);
    if (Option.isSome(messages)) {
      tables.push(
        new Map(
          Object.entries(messages.value).map(([key, entry]) => [key.toLowerCase(), entry.message]),
        ),
      );
    }
  }
  const resolve = (text: string) => {
    const named = MESSAGE.exec(text)?.[1]?.toLowerCase();
    if (named === undefined) return text;
    for (const table of tables) {
      const found = table.get(named);
      if (found !== undefined) return found;
    }
    return text;
  };
  return {
    name: resolve(manifest.name),
    description: resolve(manifest.description ?? ""),
  } satisfies LocalizedManifest;
});
