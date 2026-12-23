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
  "Fechar",
  "Esvaziar lixeira",
  "Fazer pedido",
  "Desativar conta",
].map((name, nth) => ({ name, at: { x: nth, y: 0 } }));

const pressed = (
  said: string,
  { over = false, whole = true, language = "pt-BR" as Language } = {},
) => {
  const place = pressIn(said, { language, names, whole, over });
  return place === null || place.trails ? null : place.name;
};

it("knows what is asked to be pressed the moment its name is whole", () => {
  assert.strictEqual(pressed("Clica em Clientes"), "Clientes");
  assert.strictEqual(pressed("Então, fica ali no botão novo pedido"), "Novo pedido");
  assert.strictEqual(pressed("Abre o menu"), "Menu");
  assert.strictEqual(pressed("Olha só, eu queria que você clicasse ali em Clientes"), "Clientes");
  assert.strictEqual(pressed("Clica em clientes e depois cria um"), "Clientes");
  assert.strictEqual(pressed("Clica em clientes por favor"), "Clientes");
  assert.strictEqual(pressed("Please open the menu", { language: "en" }), "Menu");
});

it("waits while a longer name may still come", () => {
  assert.isNull(pressed("Clica em Novo"));
  assert.isNull(pressed("Clica em Pedidos"));
  assert.strictEqual(pressed("Clica em Pedidos", { over: true }), "Pedidos");
  assert.strictEqual(pressed("Clica em Pedidos pendentes"), "Pedidos pendentes");
  // With names still being read, any may be longer.
  assert.isNull(pressed("Clica em Clientes", { whole: false }));
  assert.strictEqual(pressed("Clica em Clientes", { whole: false, over: true }), "Clientes");
});

it("takes a place said after the one name there is for nothing more", () => {
  assert.strictEqual(pressed("Clica em Clientes ali no menu", { over: true }), "Clientes");
  assert.strictEqual(pressed("Clica em Clientes, na barra do lado"), "Clientes");
  assert.isNull(pressed("Clica em Clientes no"));
  assert.isNull(pressed("Clica em Filtrar ali em cima", { over: true }));
});

it("leaves to the model what leaves a doubt, and what is asked before", () => {
  for (const said of [
    "Não clica em Clientes",
    "Quando eu clico em Clientes dá erro",
    "Clica em Clientes do João",
    "Clica em Filtrar",
    "Clica em Excluir cliente",
    "Clica em Esvaziar lixeira",
    "Clica em Fazer pedido",
    "Clica em Desativar conta",
    "Clica em Fechar depois de salvar",
    "Clica em Clientes por último",
    "Clientes",
    "Eu queria os clientes",
    "Clica no terceiro",
  ]) {
    assert.isNull(pressed(said, { over: true }), said);
  }
});
