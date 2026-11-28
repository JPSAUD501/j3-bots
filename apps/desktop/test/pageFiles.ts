// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- the dictionary's digest is Node's MD5, as Chromium checks it.
// The dictionary's layout follows Chromium's third_party/hunspell/google/bdict.h and
// bdict_writer.cc (BSD-style license, Copyright 2011 The Chromium Authors): the header,
// the affix section and the word trie, here with list nodes only, which a few words fit.
import * as NodeCrypto from "node:crypto";

// Files the checks serve a page of the app's browser, made here so nothing is
// fetched: a PDF with lines of text, and a spell checker's dictionary.

const ascii = (text: string) => new TextEncoder().encode(text);

/** A one-page PDF that shows `lines`, in Helvetica, one under another. ASCII only. */
export const makePdf = (lines: ReadonlyArray<string>): Uint8Array => {
  const escaped = (line: string) => line.replace(/[\\()]/g, (char) => `\\${char}`);
  const content = [
    "BT /F1 18 Tf 72 720 Td 24 TL",
    ...lines.map((line) => `(${escaped(line)}) Tj T*`),
    "ET",
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let body = "%PDF-1.4\n";
  const offsets: Array<number> = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return ascii(body);
};

/** A node of the word trie: the byte it adds, and its children, or the rest of its word. */
interface TrieNode {
  addition: number;
  readonly children: Array<TrieNode>;
  rest: Uint8Array;
  size: number;
  list16: boolean;
}

/**
 * Fills `into` with `words[begin, end)`, which share their first `depth - 1`
 * bytes, keyed by the byte after those (Chromium's `BuildTrie`); answers the
 * index of the next word left.
 */
const build = (
  words: ReadonlyArray<Uint8Array>,
  begin: number,
  end: number,
  depth: number,
  into: TrieNode,
): number => {
  const first = words[begin] ?? new Uint8Array();
  if (first.length < depth) return begin + 1;
  let matching = end - begin;
  if (depth > 0) {
    // A byte at a word's end is its terminator, 0.
    const byteAt = (word: Uint8Array | undefined) =>
      word === undefined || word.length < depth - 1 ? -1 : (word[depth - 1] ?? 0);
    into.addition = byteAt(first);
    matching = 0;
    while (begin + matching < end && byteAt(words[begin + matching]) === into.addition) {
      matching += 1;
    }
    if (matching === 1) {
      into.rest = first.subarray(depth);
      return begin + 1;
    }
  }
  let index = begin;
  while (index < begin + matching) {
    const child: TrieNode = {
      addition: 0,
      children: [],
      rest: new Uint8Array(),
      size: 0,
      list16: false,
    };
    index = build(words, index, begin + matching, depth + 1, child);
    into.children.push(child);
  }
  return begin + matching;
};

/** The bytes each node takes, as Chromium's writer counts them, with list nodes only. */
const measure = (at: TrieNode): number => {
  if (at.children.length === 0) {
    at.size = at.rest.length === 0 ? 2 : 3 + at.rest.length;
    return at.size;
  }
  const children = at.children.reduce((sum, child) => sum + measure(child), 0);
  if (at.children.length >= 16 || children > 0xffff)
    throw new Error("Too many words for a dictionary of list nodes.");
  at.list16 = children > 0xff;
  at.size = 1 + at.children.length * (at.list16 ? 3 : 2) + children;
  return at.size;
};

const serialize = (at: TrieNode, out: Array<number>) => {
  if (at.children.length === 0) {
    // A leaf of affix group 0, the word's own: with the rest of the word when it has one.
    out.push(at.rest.length === 0 ? 0x00 : 0x40, 0x00);
    if (at.rest.length > 0) out.push(...at.rest, 0);
    return;
  }
  const entry = at.list16 ? 3 : 2;
  out.push((at.list16 ? 0xf0 : 0xe0) | at.children.length);
  const table = out.length;
  for (let index = 0; index < at.children.length * entry; index += 1) out.push(0);
  const start = out.length;
  at.children.forEach((child, index) => {
    const offset = out.length - start;
    out[table + index * entry] = child.addition;
    out[table + index * entry + 1] = offset & 0xff;
    if (at.list16) out[table + index * entry + 2] = (offset >> 8) & 0xff;
    serialize(child, out);
  });
};

const uint32 = (value: number) => [
  value & 0xff,
  (value >> 8) & 0xff,
  (value >> 16) & 0xff,
  value >>> 24,
];

/**
 * A spell checker's dictionary in Chromium's binary format (`.bdic`), of
 * `words` alone, with no affixes: Chromium checks and suggests with it as
 * with one it downloads. ASCII words, fewer than 16 first letters.
 */
export const makeDictionary = (words: ReadonlyArray<string>): Uint8Array => {
  const sorted = [...new Set(words)].toSorted().map(ascii);
  const root: TrieNode = {
    addition: 0,
    children: [],
    rest: new Uint8Array(),
    size: 0,
    list16: false,
  };
  build(sorted, 0, sorted.length, 0, root);
  measure(root);

  const aff: Array<number> = [];
  const header = 16;
  const affOffset = 32;
  const lines = (list: ReadonlyArray<string>) => [
    ...list.flatMap((line) => [...ascii(line), 0]),
    0,
  ];
  const comment = [...ascii("\nA dictionary made for a check.\n")];
  const groups = [...ascii("AF 0"), 0, ...lines([])];
  const rules = lines([]);
  const replacements = [0];
  const other = lines(["TRY abcdefghijklmnopqrstuvwxyz"]);
  const groupsAt = affOffset + header + comment.length;
  const rulesAt = groupsAt + groups.length;
  const replacementsAt = rulesAt + rules.length;
  const otherAt = replacementsAt + replacements.length;
  aff.push(
    ...uint32(groupsAt),
    ...uint32(rulesAt),
    ...uint32(replacementsAt),
    ...uint32(otherAt),
    ...comment,
    ...groups,
    ...rules,
    ...replacements,
    ...other,
  );
  const dic: Array<number> = [];
  serialize(root, dic);
  const data = Uint8Array.from([...aff, ...dic]);
  const digest = NodeCrypto.createHash("md5").update(data).digest();
  return Uint8Array.from([
    ...ascii("BDic"),
    2,
    0,
    0,
    0,
    ...uint32(affOffset),
    ...uint32(affOffset + aff.length),
    ...digest,
    ...data,
  ]);
};
