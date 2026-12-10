// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { createI18n } from "./catalogs.ts";
import { i18nOf, resolveLocale } from "./i18n.ts";

describe("createI18n", () => {
  it("fills placeholders, formatting numbers for the language", () => {
    expect(createI18n("en").t("roster.noMatch", { query: "Scout" })).toBe(
      "Nothing matches “Scout”",
    );
    expect(createI18n("en").plural("schedule.everyMinutes", 1234)).toBe("Every 1,234 minutes");
    expect(createI18n("pt-BR").plural("schedule.everyMinutes", 1234)).toBe("A cada 1.234 minutos");
  });

  it("splits a sentence around a value drawn apart from it, keeping its no-break spaces", () => {
    const lastRun = { drawn: "apart" };
    expect(createI18n("en").pluralParts("routine.lastRunWithCount", 1, { lastRun })).toEqual([
      lastRun,
      "\u00a0·\u00a01\u00a0run",
    ]);
    expect(createI18n("pt-BR").pluralParts("routine.lastRunWithCount", 1234, { lastRun })).toEqual([
      lastRun,
      "\u00a0·\u00a01.234\u00a0execuções",
    ]);
  });

  it("chooses the plural sentence by the language's rules", () => {
    const en = createI18n("en");
    expect(en.plural("plan.after", 1)).toBe("1 more step");
    expect(en.plural("plan.after", 0)).toBe("0 more steps");
    const pt = createI18n("pt-BR");
    expect(pt.plural("plan.after", 1)).toBe("mais 1 passo");
    expect(pt.plural("plan.after", 3)).toBe("mais 3 passos");
  });

  it("fills the other placeholders of a plural sentence", () => {
    expect(createI18n("en").plural("schedule.everyMinutes", 15)).toBe("Every 15 minutes");
    expect(createI18n("en").plural("schedule.everyMinutes", 1)).toBe("Every minute");
  });
});

describe("i18nOf", () => {
  it("names a sentence its part of a catalog lacks when it is read", () => {
    const part = i18nOf("en", { "roster.empty": "No bots yet." });
    expect(part.t("roster.empty")).toBe("No bots yet.");
    expect(() => part.t("roster.label")).toThrow("Missing message: roster.label");
    expect(() => part.plural("plan.after", 2)).toThrow("Missing message: plan.after.other");
  });
});

describe("resolveLocale", () => {
  it("takes the first preferred language J3 Bots has", () => {
    expect(resolveLocale(["fr-FR", "pt-br", "en"])).toBe("pt-BR");
    expect(resolveLocale(["en-GB", "pt-BR"])).toBe("en");
  });

  it("falls back from a region it lacks to the same language", () => {
    expect(resolveLocale(["pt-PT"])).toBe("pt-BR");
  });

  it("uses English when nothing matches", () => {
    expect(resolveLocale(["de", "ja"])).toBe("en");
    expect(resolveLocale([])).toBe("en");
  });
});
