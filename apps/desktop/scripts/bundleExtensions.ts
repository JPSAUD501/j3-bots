// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalFetch:off -- a build step run with node, outside the app.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { BUNDLED_EXTENSIONS, installExtensionArchive } from "@j3-bots/browser/extensions";
import * as Effect from "effect/Effect";

// The extensions that come with the app (decision 0129), made ready for it:
// each pinned archive is downloaded into `.cache/extensions/`, checked whole
// against its pinned size and SHA-256, and installed into
// `bundled-extensions/<id>/`, where the app loads it in development and
// electron-builder takes it from (`extraResources`). One installed at its
// pinned version already is left as it is, and a cached archive is checked
// again before it is used.

const root = NodePath.join(import.meta.dirname, "..");
const cache = NodePath.join(root, ".cache", "extensions");
const bundled = NodePath.join(root, "bundled-extensions");

/** The notice of the extensions, beside them: what each is, its licence, its source and the one change made to it. */
const NOTICE = "NOTICE";

const sha256 = (bytes: Uint8Array) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

const installedVersion = (folder: string): string | null => {
  try {
    const manifest: unknown = JSON.parse(
      NodeFS.readFileSync(NodePath.join(folder, "manifest.json"), "utf8"),
    );
    return typeof manifest === "object" &&
      manifest !== null &&
      "version" in manifest &&
      typeof manifest.version === "string"
      ? manifest.version
      : null;
  } catch {
    return null;
  }
};

NodeFS.mkdirSync(cache, { recursive: true });
NodeFS.mkdirSync(bundled, { recursive: true });
const wanted = new Set<string>([NOTICE, ...BUNDLED_EXTENSIONS.map((extension) => extension.id)]);
for (const entry of NodeFS.readdirSync(bundled)) {
  if (!wanted.has(entry)) NodeFS.rmSync(NodePath.join(bundled, entry), { recursive: true });
}

for (const extension of BUNDLED_EXTENSIONS) {
  const into = NodePath.join(bundled, extension.id);
  if (installedVersion(into) === extension.version) continue;
  const archive = NodePath.join(cache, `${extension.archive.sha256}.zip`);
  const pinned = (bytes: Uint8Array) =>
    bytes.length === extension.archive.size && sha256(bytes) === extension.archive.sha256;
  if (!NodeFS.existsSync(archive) || !pinned(NodeFS.readFileSync(archive))) {
    console.log(`Downloading ${extension.name} ${extension.version}`);
    const response = await fetch(extension.archive.url);
    if (!response.ok) throw new Error(`${extension.archive.url} answered ${response.status}.`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!pinned(bytes)) {
      throw new Error(
        `${extension.name} ${extension.version} is not the pinned archive: ${bytes.length} bytes, SHA-256 ${sha256(bytes)}.`,
      );
    }
    NodeFS.writeFileSync(archive, bytes);
  }
  await Effect.runPromise(
    installExtensionArchive({ archive, into, id: extension.id, key: extension.key }).pipe(
      Effect.provide(NodeServices.layer),
    ),
  );
  console.log(`${extension.name} ${extension.version} is in ${NodePath.relative(root, into)}`);
}

NodeFS.writeFileSync(
  NodePath.join(bundled, NOTICE),
  [
    "The extensions that come with J3 Bots' browser (decision 0129 in the J3 Bots",
    "repository), each in the folder named by its id. Each is a separate program,",
    "under its own licence, whose text is in its folder.",
    "",
    ...BUNDLED_EXTENSIONS.flatMap((extension) => [
      `${extension.name} ${extension.version}, in ${extension.id}/`,
      `  License: ${extension.license}, in ${extension.id}/LICENSE.txt`,
      `  Its source: ${extension.source.release.repository}, tag ${extension.source.release.tag}`,
      `    (commit ${extension.source.release.commit}), which builds it, and`,
      `    ${extension.source.code.repository} at commit ${extension.source.code.commit},`,
      "    which that commit pins.",
      `  Downloaded from: ${extension.archive.url}`,
      `  SHA-256 of that archive: ${extension.archive.sha256}`,
      `  Changed by J3 Bots, since ${extension.changedOn}: its manifest.json has a "key" field added, the`,
      "  Chrome Web Store's public key for it, so the browser gives it the same",
      "  id as the store's. Nothing else in it is changed.",
      "",
    ]),
  ].join("\n"),
);
