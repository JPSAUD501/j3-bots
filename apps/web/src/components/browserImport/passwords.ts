// SPDX-License-Identifier: AGPL-3.0-or-later
import type { NewSecret } from "@j3-bots/client-runtime";
import {
  MAX_SECRET_NAME_LENGTH,
  type SecretAccess,
  SecretDraft,
  SecretName,
  type SiteOrigin,
  siteOriginOf,
} from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

// Saved passwords another browser exported to a CSV file (Chrome, Edge,
// Brave and Firefox each have "Export passwords"; Safari too), as logins the
// person saves to their secrets. J3 Bots never reads another browser's
// password store: the person exports the file themselves, and picks it here.
// The values are redacted as each row is read, and go only to the server.

/** The largest file read: a few thousand logins fit in far less. */
export const MAX_PASSWORDS_FILE = 5_000_000;

/** The most logins one file brings in. */
export const MAX_IMPORTED_LOGINS = 2_000;

/** A login of the file, for the site it was saved on. */
export interface FileLogin {
  readonly origin: SiteOrigin;
  readonly username: string;
  readonly password: Redacted.Redacted<string>;
}

export type PasswordsFile =
  | {
      readonly _tag: "logins";
      readonly logins: ReadonlyArray<FileLogin>;
      /** Rows left out: an app's login, a site with no web address, a row with no password. */
      readonly skipped: number;
    }
  /** The file is not a browser's passwords: it has no column for the site and the password. */
  | { readonly _tag: "not-passwords" };

/** The rows of a CSV text (RFC 4180): fields apart by commas, quoted when they hold one. */
export const csvRows = (text: string): ReadonlyArray<ReadonlyArray<string>> => {
  const rows: Array<Array<string>> = [];
  let row: Array<string> = [];
  let field = "";
  let quoted = false;
  const body = text.startsWith("﻿") ? text.slice(1) : text;
  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (quoted) {
      if (char === '"' && body[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === "") quoted = true;
    else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && body[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += char;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell !== ""));
};

/**
 * Each browser's names for the columns: Chrome, Edge and Brave write `url`,
 * `username` and `password`, as Firefox does; Safari capitalises them.
 */
const COLUMNS = {
  url: ["url", "login_uri", "website"],
  username: ["username", "login_username", "login"],
  password: ["password", "login_password"],
} as const;

const columnOf = (header: ReadonlyArray<string>, names: ReadonlyArray<string>) =>
  header.findIndex((cell) => names.includes(cell.trim().toLowerCase()));

/** The logins `text`, a passwords file, holds, each once per site and user name: the last row wins. */
export const passwordsFile = (text: string): PasswordsFile => {
  const [header, ...rows] = csvRows(text);
  if (header === undefined) return { _tag: "not-passwords" };
  const url = columnOf(header, COLUMNS.url);
  const username = columnOf(header, COLUMNS.username);
  const password = columnOf(header, COLUMNS.password);
  if (url === -1 || password === -1) return { _tag: "not-passwords" };
  const logins = new Map<string, FileLogin>();
  let skipped = 0;
  for (const row of rows) {
    const address = row[url]?.trim() ?? "";
    const secret = row[password] ?? "";
    // Only a web address: never an app's login (`android://`), nor a browser's own page.
    const origin = /^https?:\/\//i.test(address) ? siteOriginOf(address) : Option.none();
    if (Option.isNone(origin) || secret === "" || logins.size >= MAX_IMPORTED_LOGINS) {
      skipped++;
      continue;
    }
    const user = username === -1 ? "" : (row[username] ?? "");
    const key = `${origin.value}\n${user}`;
    if (logins.has(key)) skipped++;
    logins.set(key, { origin: origin.value, username: user, password: Redacted.make(secret) });
  }
  return { _tag: "logins", logins: [...logins.values()], skipped };
};

const decodeName = Schema.decodeUnknownOption(SecretName);
const decodeDraft = Schema.decodeUnknownOption(SecretDraft);

/** What of `text` a secret's name takes: lowercase letters, digits and dashes. */
const slug = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** A name for `login` that no secret has yet: its site, then its user name, as far as they fit. */
export const loginName = (login: FileLogin, taken: ReadonlySet<string>): SecretName | null => {
  const host = new URL(login.origin).hostname.replace(/^www\./, "");
  const base = [slug(host), slug(login.username.split("@")[0] ?? "")]
    .filter((part) => part !== "")
    .join("-")
    .slice(0, MAX_SECRET_NAME_LENGTH - 4)
    .replace(/-+$/, "");
  for (let n = 1; n < 1_000; n++) {
    const name = decodeName(n === 1 ? base : `${base}-${n}`);
    if (Option.isSome(name) && !taken.has(name.value)) return name.value;
  }
  return null;
};

/** No bot may use a login brought in until the person allows one, login by login. */
export const NO_BOT: SecretAccess = { _tag: "bots", botIds: [] };

/**
 * The secrets `logins` are saved as, each under a name no secret has: none
 * for a login whose values the contract does not take (too long).
 */
export const loginSecrets = (
  logins: ReadonlyArray<FileLogin>,
  takenNames: ReadonlyArray<string>,
): ReadonlyArray<{ readonly login: FileLogin; readonly secret: NewSecret | null }> => {
  const taken = new Set(takenNames);
  return logins.map((login) => {
    const name = loginName(login, taken);
    const draft = decodeDraft({
      _tag: "login",
      origins: [login.origin],
      username: Redacted.make(login.username),
      password: login.password,
      totp: null,
    });
    if (name === null || Option.isNone(draft)) return { login, secret: null };
    taken.add(name);
    return { login, secret: { name, draft: draft.value, access: NO_BOT } };
  });
};
