// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BotId,
  type BrowserHelpEntry,
  BrowserTabRef,
  EntryId,
  EntryOrder,
  type QuestionEntry,
} from "@j3-bots/contracts";
import { describe, expect, it } from "vite-plus/test";
import { at, context } from "../../test/fixtures.ts";
import { resolvedLine } from "./resolved.ts";

const ptBR = context("2026-11-20T15:00:00Z", "pt-BR", {}).i18n;
const card = {
  id: EntryId.make("card"),
  order: EntryOrder.make(1),
  author: { _tag: "bot", botId: BotId.make("scout") },
  createdAt: at("2026-11-20T14:00:00Z"),
} as const;

describe("resolvedLine", () => {
  const help = (status: BrowserHelpEntry["status"]): BrowserHelpEntry => ({
    ...card,
    _tag: "browser-help",
    reason: "login",
    note: "Sign in to the timesheet",
    site: "ponto.example.com",
    tab: BrowserTabRef.make("tab-1"),
    status,
  });

  it("says what came of a browser help, by why it was asked, beside the site", () => {
    expect(resolvedLine(help({ _tag: "pending" }), ptBR)).toBeNull();
    expect(resolvedLine(help({ _tag: "done" }), ptBR)).toEqual({
      text: "Entrou na conta",
      detail: "ponto.example.com",
      mark: "done",
    });
    expect(resolvedLine(help({ _tag: "expired", cause: "tab-closed" }), ptBR)).toEqual({
      text: "A página fechou antes",
      detail: "ponto.example.com",
      mark: "not-done",
    });
  });

  it("gives the answer to a question of one, by its options and the words written", () => {
    const question = (answers: QuestionEntry["status"]): QuestionEntry => ({
      ...card,
      _tag: "question",
      origin: "ask",
      questions: [
        {
          id: "when",
          prompt: "When should I file it?",
          acceptsText: true,
          multiple: true,
          options: [
            { id: "today", label: "Hoje", description: null, style: "default" },
            { id: "friday", label: "Sexta", description: null, style: "default" },
          ],
        },
      ],
      status: answers,
    });
    const answered = question({
      _tag: "answered",
      answers: { when: { optionIds: ["today", "friday"], text: "antes das 18h" } },
    });
    expect(resolvedLine(answered, ptBR)).toEqual({
      text: "Você respondeu",
      detail: "Hoje, Sexta e antes das 18h",
      mark: "done",
    });
    expect(resolvedLine(question({ _tag: "dismissed" }), ptBR)?.mark).toBe("not-done");
  });
});
