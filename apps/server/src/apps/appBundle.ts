// SPDX-License-Identifier: AGPL-3.0-or-later
import { BotAppHtml, BotAppManifest, type BotAppSlug, MAX_BOT_APP_BYTES } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Schema from "effect/Schema";
import type { WorkspaceRead } from "../attachments/workspaceFile.ts";
import { manifestProblems } from "./appSchema.ts";

// A bot app as its bot wrote it, `apps/<slug>/` of its workspace, made into
// the one document a version keeps: `index.html`, with every script,
// stylesheet, image and font it names from the folder written into it. An
// app runs with no network (decision 0129), so a file named at an address
// is refused here, where the bot can still move it into the folder, rather
// than failing unseen in the frame.

/** Reads a file of the bot's workspace, at most `limit` bytes of it. */
export type ReadFile = (path: string, limit: number) => Effect.Effect<WorkspaceRead>;

export type Bundled =
  | {
      readonly _tag: "bundled";
      readonly manifest: BotAppManifest;
      readonly html: string;
      /** Every file of the folder it was made from, as read. */
      readonly files: ReadonlyArray<string>;
    }
  | { readonly _tag: "refused"; readonly problem: string };

/** The most a manifest weighs. */
const MAX_MANIFEST_BYTES = 64 * 1024;

const MIME_TYPES: { readonly [extension: string]: string } = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  webm: "video/webm",
  json: "application/json",
};

const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(BotAppManifest));
const isHtml = Schema.is(BotAppHtml);
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** A path the document names, as the folder's: null for one that is not a file of it. */
export const folderPath = (given: string): string | null => {
  const clean = given.split(/[?#]/, 1)[0] ?? "";
  if (clean === "" || clean.startsWith("/") || clean.includes("\\")) return null;
  const parts: Array<string> = [];
  for (const part of clean.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.pop() === undefined) return null;
    } else {
      try {
        parts.push(decodeURIComponent(part));
      } catch {
        return null;
      }
    }
  }
  return parts.length === 0 ? null : parts.join("/");
};

/** Whether a reference reaches past the document: a network address of any kind. */
const isRemote = (reference: string): boolean =>
  /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(reference) || /^(?:https?|wss?|ftp):/i.test(reference);

/** Whether a reference needs nothing read: written into the document already, or within it. */
const isInline = (reference: string): boolean =>
  reference === "" ||
  reference.startsWith("#") ||
  /^(?:data|blob|about|javascript):/i.test(reference);

const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

interface Attribute {
  readonly name: string;
  readonly value: string | null;
}

const attributesOf = (text: string): ReadonlyArray<Attribute> =>
  [...text.matchAll(ATTRIBUTE)].map((match) => ({
    name: (match[1] ?? "").toLowerCase(),
    value: match[2] ?? match[3] ?? match[4] ?? null,
  }));

const attributeText = (attributes: ReadonlyArray<Attribute>): string =>
  attributes
    .map(({ name, value }) =>
      value === null ? ` ${name}` : ` ${name}="${value.replaceAll('"', "&quot;")}"`,
    )
    .join("");

class BundleRefused extends Schema.TaggedError<BundleRefused>()("BundleRefused", {
  problem: Schema.String,
}) {}

/**
 * The app in `apps/<slug>/`, as one document, or what keeps it from being
 * one, in words for the bot. `read` reads its workspace.
 */
export const bundleApp = (slug: BotAppSlug, read: ReadFile): Effect.Effect<Bundled> => {
  const folder = `apps/${slug}`;
  /** Each file read, by its path in the folder, in the order first read: a file named twice is read once. */
  const files = new Map<string, Uint8Array>();

  const readBytes = Effect.fn("bundleApp.readBytes")(function* (path: string, limit: number) {
    const known = files.get(path);
    if (known !== undefined) return known;
    const found = yield* read(`${folder}/${path}`, limit);
    switch (found._tag) {
      case "read":
        files.set(path, found.bytes);
        return found.bytes;
      case "missing":
        return yield* new BundleRefused({ problem: `${folder}/${path} does not exist.` });
      case "too-large":
        return yield* new BundleRefused({
          problem: `${folder}/${path} is larger than an app may be (${MAX_BOT_APP_BYTES} bytes in all).`,
        });
      case "outside":
        return yield* new BundleRefused({
          problem: `${folder}/${path} leads out of your workspace.`,
        });
      case "not-a-file":
        return yield* new BundleRefused({ problem: `${folder}/${path} is not a file.` });
      case "unreadable":
        return yield* new BundleRefused({ problem: `${folder}/${path} could not be read.` });
    }
  });

  const readText = Effect.fn("bundleApp.readText")(function* (path: string, limit: number) {
    const bytes = yield* readBytes(path, limit);
    return yield* Effect.try({
      try: () => utf8.decode(bytes),
      catch: () => new BundleRefused({ problem: `${folder}/${path} is not UTF-8 text.` }),
    });
  });

  /** A file the document names, relative to `from`'s folder, as a path of the app's folder. */
  const resolve = (from: string, reference: string) => {
    const base = from.includes("/") ? from.slice(0, from.lastIndexOf("/") + 1) : "";
    const path = folderPath(`${base}${reference}`);
    return path === null
      ? Effect.fail(
          new BundleRefused({
            problem: `${reference}, in ${folder}/${from}, is not a file of ${folder}/.`,
          }),
        )
      : Effect.succeed(path);
  };

  const remote = (reference: string, from: string) =>
    new BundleRefused({
      problem: `${folder}/${from} loads ${reference}, but an app has no network: put the file in ${folder}/ and name it by its path there.`,
    });

  const dataUri = Effect.fn("bundleApp.dataUri")(function* (from: string, reference: string) {
    if (isInline(reference)) return reference;
    if (isRemote(reference)) return yield* remote(reference, from);
    const path = yield* resolve(from, reference);
    const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
    const mime = MIME_TYPES[extension];
    if (mime === undefined) {
      return yield* new BundleRefused({
        problem: `${folder}/${path} is of a kind an app cannot embed (.${extension}).`,
      });
    }
    const bytes = yield* readBytes(path, MAX_BOT_APP_BYTES);
    return `data:${mime};base64,${Base64.encode(bytes)}`;
  });

  /** A stylesheet with each `url()` it names written into it. */
  const inlineCss = Effect.fn("bundleApp.inlineCss")(function* (css: string, from: string) {
    if (/@import\b/i.test(css)) {
      return yield* new BundleRefused({
        problem: `${folder}/${from} uses @import: link each stylesheet from index.html instead.`,
      });
    }
    let out = "";
    let last = 0;
    for (const match of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi)) {
      const reference = match[1] ?? match[2] ?? match[3] ?? "";
      out += css.slice(last, match.index) + `url("${yield* dataUri(from, reference)}")`;
      last = match.index + match[0].length;
    }
    return out + css.slice(last);
  });

  /** `index.html` with what it names from the folder written into it. */
  const inlineHtml = Effect.fn("bundleApp.inlineHtml")(function* (html: string) {
    const from = "index.html";
    let out = "";
    let last = 0;
    const pattern =
      /<script\b([^>]*)>([\s\S]*?)<\/script\s*>|<style\b([^>]*)>([\s\S]*?)<\/style\s*>|<(link|img|source|audio|video|image|use|track|embed|object|iframe|input)\b([^>]*?)(\/?)>/gi;
    for (const match of html.matchAll(pattern)) {
      out += html.slice(last, match.index);
      last = match.index + match[0].length;
      if (match[1] !== undefined) {
        const attributes = attributesOf(match[1]);
        const source = attributes.find((attribute) => attribute.name === "src");
        if (source?.value === undefined || source.value === null) {
          out += match[0];
          continue;
        }
        if (isRemote(source.value)) return yield* remote(source.value, from);
        const path = yield* resolve(from, source.value);
        const script = yield* readText(path, MAX_BOT_APP_BYTES);
        const kept = attributes.filter((attribute) => attribute.name !== "src");
        out += `<script${attributeText(kept)}>${script.replace(/<\/script/gi, "<\\/script")}</script>`;
        continue;
      }
      if (match[3] !== undefined) {
        out += `<style${match[3]}>${yield* inlineCss(match[4] ?? "", from)}</style>`;
        continue;
      }
      const tag = (match[5] ?? "").toLowerCase();
      const attributes = attributesOf(match[6] ?? "");
      if (tag === "link") {
        const rel =
          attributes.find((attribute) => attribute.name === "rel")?.value?.toLowerCase() ?? "";
        const href = attributes.find((attribute) => attribute.name === "href")?.value ?? null;
        if (href === null) {
          out += match[0];
        } else if (rel.split(/\s+/).includes("stylesheet")) {
          if (isRemote(href)) return yield* remote(href, from);
          const path = yield* resolve(from, href);
          const css = yield* inlineCss(yield* readText(path, MAX_BOT_APP_BYTES), path);
          out += `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
        } else {
          out += `<link${attributeText(
            yield* Effect.forEach(attributes, (attribute) =>
              attribute.name === "href" && attribute.value !== null
                ? Effect.map(dataUri(from, attribute.value), (value) => ({ ...attribute, value }))
                : Effect.succeed(attribute),
            ),
          )}${match[7] ?? ""}>`;
        }
        continue;
      }
      const rewritten = yield* Effect.forEach(attributes, (attribute) => {
        if (attribute.value === null) return Effect.succeed(attribute);
        if (attribute.name === "srcset") {
          return Effect.fail(
            new BundleRefused({
              problem: `${folder}/${from} uses srcset: name one image with src instead.`,
            }),
          );
        }
        if (["src", "href", "xlink:href", "poster", "data"].includes(attribute.name)) {
          return Effect.map(dataUri(from, attribute.value), (value) => ({ ...attribute, value }));
        }
        if (attribute.name === "style") {
          return Effect.map(inlineCss(attribute.value, from), (value) => ({ ...attribute, value }));
        }
        return Effect.succeed(attribute);
      });
      out += `<${match[5]}${attributeText(rewritten)}${match[7] ?? ""}>`;
    }
    return out + html.slice(last);
  });

  return Effect.gen(function* () {
    const manifestText = yield* readText("app.json", MAX_MANIFEST_BYTES);
    const manifest = yield* decodeManifest(manifestText).pipe(
      Effect.mapError(
        (error) =>
          new BundleRefused({
            problem: `${folder}/app.json is not a manifest an app takes: ${error.message}`,
          }),
      ),
    );
    const problems = manifestProblems(manifest);
    if (problems.length > 0) {
      return yield* new BundleRefused({ problem: `${folder}/app.json: ${problems.join("; ")}.` });
    }
    const html = yield* inlineHtml(yield* readText("index.html", MAX_BOT_APP_BYTES));
    if (!isHtml(html)) {
      return yield* new BundleRefused({
        problem: `${folder}/, with every file it names, comes to more than an app may be (${MAX_BOT_APP_BYTES} bytes), or index.html is empty.`,
      });
    }
    return { _tag: "bundled", manifest, html, files: [...files.keys()] } satisfies Bundled;
  }).pipe(
    Effect.catchTag("BundleRefused", (refused) =>
      Effect.succeed({ _tag: "refused", problem: refused.problem } satisfies Bundled),
    ),
  );
};
