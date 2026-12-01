// SPDX-License-Identifier: AGPL-3.0-or-later
import { MAX_ATTACHMENT_NAME_LENGTH } from "@j3-bots/contracts";

// The names of files the desktop's browser saves: a bot's downloads, which
// the server takes, and the person's, which land in their downloads folder.

const FALLBACK = "download";

/**
 * A name a site gave a file, made safe to save and to send: no folder in
 * it, no control characters, no leading dots, and no longer than an
 * attachment's name may be, keeping its extension.
 */
export const savedName = (given: string): string => {
  const flat = given
    .replace(/[\\/]/g, "_")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/^[.\s]+/, "")
    .trim();
  if (flat === "") return FALLBACK;
  if (flat.length <= MAX_ATTACHMENT_NAME_LENGTH) return flat;
  const dot = flat.lastIndexOf(".");
  const extension = dot > 0 && flat.length - dot <= 16 ? flat.slice(dot) : "";
  return `${flat.slice(0, MAX_ATTACHMENT_NAME_LENGTH - extension.length)}${extension}`;
};

/**
 * `name`, or `name (2)`, `name (3)`… before its extension: the first that
 * `taken` says is free, as a browser names a second download of a file.
 */
export const freeName = (name: string, taken: (candidate: string) => boolean): string => {
  if (!taken(name)) return name;
  const dot = name.lastIndexOf(".");
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let count = 2; ; count += 1) {
    const candidate = `${stem} (${count})${extension}`;
    if (!taken(candidate)) return candidate;
  }
};

/** The types Chromium saves as a page, with its files beside it, rather than as the file it is. */
const PAGE_TYPES = new Set(["text/html", "application/xhtml+xml"]);

/** Extensions by type, for a file whose address names none. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  "application/pdf": "pdf",
  "text/plain": "txt",
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
};

/**
 * How Save page as saves a page of `contentType` at `url`, as Chrome does: an
 * HTML page as a page, and anything else, as a PDF or a picture, as the file
 * it is, with its address's extension, or its type's.
 */
export const savedAs = (
  contentType: string,
  url: string,
): { readonly _tag: "page" } | { readonly _tag: "file"; readonly extension: string } => {
  const type = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (type === "" || PAGE_TYPES.has(type)) return { _tag: "page" };
  const named = /\.([a-z0-9]{1,8})$/i.exec(URL.parse(url)?.pathname ?? "")?.[1]?.toLowerCase();
  const subtype = /^[a-z]+\/([a-z0-9]{1,8})$/.exec(type)?.[1];
  return { _tag: "file", extension: named ?? EXTENSIONS[type] ?? subtype ?? "bin" };
};
