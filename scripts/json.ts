// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- build tooling run by plain Node, outside any Effect program.
//
// Reading JSON written by others: each value is checked before it is used.
import * as NodeFS from "node:fs";

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const readJson = (file: string): unknown => JSON.parse(NodeFS.readFileSync(file, "utf8"));

export const field = (value: unknown, key: string): unknown =>
  isRecord(value) ? value[key] : undefined;

export const text = (value: unknown, key: string): string | undefined => {
  const found = field(value, key);
  return typeof found === "string" ? found : undefined;
};

export const required = (value: string | undefined, what: string): string => {
  if (value === undefined || value === "") throw new Error(`${what} is missing.`);
  return value;
};
