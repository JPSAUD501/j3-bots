// SPDX-License-Identifier: AGPL-3.0-or-later
import type { PageCondition, PageTarget } from "@j3-bots/contracts";
import { describe, expect, it } from "@effect/vitest";
import {
  comparable,
  confirms,
  fires,
  htmlLines,
  jsonLines,
  missingReason,
  numberIn,
  partOf,
  stateOf,
} from "./pageText.ts";

const target = (labels: ReadonlyArray<string>, lines = 1): PageTarget => ({ labels, lines });

describe("htmlLines", () => {
  it("reads a line per block, cells side by side, and nothing hidden", () => {
    const page = htmlLines(`<!doctype html><html><head><title>Shop</title>
      <style>.price{color:red}</style><script>var total = "<p>not this</p>";</script></head>
      <body><nav>Home</nav><div class="hidden md:block">Shown on wide screens</div>
      <div hidden>Old price</div><span style="display: none">Tracking</span>
      <table><tr><td>Total</td><td>R$&nbsp;3.420,00</td></tr></table>
      <p>Tom &amp; Jerry &#8212; &#x41;</p><input type="password" name="pw"><textarea>typed</textarea>
      <p>Unclosed<p>Next</body></html>`);
    expect(page.lines).toEqual([
      "Home",
      "Shown on wide screens",
      "Total R$ 3.420,00",
      "Tom & Jerry — A",
      "Unclosed",
      "Next",
    ]);
    expect(page.password).toBe(true);
  });

  it("keeps a closing tag's text out of a script that writes one", () => {
    expect(
      htmlLines(`<p>A</p><script>document.write("</div><p>B</p>")</script><p>C</p>`).lines,
    ).toEqual(["A", "C"]);
  });
});

describe("partOf", () => {
  const lines = ["Voo para Lisboa", "Preço por adulto", "R$ 3.420", "Taxas incluídas"];

  it("takes the label's line and the lines after it, whatever the case and accents", () => {
    expect(partOf(lines, target(["PRECO POR ADULTO"]))).toEqual({
      text: "Preço por adulto\nR$ 3.420",
      afterLabel: "\nR$ 3.420",
    });
  });

  it("tries the labels in order, and finds none when none is there", () => {
    expect(partOf(lines, target(["Valor", "Taxas"], 0))?.text).toBe("Taxas incluídas");
    expect(partOf(lines, target(["Valor"]))).toBeUndefined();
  });

  it("reads what follows the label on its own line, past accents folded away", () => {
    expect(partOf(["Situação: entregue em 2 dias"], target(["situacao"], 0))?.afterLabel).toBe(
      ": entregue em 2 dias",
    );
  });

  it("reads a JSON answer's keys as labels", () => {
    const json = jsonLines(`{"order":{"status":"shipped","eta":"2026-12-02"}}`);
    expect(json === undefined ? undefined : partOf(json.lines, target(['"status"'], 0))?.text).toBe(
      '"status": "shipped",',
    );
  });
});

describe("comparable", () => {
  it("drops relative times, invisible characters and what the watch ignores", () => {
    expect(
      comparable("Nota publicada​ há 5 minutos · 1.204 visualizações", ["# visualizações"]),
    ).toBe(comparable("Nota publicada agora mesmo · 1.388 visualizações", ["# visualizações"]));
    expect(comparable("Updated 3 minutes ago: Shipped", [])).toBe("updated : shipped");
  });

  it("keeps what is not noise", () => {
    expect(comparable("Grade: 8.5", [])).not.toBe(comparable("Grade: 9.0", []));
  });
});

describe("numberIn", () => {
  it("reads the decimal mark the watch names", () => {
    expect(numberIn("R$ 3.420,50 à vista", ",")).toBe(3420.5);
    expect(numberIn("$3,420.50 today", ".")).toBe(3420.5);
    expect(numberIn("Esgotado", ",")).toBeUndefined();
  });
});

describe("a watch's condition", () => {
  const read = (text: string, condition: PageCondition) =>
    stateOf({ text, afterLabel: text }, condition, []);

  it("runs once as a number comes below the line, and again only after it went back", () => {
    const below: PageCondition = { _tag: "below", value: 3000, decimal: "," };
    const high = read("R$ 3.420", below);
    const low = read("R$ 2.980", below);
    expect(fires(below, undefined, low)).toBe(false);
    expect(fires(below, high, low)).toBe(true);
    expect(fires(below, low, read("R$ 2.900", below))).toBe(false);
    expect(fires(below, read("R$ 3.100", below), read("R$ 2.900", below))).toBe(true);
  });

  it("runs on a change of the part, and a second read must show the same", () => {
    const changes: PageCondition = { _tag: "changes" };
    const before = read("Status: preparing", changes);
    const after = read("Status: shipped", changes);
    expect(fires(changes, before, after)).toBe(true);
    expect(fires(changes, before, read("Status:  PREPARING", changes))).toBe(false);
    expect(confirms(changes, after, read("Status: shipped", changes))).toBe(true);
    expect(confirms(changes, after, before)).toBe(false);
  });

  it("runs as a text appears or goes", () => {
    const contains: PageCondition = { _tag: "contains", text: "vaga disponível" };
    expect(
      fires(contains, read("Sem vagas", contains), read("1 VAGA DISPONIVEL às 14h", contains)),
    ).toBe(true);
    const lacks: PageCondition = { _tag: "lacks", text: "esgotado" };
    expect(fires(lacks, read("Esgotado", lacks), read("Comprar", lacks))).toBe(true);
  });
});

describe("missingReason", () => {
  it("tells a check or a sign-in from a part that is just not there", () => {
    const at = (finalUrl: string, body = "", password = false) =>
      missingReason({ finalUrl, body, password });
    expect(at("https://shop.example/p/1", "<title>Just a moment...</title>")).toBe("blocked");
    expect(at("https://shop.example/p/1", '<div class="g-recaptcha"></div>')).toBe("blocked");
    expect(at("https://shop.example/account/login?next=/orders")).toBe("sign-in");
    expect(at("https://accounts.example.com/o/oauth")).toBe("sign-in");
    expect(at("https://shop.example/orders", "", true)).toBe("sign-in");
    expect(at("https://shop.example/blog/login-tips")).toBe("missing");
  });
});
