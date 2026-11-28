// SPDX-License-Identifier: AGPL-3.0-or-later
import { SiteOrigin } from "@j3-bots/contracts";
import * as Redacted from "effect/Redacted";
import { describe, expect, it } from "vite-plus/test";
import { csvRows, type FileLogin, loginSecrets, passwordsFile } from "./passwords";

const shown = (file: ReturnType<typeof passwordsFile>) =>
  file._tag === "logins"
    ? {
        logins: file.logins.map((login) => [
          login.origin,
          login.username,
          Redacted.value(login.password),
        ]),
        skipped: file.skipped,
      }
    : file;

describe("csvRows", () => {
  it("reads quoted fields with commas, quotes and line breaks in them", () => {
    expect(csvRows('﻿a,"b, c","say ""hi""","two\r\nlines"\r\n\r\nx,,z\n')).toEqual([
      ["a", "b, c", 'say "hi"', "two\r\nlines"],
      ["x", "", "z"],
    ]);
  });
});

describe("passwordsFile", () => {
  it("takes the logins Chrome exports, only for web addresses", () => {
    const file = [
      "name,url,username,password,note",
      "example.com,https://www.example.com/login,ana@example.com,first secret,",
      "app,android://abc@com.example.app/,ana,app secret,",
      "no password,https://shop.example.org/,ana,,",
      'example.org,http://intranet.example.org:8080/,"ana, admin","with ""quotes""",note',
    ].join("\n");
    expect(shown(passwordsFile(file))).toEqual({
      logins: [
        ["https://www.example.com", "ana@example.com", "first secret"],
        ["http://intranet.example.org:8080", "ana, admin", 'with "quotes"'],
      ],
      skipped: 2,
    });
  });

  it("takes Firefox's columns, keeping the last row for a site and user name", () => {
    const file = [
      '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated"',
      '"https://mail.example.net","bea","old","","https://mail.example.net","{1}","1"',
      '"chrome://FirefoxAccounts","bea","sync","Firefox Accounts credentials","","{2}","2"',
      '"https://mail.example.net","bea","new","","https://mail.example.net","{3}","3"',
    ].join("\r\n");
    expect(shown(passwordsFile(file))).toEqual({
      logins: [["https://mail.example.net", "bea", "new"]],
      skipped: 2,
    });
  });

  it("refuses a file with no column for the site or the password", () => {
    expect(passwordsFile("title,notes\nshopping,eggs")).toEqual({ _tag: "not-passwords" });
    expect(passwordsFile("")).toEqual({ _tag: "not-passwords" });
  });
});

describe("loginSecrets", () => {
  const login = (origin: string, username: string, password = "a secret"): FileLogin => ({
    origin: SiteOrigin.make(origin),
    username,
    password: Redacted.make(password),
  });

  it("names each login after its site and user, apart from the names taken, for no bot", () => {
    const secrets = loginSecrets(
      [
        login("https://www.example.com", "Ana.Silva@example.com"),
        login("https://www.example.com", "ana.silva"),
        login("https://example.org", ""),
      ],
      ["example-com-ana-silva"],
    );
    expect(secrets.map(({ secret }) => secret?.name)).toEqual([
      "example-com-ana-silva-2",
      "example-com-ana-silva-3",
      "example-org",
    ]);
    for (const { secret } of secrets) expect(secret?.access).toEqual({ _tag: "bots", botIds: [] });
  });

  it("leaves out a login whose password the secrets do not take", () => {
    const [too] = loginSecrets([login("https://example.com", "ana", "x".repeat(20_000))], []);
    expect(too?.secret).toBeNull();
  });
});
