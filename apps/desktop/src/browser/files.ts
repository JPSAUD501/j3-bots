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

/**
 * The types of file each system runs as a program, an installer or a script
 * when the person opens one, which the browser warns about before it keeps
 * one, as Chrome does: its programs, installers, disk images, shortcuts and
 * scripts, and Java archives everywhere.
 */
const RUNNABLE: Readonly<Record<"win32" | "darwin" | "linux", ReadonlySet<string>>> = {
  win32: new Set([
    "exe",
    "com",
    "scr",
    "pif",
    "bat",
    "cmd",
    "msi",
    "msp",
    "msix",
    "msixbundle",
    "appx",
    "appxbundle",
    "appinstaller",
    "application",
    "cpl",
    "hta",
    "js",
    "jse",
    "vbs",
    "vbe",
    "wsf",
    "wsh",
    "ps1",
    "psm1",
    "reg",
    "lnk",
    "inf",
    "scf",
    "chm",
    "msc",
    "gadget",
    "jar",
  ]),
  darwin: new Set([
    "app",
    "pkg",
    "mpkg",
    "dmg",
    "command",
    "tool",
    "terminal",
    "workflow",
    "action",
    "scpt",
    "applescript",
    "sh",
    "jar",
  ]),
  linux: new Set([
    "sh",
    "bash",
    "csh",
    "ksh",
    "zsh",
    "run",
    "bin",
    "appimage",
    "deb",
    "rpm",
    "desktop",
    "flatpakref",
    "snap",
    "jar",
  ]),
};

/** Whether a file named `name` runs as a program on `platform` when opened, by its last extension. */
export const runnableFile = (name: string, platform: NodeJS.Platform): boolean => {
  const types = platform === "win32" || platform === "darwin" ? RUNNABLE[platform] : RUNNABLE.linux;
  const extension = /\.([^./\\]+)[.\s]*$/.exec(name)?.[1]?.toLowerCase();
  return extension !== undefined && types.has(extension);
};

/** The addresses a page may download over plain HTTP from without a warning: the computer's own. */
const LOOPBACK = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/**
 * Whether a file from `file`, downloaded by the page at `page`, came over a
 * connection the page's own was not: plain HTTP to a page that came over
 * HTTPS, as Chrome blocks an insecure download. The computer's own addresses
 * are secure as Chromium counts them.
 */
export const insecureDownload = (page: string, file: string): boolean => {
  const from = URL.parse(page);
  const to = URL.parse(file);
  return (
    from?.protocol === "https:" &&
    to?.protocol === "http:" &&
    !LOOPBACK.test(to.hostname) &&
    !to.hostname.toLowerCase().endsWith(".localhost")
  );
};
