// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { calculate } from "./calculator";

describe("the address bar's calculator", () => {
  it("works arithmetic out with the usual precedence", () => {
    expect(calculate("2+3*4")).toBe(14);
    expect(calculate("(2+3)*4")).toBe(20);
    expect(calculate("10 - 4 - 3")).toBe(3);
    expect(calculate("2^3^2")).toBe(512);
    expect(calculate("-2^2")).toBe(-4);
    expect(calculate("1.5 × 4 ÷ .5")).toBe(12);
    expect(calculate("7 − -2")).toBe(9);
  });

  it("answers nothing for what is no calculation", () => {
    for (const text of ["", "42", "-3", "(5)", "2+", "2 + x", "pão + 1", "1,5+1", "(1+2", "1/0"]) {
      expect(calculate(text), text).toBeNull();
    }
    expect(calculate(`${"(".repeat(40)}1+1${")".repeat(40)}`)).toBeNull();
  });
});
