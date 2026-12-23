// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import type { Language, ScreenNames } from "@j3-bots/contracts";
import { pressIn } from "./press.ts";

const names: ScreenNames = [
  "Pedidos",
  "Pedidos pendentes",
  "Novo pedido",
  "Clientes",
  "Menu",
  "Excluir cliente",
  "Filtrar",
  "Filtrar",
].map((name, nth) => ({ name, at: { x: nth, y: 0 } }));

const pressed = (said: string, { over = false, language = "pt-BR" as Language } = {}) =>
  pressIn(said, { language, names, over })?.name ?? null;

it("knows what is asked to be pressed the moment its name is whole", () => {
  assert.strictEqual(pressed("Clica em Clientes"), "Clientes");
  assert.strictEqual(pressed("Então, fica ali no botão novo pedido"), "Novo pedido");
  assert.strictEqual(pressed("Abre o menu"), "Menu");
  assert.strictEqual(pressed("Olha só, eu queria que você clicasse ali em Clientes"), "Clientes");
  assert.strictEqual(pressed("Clica em clientes e depois cria um"), "Clientes");
  assert.strictEqual(pressed("Please open the menu", { language: "en" }), "Menu");
});

it("waits while a longer name may still come", () => {
  assert.isNull(pressed("Clica em Novo"));
  assert.isNull(pressed("Clica em Pedidos"));
  assert.strictEqual(pressed("Clica em Pedidos", { over: true }), "Pedidos");
  assert.strictEqual(pressed("Clica em Pedidos pendentes"), "Pedidos pendentes");
});

it("leaves to the model what leaves a doubt, and what is asked before", () => {
  for (const said of [
    "Não clica em Clientes",
    "Quando eu clico em Clientes dá erro",
    "Clica em Clientes do João",
    "Clica em Filtrar",
    "Clica em Excluir cliente",
    "Clientes",
    "Eu queria os clientes",
    "Clica no terceiro",
  ]) {
    assert.isNull(pressed(said, { over: true }), said);
  }
});
