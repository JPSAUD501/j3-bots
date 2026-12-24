// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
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

const talkOf = (names: ReadonlyArray<string> = NAMES) => {
  const talk = makeTalk();
  talk.begin(true);
  talk.named(names.map((name) => ({ name, at: null })));
  return talk;
};

/** What a bot that is still thinking when more comes is asked, with when. */
const askedWith = (
  pieces: ReadonlyArray<readonly [number, string]>,
  names: ReadonlyArray<string> = NAMES,
) => {
  const talk = talkOf(names);
  const asked: Array<readonly [number, string]> = [];
  let stage: TalkStage = "idle";
  const look = (now: number) => {
    if (!talk.asks(stage, now)) return;
    const said = talk.tell(now, false);
    assert.isNotNull(said);
    asked.push([now, said.text]);
    assert.strictEqual(said.over, now >= talk.restsAt());
    stage = "thinking";
  };
  for (const [at, text] of pieces) {
    talk.piece(text, at, 0);
    look(at);
  }
  // It said it waits for more, which it is told there is none of.
  stage = "listening";
  look(talk.restsAt());
  return asked;
};

it("asks at each name as it is said, and at the end", () => {
  assert.deepStrictEqual(askedWith(CORRECTED), [
    [2001, "Fica ali em pedidos"],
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

it("asks at a name said from its second word on", () => {
  const talk = talkOf(["Excluir Olívia Barros", "Editar Olívia Barros", "Pedidos"]);
  talk.piece("Vê a Olívia Barros", 0, 0);
  assert.isTrue(talk.asks("idle", 0));
});

it("has what was taken back told at once, and once", () => {
  const talk = talkOf();
  talk.piece("Abre pedidos", 0, 0);
  talk.tell(0, false);
  talk.piece(". Não", 100, 0);
  assert.isFalse(talk.asks("acting", 100));
  const said = talk.said("since");
  assert.strictEqual(said?.text, "Não");
  talk.takeBack(said?.to ?? 0);
  assert.isTrue(talk.asks("acting", 100));
  talk.tell(100, false);
  talk.piece(", clientes", 200, 0);
  assert.isFalse(talk.takenBack());
});

it("tells what answers a question from what was said before it", () => {
  const talk = talkOf();
  talk.piece("Exclui a Olívia", 0, 0);
  talk.tell(0, false);
  talk.asked(5_000);
  // It was said before the question, and comes late.
  talk.piece(" e a Tânia", 6_000, 0);
  talk.piece(" Pode", 8_000, 0);
  const answer = talk.answer();
  assert.strictEqual(answer?.text, "Pode");
  assert.strictEqual(answer?.before, "e a Tânia");
  talk.settle();
  assert.strictEqual(talk.tell(20_000, false)?.text, "Exclui a Olívia e a Tânia");
});

it("tells that they stopped after an answer to what was asked while they spoke", () => {
  const talk = talkOf();
  talk.piece("Exclui a Olívia", 0, 0);
  assert.deepStrictEqual(talk.tell(0, false), {
    text: "Exclui a Olívia",
    over: false,
    since: null,
  });
  talk.asked(1_000);
  talk.piece(" Não", 8_000, 0);
  talk.settle();
  assert.deepStrictEqual(talk.tell(8_100, false), {
    text: "Exclui a Olívia",
    over: true,
    since: null,
  });
  // It never got that.
  talk.untell();
  assert.deepStrictEqual(talk.tell(8_200, false), {
    text: "Exclui a Olívia",
    over: true,
    since: null,
  });
  assert.isNull(talk.tell(8_300, false));
});

it("is over once neither words nor a voice come, and not taken in by a room that hums", () => {
  const talk = talkOf();
  talk.piece("Abre", 0, 0);
  assert.isTrue(talk.speaking(500));
  for (let at = 0; at <= 2_400; at += 100) talk.voiced(at, 0);
  assert.isTrue(talk.speaking(2_450));
  for (let at = 2_500; at <= 4_000; at += 100) talk.voiced(at, 0);
  assert.isFalse(talk.speaking(4_000));
});

it("waits for a recording to be written down, and takes each for a clause", () => {
  const talk = makeTalk();
  talk.begin(false);
  talk.voiced(0, 0);
  talk.recorded(0);
  // The microphone is off: what it recorded is still to come.
  talk.end();
  assert.isTrue(talk.speaking(60_000));
  talk.phrase("Clica em Pedidos");
  assert.deepStrictEqual(talk.tell(60_000, false), {
    text: "Clica em Pedidos",
    over: true,
    since: null,
  });
  talk.recorded(0);
  talk.phrase("não, Clientes");
  assert.strictEqual(talk.words(), "Clica em Pedidos, não, Clientes");
});

it("keeps for the next request what the bot was not told", () => {
  const talk = talkOf();
  talk.piece("Clica em Clientes", 0, 0);
  talk.tell(0, false);
  talk.piece(" e depois em Pedidos", 200, 0);
  talk.next();
  assert.deepStrictEqual(talk.tell(10_000, false), {
    text: "e depois em Pedidos",
    over: true,
    since: null,
  });
  assert.isNull(talk.tell(20_000, false));
});

it("takes nothing said before a stop for what comes after it", () => {
  const live = talkOf();
  live.piece("Clica em Clientes", 0, 0);
  live.void(100);
  live.piece(" e depois em Pedidos", 1_000, 0);
  assert.isFalse(live.asks("idle", 5_000));
  live.piece(" Abre os Relatórios", 5_000, 0);
  assert.strictEqual(live.words(), "Abre os Relatórios");

  const recorded = makeTalk();
  recorded.begin(false);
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
