// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { type Secret, SecretId, SecretName, SiteOrigin } from "@j3-bots/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { loginRows } from "./logins";

const login = (id: string, name: string): Secret => ({
  id: SecretId.make(id),
  name: SecretName.make(name),
  kind: { _tag: "login", origins: [SiteOrigin.make("https://shop.example.test")], hasTotp: false },
  access: { _tag: "bots", botIds: [] },
  forYou: true,
  createdAt: DateTime.makeUnsafe(0),
  updatedAt: DateTime.makeUnsafe(0),
  lastUse: null,
  lastReveal: null,
});

const work = login("sec_work000000000000", "shop-work");
const home = login("sec_home000000000000", "shop-home");
const code = login("sec_code000000000000", "shop-code");

describe("the key's rows", () => {
  it("name each login by its account, by its name when it has none or none was read", () => {
    const accounts = new Map([
      [work.id, "ana@work.example.test"],
      [code.id, ""],
    ]);
    expect(loginRows([work, code, home], accounts)).toEqual([
      { id: work.id, label: "ana@work.example.test", aside: null },
      { id: code.id, label: "shop-code", aside: null },
      { id: home.id, label: "shop-home", aside: null },
    ]);
    expect(loginRows([work], null)).toEqual([{ id: work.id, label: "shop-work", aside: null }]);
  });

  it("tell two logins of one account apart by their names", () => {
    const accounts = new Map([
      [work.id, "ana@example.test"],
      [home.id, "ana@example.test"],
    ]);
    expect(loginRows([work, home], accounts)).toEqual([
      { id: work.id, label: "ana@example.test", aside: "shop-work" },
      { id: home.id, label: "ana@example.test", aside: "shop-home" },
    ]);
  });
});
