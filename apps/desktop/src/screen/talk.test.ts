// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import type { Language } from "@j3-bots/contracts";
import { makeTalk, type TalkStage } from "./talk.ts";

const NAMES = [
  "Início",
  "Pedidos",
  "Clientes",
  "Relatórios",
  "Exportar",
  "Novo pedido",
  "Olívia Barros",
  "Tânia Barros",
  "Karina Siqueira",
  "Hugo Siqueira",
];

/** What a live voice wrote down of two people's requests, as it came: when, in ms from their first sound. */
const CORRECTED: ReadonlyArray<readonly [number, string]> = [
  [1356, ". F"],
  [1521, "ica ali"],
  [1603, " em"],
  [2001, " pedidos"],
  [2576, ". Não"],
  [3190, ", espera"],
  [3686, ". F"],
  [3766, "ica em"],
  [4252, " clientes,"],
  [4343, " por"],
  [4741, " favor"],
];
const LONG: ReadonlyArray<readonly [number, string]> = [
  [1335, ". Marca"],
  [1532, " pra"],
  [1656, " mim a"],
  [2118, " caixa da"],
  [2276, " Kar"],
  [2485, "ina"],
  [2689, " S"],
  [2890, "ique"],
  [3145, "ira"],
  [3310, ", que"],
  [3392, " está"],
  [3924, " quase"],
  [4079, " lá no"],
  [4277, " fim"],
  [4443, " da"],
  [4801, " lista"],
];

const talkIn = (language: Language, names: ReadonlyArray<string> = NAMES) => {
  const talk = makeTalk();
  talk.begin(language, true);
  talk.named(
    names.map((name) => ({ name, at: null })),
    true,
  );
  return talk;
};

/** What a bot that is still thinking when more comes is asked, with when. */
const askedWith = (
  pieces: ReadonlyArray<readonly [number, string]>,
  names: ReadonlyArray<string> = NAMES,
) => {
  const talk = talkIn("pt-BR", names);
  const asked: Array<readonly [number, string]> = [];
  let stage: TalkStage = "idle";
  const look = (now: number) => {
    if (!talk.asks(stage, now)) return;
    const said = talk.tell(now);
    assert.isNotNull(said);
    asked.push([now, said.text]);
    assert.strictEqual(said.over, now >= talk.restsAt());
    stage = "thinking";
  };
  for (const [at, text] of pieces) {
    talk.piece(text, at);
    look(at);
  }
  // It said it waits for more, which it is told there is none of.
  stage = "listening";
  look(talk.restsAt());
  return asked;
};

it("asks at each name as it is said, at once at a word that takes it back, and at the end", () => {
  assert.deepStrictEqual(askedWith(CORRECTED), [
    [2001, "Fica ali em pedidos"],
    [2576, "Fica ali em pedidos. Não"],
    [3190, "Fica ali em pedidos. Não, espera"],
    [4252, "Fica ali em pedidos. Não, espera. Fica em clientes,"],
    [5341, "Fica ali em pedidos. Não, espera. Fica em clientes, por favor"],
  ]);
});

it("asks with enough words, and once for a name of several that come in pieces", () => {
  assert.deepStrictEqual(
    askedWith(LONG).map(([at]) => at),
    [2118, 2485, 5401],
  );
});

it("asks sooner with any words where no names are known", () => {
  assert.deepStrictEqual(askedWith(CORRECTED, [])[0], [1603, "Fica ali em"]);
});

it("asks at a name said from its second word on, and not for courtesy alone", () => {
  const asks = (said: string) => {
    const talk = talkIn("pt-BR", ["Excluir Olívia Barros", "Editar Olívia Barros", "Pedidos"]);
    talk.piece(said, 0);
    return talk.asks("idle", 0);
  };
  assert.isTrue(asks("Vê a Olívia Barros"));
  assert.isFalse(asks("Olha só, então, por favor, agora eu queria que você"));
});

it("takes the start of a clause alone for a word that takes back, in the language spoken", () => {
  const takesBack = (language: Language, more: string) => {
    const talk = talkIn(language);
    talk.piece("Open the orders", 0);
    talk.tell(0);
    talk.piece(more, 100);
    return talk.takenBack();
  };
  assert.isTrue(takesBack("en", ", no wait"));
  assert.isFalse(takesBack("en", ", now"));
  assert.isFalse(takesBack("en", " that have no owner"));
  assert.isTrue(takesBack("pt-BR", ". Quer dizer, exclui"));
  assert.isTrue(takesBack("pt-BR", " — não"));
  assert.isFalse(takesBack("pt-BR", ". No menu de cima"));
  assert.isFalse(takesBack("pt-BR", " e baixa para mim"));
});

it("presses what a correction leaves standing, and nothing they say not to", () => {
  const presses = (said: string) => {
    const talk = makeTalk();
    talk.begin("pt-BR", true);
    talk.named(
      ["Pedidos", "Clientes"].map((name, x) => ({ name, at: { x, y: 0 } })),
      true,
    );
    talk.piece(said, 0);
    return talk.press("all", 5_000)?.name ?? null;
  };
  assert.strictEqual(presses("Fica ali em pedidos. Não, espera. Fica em clientes,"), "Clientes");
  assert.strictEqual(presses("Abre pedidos, não, clientes"), "Clientes");
  assert.strictEqual(presses("Abre pedidos, quer dizer, clientes"), "Clientes");
  assert.isNull(presses("Abre pedidos. Não clica em clientes"));
  assert.isNull(presses("Apaga o primeiro, não, clientes"));
  assert.isNull(presses("Abre pedidos, não"));
});

it("is over once neither words nor a voice come, and not taken in by a room that hums", () => {
  const talk = talkIn("pt-BR");
  talk.piece("Abre", 0);
  assert.isTrue(talk.speaking(500));
  for (let at = 0; at <= 2_400; at += 100) talk.voiced(at);
  assert.isTrue(talk.speaking(2_450));
  for (let at = 2_500; at <= 4_000; at += 100) talk.voiced(at);
  assert.isFalse(talk.speaking(4_000));
});

it("waits for a recording to be written down, and takes each for a clause", () => {
  const talk = makeTalk();
  talk.begin("pt-BR", false);
  talk.voiced(0);
  talk.recorded(0);
  // The microphone is off: what it recorded is still to come.
  talk.end();
  assert.isTrue(talk.speaking(60_000));
  talk.phrase("Clica em Pedidos");
  assert.deepStrictEqual(talk.tell(60_000), { text: "Clica em Pedidos", over: true });
  talk.recorded(0);
  talk.phrase("não, Clientes");
  assert.isTrue(talk.takenBack());
});

it("keeps for the next request what the bot was not told", () => {
  const talk = talkIn("pt-BR");
  talk.piece("Clica em Clientes", 0);
  talk.tell(0);
  talk.piece(" e depois em Pedidos", 200);
  talk.next();
  assert.deepStrictEqual(talk.tell(10_000), { text: "e depois em Pedidos", over: true });
  assert.isNull(talk.tell(20_000));
});

it("takes nothing said before a stop for what comes after it", () => {
  const live = talkIn("pt-BR");
  live.piece("Clica em Clientes", 0);
  live.void(100);
  live.piece(" e depois em Pedidos", 1_000);
  assert.isFalse(live.asks("idle", 5_000));
  live.piece(" Abre os Relatórios", 5_000);
  assert.strictEqual(live.words(), "Abre os Relatórios");

  const recorded = makeTalk();
  recorded.begin("pt-BR", false);
  recorded.recorded(0);
  recorded.void(2_000);
  assert.isFalse(recorded.speaking(2_000));
  // Being said as it was stopped.
  recorded.recorded(1_500);
  recorded.recorded(4_000);
  recorded.phrase("Clica em Clientes");
  recorded.phrase("e depois em Pedidos");
  recorded.phrase("Abre os Relatórios");
  assert.strictEqual(recorded.words(), "Abre os Relatórios");
});
