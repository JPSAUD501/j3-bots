// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { answerIn } from "./answer.ts";

it.each([
  ["Sim.", "yes"],
  ["Pode excluir, por favor", "yes"],
  ["Claro que sim", "yes"],
  ["Isso, pode ir", "yes"],
  // The mark of what came before the question.
  ["? Sim", "yes"],
  ["Não.", "no"],
  ["não pode não", "no"],
  ["Não, cancela", "no"],
  // A no and a yes, or a yes to something else.
  ["Não, pode excluir", null],
  ["Sim, mas a Maria", null],
  ["Pode excluir a Maria", null],
  ["por favor", null],
  // Asked back.
  ["Pode excluir?", null],
  ["É isso mesmo", null],
] as const)("takes %s for %s", (said, answer) => {
  const question = "Excluo o João da lista?";
  assert.strictEqual(answerIn(said, { language: "pt-BR", question }), answer);
});

it.each([
  ["Yes, go ahead", "yes"],
  ["Yes, delete it please", "yes"],
  ["No, don't do that", "no"],
  ["Yes but the other one", null],
  ["I can't do that", "no"],
  ["Is that right", null],
] as const)("takes %s for %s", (said, answer) => {
  const question = "Delete this file?";
  assert.strictEqual(answerIn(said, { language: "en", question }), answer);
});

it("leaves to the model an agreement in the words of a no", () => {
  const about = { language: "pt-BR", question: "Cancelo a assinatura?" } as const;
  assert.isNull(answerIn("Pode cancelar", about));
  assert.strictEqual(answerIn("Não cancela", about), "no");
});

it("takes only what says it is done for the step left to them", () => {
  const about = { language: "pt-BR", question: null } as const;
  assert.strictEqual(answerIn("Pronto, já fiz", about), "yes");
  assert.isNull(answerIn("não", about));
  assert.isNull(answerIn("pode fazer você", about));
});
