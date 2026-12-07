// SPDX-License-Identifier: AGPL-3.0-or-later

// The answer the address bar shows for arithmetic typed there, as Chrome's
// calculator row, worked out here rather than asked of a search engine:
// numbers with a point for decimals, + − × ÷ and ^, and parentheses.

/** The longest text read as a calculation, and the deepest its parentheses go. */
const MAX_LENGTH = 200;
const MAX_DEPTH = 32;

type Token = number | "+" | "-" | "*" | "/" | "^" | "(" | ")";

/** The signs read, each as the operation it stands for: − × ÷ as well as - * /. */
const OPERATORS: ReadonlyMap<string, Token> = new Map<string, Token>([
  ["+", "+"],
  ["-", "-"],
  ["\u2212", "-"],
  ["*", "*"],
  ["\u00d7", "*"],
  ["/", "/"],
  ["\u00f7", "/"],
  ["^", "^"],
  ["(", "("],
  [")", ")"],
]);

/** The numbers and signs of `text`, or null for anything else in it. */
const tokensOf = (text: string): ReadonlyArray<Token> | null => {
  const tokens: Array<Token> = [];
  const pattern = /\s*(?:(\d+(?:\.\d*)?|\.\d+)|(\S))/y;
  let read = 0;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    const [, number, sign] = match;
    read = pattern.lastIndex;
    if (number !== undefined) tokens.push(Number(number));
    else {
      const operator = sign === undefined ? undefined : OPERATORS.get(sign);
      if (operator === undefined) return null;
      tokens.push(operator);
    }
  }
  return read === text.length ? tokens : null;
};

/**
 * The value of `text` as arithmetic, with the usual precedence, `^` the
 * highest and from the right; null for text that is no calculation: no
 * operation in it, anything but numbers and those signs, or no finite answer.
 */
export const calculate = (text: string): number | null => {
  if (text.length > MAX_LENGTH) return null;
  const tokens = tokensOf(text.trim());
  if (tokens === null || tokens.length === 0) return null;
  let at = 0;
  let operations = 0;
  const peek = () => tokens[at];

  const sum = (depth: number): number | null => {
    let value = product(depth);
    while (value !== null && (peek() === "+" || peek() === "-")) {
      const sign = tokens[at++];
      const right = product(depth);
      if (right === null) return null;
      operations += 1;
      value = sign === "+" ? value + right : value - right;
    }
    return value;
  };
  const product = (depth: number): number | null => {
    let value = signed(depth);
    while (value !== null && (peek() === "*" || peek() === "/")) {
      const sign = tokens[at++];
      const right = signed(depth);
      if (right === null) return null;
      operations += 1;
      value = sign === "*" ? value * right : value / right;
    }
    return value;
  };
  // A sign before a number holds less tightly than `^`: -2^2 is -4.
  const signed = (depth: number): number | null => {
    const sign = peek();
    if (sign === "-" || sign === "+") {
      at += 1;
      const value = signed(depth);
      return value === null ? null : sign === "-" ? -value : value;
    }
    return power(depth);
  };
  const power = (depth: number): number | null => {
    const base = primary(depth);
    if (base === null || peek() !== "^") return base;
    at += 1;
    const exponent = signed(depth);
    if (exponent === null) return null;
    operations += 1;
    return base ** exponent;
  };
  const primary = (depth: number): number | null => {
    const token = tokens[at++];
    if (typeof token === "number") return token;
    if (token !== "(" || depth >= MAX_DEPTH) return null;
    const value = sum(depth + 1);
    return tokens[at++] === ")" ? value : null;
  };

  const value = sum(0);
  return value !== null && at === tokens.length && operations > 0 && Number.isFinite(value)
    ? value
    : null;
};
