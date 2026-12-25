// SPDX-License-Identifier: AGPL-3.0-or-later
import { type Language, Settings } from "@j3-bots/contracts";
import { createI18n } from "@j3-bots/i18n";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { androidSettings, type AndroidSettingsContext } from "./android.ts";
import { offeredPages, offeredSettings, type SettingsContext } from "./define.ts";
import { searchSettings, settingsEntries } from "./search.ts";
import { settingsTerms } from "./terms/index.ts";
import { type WebAbility, webSettings, type WebSettingsContext } from "./web.ts";

/** What a server older than every optional setting answers. */
const old = Schema.decodeSync(Settings)({
  operatorName: null,
  timeZone: "UTC",
  budgets: { hops: 4, fanOut: 2, concurrentTurns: 2 },
  notifications: { enabled: true, previews: true },
});

const current: Settings = {
  ...old,
  suggestReplies: true,
  telemetry: { enabled: true, heldOff: false },
  providerCheckMinutes: 5,
  idleCompaction: "on-return",
  backgroundCompaction: true,
  screenProvider: null,
  automaticUpdates: true,
  passwordLeakDetection: true,
};

const facing = {
  old: {
    settings: old,
    engine: null,
    telegram: false,
    voice: false,
    siteList: false,
    serverUpdate: null,
    diagnostics: false,
    whatsNew: true,
  },
  current: {
    settings: current,
    engine: null,
    telegram: true,
    voice: true,
    siteList: true,
    serverUpdate: { able: true },
    diagnostics: true,
    whatsNew: true,
  },
} satisfies Record<string, SettingsContext>;

const noAbility = {
  quickAccessShortcut: false,
  windowReading: false,
  screenShortcut: false,
  computerForBots: false,
  tailscale: false,
  appUpdate: false,
  appAutomaticUpdates: false,
  updateChannel: false,
  endpoint: false,
  passwordCheckup: false,
  browserImport: false,
  chromeLink: false,
  browserSearch: false,
  browserHome: false,
  browserStartup: false,
  browserSpelling: false,
  browserDownloads: false,
  browserExtensions: false,
  siteSettings: false,
  secureDns: false,
} as const satisfies WebSettingsContext["can"];

const can = (...abilities: ReadonlyArray<WebAbility>): WebSettingsContext["can"] => ({
  ...noAbility,
  ...Object.fromEntries(abilities.map((ability) => [ability, true])),
});

const web = (context: WebSettingsContext) => {
  const offered = offeredSettings(webSettings, context);
  return { offered, pages: offeredPages(offered) };
};

/** What `offered` has and `other` does not. */
const only = (offered: ReadonlyMap<string, unknown>, other: ReadonlyMap<string, unknown>) =>
  [...offered.keys()].filter((id) => !other.has(id));

describe("what Settings offers", () => {
  it("in a browser, holds nothing of a computer, nor what an older server lacks", () => {
    const { offered, pages } = web({ ...facing.old, desktop: null, can: can() });
    expect(pages).toEqual([
      ["general", "appearance", "notifications"],
      ["accounts", "usage", "connectors", "secrets", "browser"],
      ["devices", "about"],
    ]);
    expect(offered.has("suggestReplies")).toBe(false);
    expect(offered.has("usageData")).toBe(false);
    expect(offered.has("signOut")).toBe(true);
  });

  it("in the desktop app, tells the bots that run here from those on a server", () => {
    const shared = can("quickAccessShortcut", "windowReading", "screenShortcut", "appUpdate");
    const here = web({
      ...facing.current,
      serverUpdate: null,
      desktop: "here",
      can: { ...shared, endpoint: true },
    });
    const server = web({
      ...facing.current,
      desktop: "server",
      can: { ...shared, computerForBots: true },
    });
    const everyPage = [
      ["general", "appearance", "notifications", "voice", "computer"],
      ["accounts", "usage", "connectors", "secrets", "browser"],
      ["devices", "telegram", "where", "about"],
    ];
    expect(here.pages).toEqual(everyPage);
    expect(server.pages).toEqual(everyPage);
    // Each side's own, which the other does not offer.
    expect(only(here.offered, server.offered)).toEqual([
      "startWithSystem",
      "endpoint",
      "phoneAccess",
      "botsHere",
      "moveBots",
      "stopUsingComputer",
    ]);
    expect(only(server.offered, here.offered)).toEqual([
      "serverVersion",
      "automaticUpdates",
      "computerForBots",
      "botsOnServer",
      "changeServer",
      "signOut",
    ]);
  });

  it("offers what a notification says only while there are notifications", () => {
    const silent = { ...current, notifications: { enabled: false, previews: true } };
    const { offered } = web({ ...facing.current, settings: silent, desktop: null, can: can() });
    expect(offered.has("notifications")).toBe(true);
    expect(offered.has("notificationText")).toBe(false);
  });

  const onAndroid: AndroidSettingsContext = {
    ...facing.current,
    phoneLink: { on: true },
    phoneDictates: true,
    appAutomaticUpdates: true,
    updateChannel: true,
  };

  it("on Android, has the phone's page, and the server with the devices", () => {
    expect(offeredPages(offeredSettings(androidSettings, onAndroid))).toEqual([
      ["general", "appearance", "notifications", "voice", "phone"],
      ["accounts", "usage", "connectors", "secrets", "browser"],
      ["devices", "telegram", "about"],
    ]);
  });

  it("on Android, offers of dictation and of the phone only what their pages show", () => {
    const facingOld = offeredSettings(androidSettings, {
      ...onAndroid,
      ...facing.old,
      phoneLink: { on: false },
    });
    const offered = offeredSettings(androidSettings, onAndroid);
    expect(only(offered, facingOld)).toEqual(
      expect.arrayContaining(["voiceService", "voiceWords", "phoneAbilities", "siteData"]),
    );
    expect(only(facingOld, offered)).toEqual(["phoneDictation"]);
  });
});

describe("the search of Settings", () => {
  const inBrowser: WebSettingsContext = { ...facing.current, desktop: null, can: can() };
  const inApp: WebSettingsContext = {
    ...facing.current,
    desktop: "here",
    can: can(
      "passwordCheckup",
      "browserImport",
      "browserSearch",
      "browserStartup",
      "browserHome",
      "browserDownloads",
      "browserSpelling",
      "siteSettings",
      "secureDns",
    ),
  };
  const find = (query: string, context = inApp, language: Language = "pt-BR") => {
    const terms = settingsTerms[language];
    const { offered } = web(context);
    const entries = settingsEntries(webSettings, offered, terms, createI18n(language));
    return searchSettings(entries, query, terms).map(({ title, within }) =>
      within === null ? title : `${within}: ${title}`,
    );
  };

  it.each([
    // Without its accents, and the page before what is on it.
    ["notificacao", "Notificações"],
    ["tema escuro", "Aparência: Claro ou escuro"],
    ["iniciar com o pc", "Este computador: Iniciar com o sistema"],
    ["dns", "Navegador › Privacidade e segurança: Usar DNS seguro"],
    ["senha vazada", "Senhas e segredos: Verificação de senhas"],
    ["downloads", "Navegador: Downloads"],
    // The name a page had.
    ["provedores", "Contas de IA"],
    // What the person wants to do with it, in a sentence of their own.
    ["mudar meu nome", "Geral: Como os bots chamam você"],
    ["como eu mudo o tema", "Aparência: Tema"],
    // The verb counts where a setting has it.
    ["desligar notificações", "Notificações: Receber notificações"],
    // The English people use, which is not a slip of "você".
    ["voice", "Voz"],
    // A letter wrong, which nothing else is named as.
    ["notifcações", "Notificações"],
    ["segruo", "Navegador › Privacidade e segurança: Usar DNS seguro"],
    // A word itself before one it begins, as "correções", and one that ends another way.
    ["mudar a cor", "Aparência"],
    ["desligar o som", "Notificações"],
    // The app is all of these: the word does not choose the one that mentions it.
    ["idioma do app", "Geral: Idioma"],
    // What anything here is says nothing of which one, though one setting is named with it.
    ["configurações de notificações", "Notificações"],
    // The very name of a page before a setting whose name only ends another way.
    ["idiomas", "Navegador: Idiomas"],
    // One part of it is what people call the page, the other the setting's own name.
    ["língua do ditado", "Voz: Idioma"],
    // What it asks to do begins a word elsewhere, as "versão".
    ["ver uso", "Uso"],
    // A verb nobody listed.
    ["guardar senha", "Senhas e segredos"],
  ])("finds what %j is about first", (query, first) => {
    expect(find(query)[0]).toBe(first);
  });

  it("puts a word as it was typed before one that ends another way", () => {
    // The accounts have the "log" of "log in".
    expect(find("logs", inApp, "en")[0]).toBe("About: Download diagnostics");
  });

  it("looks only at how words begin", () => {
    expect(find("ia")).toContain("Contas de IA");
    expect(find("ia")).not.toContain("Aparência");
  });

  it("does not take one word for another", () => {
    expect(find("fonte")).toEqual([]);
    expect(find("clima")).toEqual([]);
    // Nor finds something for one word in three, or for a guess at both of two.
    expect(find("previsão do tempo no navegador")).toEqual([]);
    expect(find("tocar música")).toEqual([]);
  });

  it("finds a setting where this client has it, and only what it offers", () => {
    expect(find("cookies", inApp, "en")).toContain(
      "Browser › Privacy and security: Sites that keep data",
    );
    expect(find("cookies", inBrowser, "en")).toContain("Browser: Sites that keep data");
    expect(find("secure dns", inBrowser, "en")).toEqual([]);
  });
});
