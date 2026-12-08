// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bookmark,
  BOOKMARKS_BAR,
  type BookmarkId,
  type LinkedBookmarkAnchor,
  type LinkedBookmarkChange,
  type LinkedBookmarkFolder,
  type LinkedBookmarkId,
  type LinkedBookmarks,
  OTHER_BOOKMARKS,
} from "@j3-bots/contracts";

// How a linked browser's bookmarks and J3 Bots' are brought together
// (decision 0171), as a plan of changes to each side: a three-way merge from
// what the two agreed on last, pair by pair. Nothing here reads or writes;
// `LinkedBookmarks.ts` applies the plan.
//
// - A pair is a bookmark or folder of each side that stand for each other,
//   with what they agreed on: its folder, its place there, its title and
//   address. What one side changed since goes to the other. Both changed:
//   the browser's wins, the place the person last saw it.
// - Removed on one side, it is removed on the other, unless the other
//   changed it or put something new in it since: then it is kept, and made
//   again on the side that removed it.
// - What is new on one side is made on the other. A new one that stands
//   where the other side has a new one of the same address (a bookmark) or
//   name (a folder) is the same one: two sides that start alike, as the
//   first time they are brought together, keep one of each.
// - A folder's order is the side's that changed it since they agreed, the
//   browser's when both did, with what is new on the other side after what
//   came before it there.

/** A node's key in the plan: a J3 Bots bookmark's id, or `browser:` and the id of one new in the browser. */
export type PlanKey = string;

const browserKey = (id: LinkedBookmarkId): PlanKey => `browser:${id}`;

/** What the two sides of a pair agreed on, with the folder by its key. */
interface Agreed<Parent = BookmarkId> {
  readonly parent: Parent;
  readonly position: number;
  readonly title: string;
  readonly url: string | null;
}

/** A bookmark or folder of each side, as the server keeps the pair. */
export interface Pair {
  readonly browserId: LinkedBookmarkId;
  readonly bookmarkId: BookmarkId;
  readonly agreed: Agreed;
}

/** A change to J3 Bots' bookmarks, by key: a bookmark made here is keyed until it has an id. */
export type LibraryChange =
  | {
      readonly _tag: "add";
      readonly key: PlanKey;
      readonly parent: PlanKey;
      readonly title: string;
      readonly url: string | null;
    }
  | {
      readonly _tag: "edit";
      readonly id: BookmarkId;
      readonly title: string;
      readonly url: string | null;
    }
  /** Puts `children`, each where it is now, in `parent` in that order. */
  | {
      readonly _tag: "arrange";
      readonly parent: PlanKey;
      readonly children: ReadonlyArray<PlanKey>;
    }
  /** Removes a bookmark, or a folder with what it holds. */
  | { readonly _tag: "remove"; readonly id: BookmarkId };

/** A pair once the plan is done: the browser's node by its id, or as made for `ref`. */
export interface PlannedPair {
  readonly key: PlanKey;
  readonly browser:
    | { readonly _tag: "id"; readonly id: LinkedBookmarkId }
    | { readonly _tag: "made"; readonly ref: BookmarkId };
  readonly agreed: Agreed<PlanKey>;
  /** Whether the browser has yet to be changed for the pair to agree: kept only once it is. */
  readonly pending: boolean;
}

export interface Plan {
  readonly library: ReadonlyArray<LibraryChange>;
  readonly browser: ReadonlyArray<LinkedBookmarkChange>;
  readonly pairs: ReadonlyArray<PlannedPair>;
  /** Pairs that are no more, by the browser's id, and whether the browser has yet to remove its side. */
  readonly dropped: ReadonlyArray<{
    readonly browserId: LinkedBookmarkId;
    readonly pending: boolean;
  }>;
}

type BrowserNode = LinkedBookmarks["nodes"][number];
type Root = "bar" | "other";

interface Content {
  readonly title: string;
  readonly url: string | null;
}

const contentOf = (node: BrowserNode | Bookmark): Content => ({
  title: node.title,
  url: node._tag === "link" ? node.url : null,
});

/** An address as two sides compare it: as a browser keeps it. */
const comparable = (url: string) => URL.parse(url)?.href ?? url;

/** Whether two sides hold the same: a browser may keep an address written another way. */
const sameContent = (a: Content, b: Content) =>
  a.title === b.title &&
  (a.url === null || b.url === null ? a.url === b.url : comparable(a.url) === comparable(b.url));

const isRootKey = (key: PlanKey) => key === BOOKMARKS_BAR || key === OTHER_BOOKMARKS;
const rootOfKey = (key: PlanKey): Root => (key === BOOKMARKS_BAR ? "bar" : "other");

/** Whether `a`, as far as it holds what `b` holds, has them in another order. */
const reordered = (a: ReadonlyArray<PlanKey>, b: ReadonlyArray<PlanKey>) => {
  const inB = new Set(b);
  const inA = new Set(a);
  const left = a.filter((key) => inB.has(key));
  const right = b.filter((key) => inA.has(key));
  return left.some((key, at) => right[at] !== key);
};

export const planLinkedBookmarks = (input: {
  readonly browser: LinkedBookmarks;
  readonly library: ReadonlyArray<Bookmark>;
  readonly pairs: ReadonlyArray<Pair>;
}): Plan => {
  const { browser, library } = input;

  // -------------------------------------------------------------------------
  // The browser's side: what is reachable from its roots, each folder's in order.

  const rootKind = new Map<LinkedBookmarkId, Root>();
  for (const id of browser.roots.bar) rootKind.set(id, "bar");
  for (const id of browser.roots.other) if (!rootKind.has(id)) rootKind.set(id, "other");
  const byParent = new Map<LinkedBookmarkId, Array<BrowserNode>>();
  for (const node of browser.nodes) {
    const siblings = byParent.get(node.parent) ?? [];
    siblings.push(node);
    byParent.set(node.parent, siblings);
  }
  for (const siblings of byParent.values()) siblings.sort((a, b) => a.index - b.index);
  const bNodes = new Map<LinkedBookmarkId, BrowserNode>();
  const reach = (parent: LinkedBookmarkId) => {
    for (const node of byParent.get(parent) ?? []) {
      if (bNodes.has(node.id) || rootKind.has(node.id)) continue;
      bNodes.set(node.id, node);
      if (node._tag === "folder") reach(node.id);
    }
  };
  for (const root of rootKind.keys()) reach(root);
  const bChildren = (parents: ReadonlyArray<LinkedBookmarkId>) =>
    parents.flatMap((parent) => (byParent.get(parent) ?? []).filter((n) => bNodes.has(n.id)));

  // J3 Bots' side.
  const jNodes = new Map<BookmarkId, Bookmark>(library.map((node) => [node.id, node]));
  const jByParent = new Map<BookmarkId, Array<Bookmark>>();
  for (const node of library) {
    const siblings = jByParent.get(node.parent) ?? [];
    siblings.push(node);
    jByParent.set(node.parent, siblings);
  }

  // -------------------------------------------------------------------------
  // The pairs, and which side changed what since they agreed.

  const pairs = input.pairs.filter(
    (pair, at, all) =>
      all.findIndex(
        (other) => other.browserId === pair.browserId || other.bookmarkId === pair.bookmarkId,
      ) === at,
  );
  /** Each browser node's key and each key's nodes, as pairs and matches make them. */
  const keyOfB = new Map<LinkedBookmarkId, PlanKey>();
  const bOf = new Map<PlanKey, LinkedBookmarkId>();
  const jOf = new Map<PlanKey, BookmarkId>();
  const join = (key: PlanKey, b: LinkedBookmarkId | undefined, j: BookmarkId | undefined) => {
    if (b !== undefined) {
      keyOfB.set(b, key);
      bOf.set(key, b);
    }
    if (j !== undefined) jOf.set(key, j);
  };
  const agreedOf = new Map<PlanKey, Agreed>();
  for (const pair of pairs) agreedOf.set(pair.bookmarkId, pair.agreed);

  /** A browser node's folder, by key: a root, a pair, or one new in the browser. */
  const bParentKey = (node: BrowserNode): PlanKey => {
    const root = rootKind.get(node.parent);
    if (root !== undefined) return root === "bar" ? BOOKMARKS_BAR : OTHER_BOOKMARKS;
    return keyOfB.get(node.parent) ?? browserKey(node.parent);
  };

  const alive: Array<Pair> = [];
  const dropped: Array<{ browserId: LinkedBookmarkId; pending: boolean }> = [];
  const browserGone: Array<Pair> = [];
  const libraryGone: Array<Pair> = [];
  for (const pair of pairs) {
    const b = bNodes.get(pair.browserId);
    const j = jNodes.get(pair.bookmarkId);
    if (b !== undefined && j !== undefined && b._tag === j._tag) {
      alive.push(pair);
      join(pair.bookmarkId, pair.browserId, pair.bookmarkId);
    } else if (b !== undefined && j !== undefined) {
      // Never so with the ids browsers keep: each stays new on its side.
      dropped.push({ browserId: pair.browserId, pending: false });
    } else if (j !== undefined) browserGone.push(pair);
    else if (b !== undefined) libraryGone.push(pair);
    else dropped.push({ browserId: pair.browserId, pending: false });
  }
  // A side of a pair gone elsewhere still names its folder for what it held.
  for (const pair of libraryGone) join(pair.bookmarkId, pair.browserId, undefined);

  const bChanged = (pair: Pair) => {
    const node = bNodes.get(pair.browserId);
    return {
      content: node !== undefined && !sameContent(contentOf(node), pair.agreed),
      parent: node !== undefined && bParentKey(node) !== pair.agreed.parent,
    };
  };
  const jChanged = (pair: Pair) => {
    const node = jNodes.get(pair.bookmarkId);
    return {
      content: node !== undefined && !sameContent(contentOf(node), pair.agreed),
      parent: node !== undefined && node.parent !== pair.agreed.parent,
    };
  };
  const pairOfJ = new Map(pairs.map((pair) => [pair.bookmarkId, pair]));
  const pairOfB = new Map(pairs.map((pair) => [pair.browserId, pair]));

  // -------------------------------------------------------------------------
  // What one side removed: removed on the other too, unless something there is new or changed.

  /** Whether J3 Bots' `id`, or anything under it, is new or changed since the pair agreed. */
  const jNews = (id: BookmarkId): boolean => {
    const pair = pairOfJ.get(id);
    if (pair === undefined) return true;
    const changed = jChanged(pair);
    if (changed.content || changed.parent) return true;
    return (jByParent.get(id) ?? []).some((child) => jNews(child.id));
  };
  const bNews = (id: LinkedBookmarkId): boolean => {
    const pair = pairOfB.get(id);
    if (pair === undefined) return true;
    const changed = bChanged(pair);
    if (changed.content || changed.parent) return true;
    return (byParent.get(id) ?? []).some((child) => bNodes.has(child.id) && bNews(child.id));
  };

  /** J3 Bots' bookmarks to remove, and the browser's. */
  const jRemoved = new Set<BookmarkId>();
  const bRemoved = new Set<LinkedBookmarkId>();
  for (const pair of browserGone) {
    dropped.push({ browserId: pair.browserId, pending: false });
    if (!jNews(pair.bookmarkId)) jRemoved.add(pair.bookmarkId);
  }
  for (const pair of libraryGone) {
    const removed = !bNews(pair.browserId);
    dropped.push({ browserId: pair.browserId, pending: removed });
    if (removed) bRemoved.add(pair.browserId);
    else {
      // Kept: new in the browser again, to be made in J3 Bots.
      keyOfB.delete(pair.browserId);
      bOf.delete(pair.bookmarkId);
    }
  }
  /** Whether `id` goes with a folder removed above it. */
  const jUnderRemoved = (id: BookmarkId): boolean => {
    for (let at = jNodes.get(id); at !== undefined; at = jNodes.get(at.parent))
      if (jRemoved.has(at.id)) return true;
    return false;
  };
  const bUnderRemoved = (id: LinkedBookmarkId): boolean => {
    for (let at = bNodes.get(id); at !== undefined; at = bNodes.get(at.parent))
      if (bRemoved.has(at.id)) return true;
    return false;
  };

  // -------------------------------------------------------------------------
  // The pairs that stay: what each ends as, and in which folder.

  const content = new Map<PlanKey, Content>();
  const parentOf = new Map<PlanKey, PlanKey>();
  const bParentOfPair = new Map<PlanKey, PlanKey>();
  for (const pair of alive) {
    const b = bNodes.get(pair.browserId);
    const j = jNodes.get(pair.bookmarkId);
    if (b === undefined || j === undefined) continue;
    const fromB = bChanged(pair);
    const fromJ = jChanged(pair);
    content.set(pair.bookmarkId, fromB.content || !fromJ.content ? contentOf(b) : contentOf(j));
    parentOf.set(pair.bookmarkId, fromB.parent || !fromJ.parent ? bParentKey(b) : j.parent);
    bParentOfPair.set(pair.bookmarkId, bParentKey(b));
  }
  // Each side's tree has no loop, but one folder moved into another on one
  // side and the other into it on the other would: those take the browser's.
  for (let looped = true; looped;) {
    looped = false;
    for (const key of parentOf.keys()) {
      const seen = new Set<PlanKey>();
      let at: PlanKey | undefined = key;
      while (at !== undefined && !seen.has(at)) {
        seen.add(at);
        at = parentOf.get(at);
      }
      if (at === undefined) continue;
      const loop: Array<PlanKey> = [];
      for (let on = parentOf.get(at); on !== undefined && on !== at; on = parentOf.get(on))
        loop.push(on);
      loop.push(at);
      for (const member of loop) {
        const own = bParentOfPair.get(member);
        if (own !== undefined) parentOf.set(member, own);
      }
      looped = true;
      break;
    }
  }

  /** Each folder's own as they end, by key, kept with `parentOf`. */
  const childIndex = new Map<PlanKey, Array<PlanKey>>();
  for (const [key, parent] of parentOf)
    childIndex.set(parent, [...(childIndex.get(parent) ?? []), key]);
  const setParent = (key: PlanKey, parent: PlanKey) => {
    parentOf.set(key, parent);
    childIndex.set(parent, [...(childIndex.get(parent) ?? []), key]);
  };

  // -------------------------------------------------------------------------
  // What is new on each side, matched where the other has the same one, folder by folder.

  const pairedJ = new Set<BookmarkId>(alive.map((pair) => pair.bookmarkId));
  const isNewB = (node: BrowserNode) => !keyOfB.has(node.id) && !bUnderRemoved(node.id);
  const isNewJ = (node: Bookmark) => !pairedJ.has(node.id) && !jUnderRemoved(node.id);
  /** New in J3 Bots, to be made in the browser. */
  const toMake = new Set<PlanKey>();
  /** New in the browser, to be made in J3 Bots. */
  const toAdd = new Set<PlanKey>();

  const bParentsOf = (key: PlanKey): ReadonlyArray<LinkedBookmarkId> => {
    if (isRootKey(key)) return browser.roots[rootOfKey(key)];
    const own = bOf.get(key);
    return own === undefined || bRemoved.has(own) ? [] : [own];
  };
  const jParentOf = (key: PlanKey): BookmarkId | undefined =>
    isRootKey(key) ? (key === BOOKMARKS_BAR ? BOOKMARKS_BAR : OTHER_BOOKMARKS) : jOf.get(key);

  /** The folders in the order they are walked, each before what it holds. */
  const folders: Array<PlanKey> = [];
  /** Each folder's own, as it ends. */
  const childrenOf = new Map<PlanKey, Array<PlanKey>>();
  const kindOf = new Map<PlanKey, "link" | "folder">();

  const walk: Array<PlanKey> = [BOOKMARKS_BAR, OTHER_BOOKMARKS];
  const walked = new Set<PlanKey>();
  while (walk.length > 0) {
    const folder = walk.shift();
    if (folder === undefined || walked.has(folder)) continue;
    walked.add(folder);
    folders.push(folder);
    const bParents = bParentsOf(folder);
    const jParent = jParentOf(folder);
    const newB = bChildren(bParents).filter(isNewB);
    const newJ = jParent === undefined ? [] : (jByParent.get(jParent) ?? []).filter(isNewJ);
    const free = [...newJ];
    for (const b of newB) {
      const at = free.findIndex(
        (j) =>
          j._tag === b._tag &&
          (b._tag === "link" && j._tag === "link"
            ? comparable(j.url) === comparable(b.url)
            : j.title === b.title),
      );
      const j = free[at];
      if (j !== undefined) {
        free.splice(at, 1);
        join(j.id, b.id, j.id);
        content.set(j.id, contentOf(b));
        setParent(j.id, folder);
        kindOf.set(j.id, b._tag);
        // What the browser's folder held is the matched folder's.
        const held = childIndex.get(browserKey(b.id)) ?? [];
        childIndex.delete(browserKey(b.id));
        for (const key of held) setParent(key, j.id);
      } else {
        const key = browserKey(b.id);
        join(key, b.id, undefined);
        toAdd.add(key);
        content.set(key, contentOf(b));
        setParent(key, folder);
        kindOf.set(key, b._tag);
      }
    }
    for (const j of free) {
      join(j.id, undefined, j.id);
      toMake.add(j.id);
      content.set(j.id, contentOf(j));
      setParent(j.id, folder);
      kindOf.set(j.id, j._tag);
    }
    // What this folder ends with: pairs whose folder it is, and what is new in it.
    const own = [
      ...new Set((childIndex.get(folder) ?? []).filter((key) => parentOf.get(key) === folder)),
    ];
    childrenOf.set(folder, own);
    for (const key of own) {
      const kind =
        kindOf.get(key) ?? (jNodes.get(key as BookmarkId)?._tag === "folder" ? "folder" : "link");
      kindOf.set(key, kind);
      if (kind === "folder") walk.push(key);
    }
  }

  // -------------------------------------------------------------------------
  // Each folder's order.

  const keyOfJ = (node: Bookmark): PlanKey => node.id;
  const keyOfBNode = (node: BrowserNode): PlanKey => keyOfB.get(node.id) ?? browserKey(node.id);
  const agreedOrder = new Map<PlanKey, Array<PlanKey>>();
  for (const pair of alive) {
    const list = agreedOrder.get(pair.agreed.parent) ?? [];
    list.push(pair.bookmarkId);
    agreedOrder.set(pair.agreed.parent, list);
  }
  for (const [parent, list] of agreedOrder)
    agreedOrder.set(
      parent,
      list.toSorted(
        (a, b) =>
          (agreedOf.get(a as BookmarkId)?.position ?? 0) -
          (agreedOf.get(b as BookmarkId)?.position ?? 0),
      ),
    );

  const orderOf = new Map<PlanKey, Array<PlanKey>>();
  const bSeqOf = (folder: PlanKey) => bChildren(bParentsOf(folder)).map(keyOfBNode);
  const jSeqOf = (folder: PlanKey) => {
    const parent = jParentOf(folder);
    return parent === undefined ? [] : (jByParent.get(parent) ?? []).map(keyOfJ);
  };
  for (const folder of folders) {
    const ends = new Set(childrenOf.get(folder) ?? []);
    const bSeq = bSeqOf(folder);
    const jSeq = jSeqOf(folder);
    const agreed = agreedOrder.get(folder) ?? [];
    const useB = reordered(bSeq, agreed) || !reordered(jSeq, agreed);
    const [first, second] = useB ? [bSeq, jSeq] : [jSeq, bSeq];
    const order = first.filter((key) => ends.has(key));
    for (const [at, key] of second.entries()) {
      if (!ends.has(key) || order.includes(key)) continue;
      let place = 0;
      for (let back = at - 1; back >= 0; back -= 1) {
        const before = order.indexOf(second[back] ?? "");
        if (before !== -1) {
          place = before + 1;
          break;
        }
      }
      order.splice(place, 0, key);
    }
    for (const key of ends) if (!order.includes(key)) order.push(key);
    orderOf.set(folder, order);
  }

  // -------------------------------------------------------------------------
  // J3 Bots' changes.

  const libraryChanges: Array<LibraryChange> = [];
  for (const folder of folders)
    for (const key of orderOf.get(folder) ?? []) {
      if (!toAdd.has(key)) continue;
      const made = content.get(key) ?? { title: "", url: null };
      libraryChanges.push({ _tag: "add", key, parent: folder, ...made });
    }
  for (const [key, ends] of content) {
    const id = jOf.get(key);
    const node = id === undefined ? undefined : jNodes.get(id);
    if (id !== undefined && node !== undefined && !sameContent(contentOf(node), ends))
      libraryChanges.push({ _tag: "edit", id, ...ends });
  }
  for (const folder of folders) {
    const order = orderOf.get(folder) ?? [];
    const parent = jParentOf(folder);
    const now = [
      ...(parent === undefined ? [] : (jByParent.get(parent) ?? []))
        .map(keyOfJ)
        .filter((key) => parentOf.get(key) === folder),
      ...order.filter((key) => toAdd.has(key)),
    ];
    if (now.length !== order.length || now.some((key, at) => order[at] !== key))
      libraryChanges.push({ _tag: "arrange", parent: folder, children: order });
  }
  for (const id of jRemoved) {
    const node = jNodes.get(id);
    if (node !== undefined && !jUnderRemoved(node.parent))
      libraryChanges.push({ _tag: "remove", id });
  }

  // -------------------------------------------------------------------------
  // The browser's changes.

  const browserChanges: Array<LinkedBookmarkChange> = [];
  const anchorOf = (key: PlanKey): LinkedBookmarkAnchor => {
    const own = bOf.get(key);
    return own !== undefined ? { _tag: "node", id: own } : { _tag: "made", ref: key as BookmarkId };
  };
  const placeOf = (folder: PlanKey): LinkedBookmarkFolder => {
    if (isRootKey(folder)) return { _tag: "root", root: rootOfKey(folder) };
    const own = bOf.get(folder);
    return own !== undefined
      ? { _tag: "node", id: own }
      : { _tag: "made", ref: folder as BookmarkId };
  };
  /** Where each node is in the browser as the changes go: its folder's order, simulated. */
  const simulated = new Map<PlanKey, Array<PlanKey>>();
  const sim = (folder: PlanKey) => {
    const known = simulated.get(folder);
    if (known !== undefined) return known;
    const made = bSeqOf(folder);
    simulated.set(folder, made);
    return made;
  };
  const bFolderOf = new Map<PlanKey, PlanKey>();
  for (const node of bNodes.values()) bFolderOf.set(keyOfBNode(node), bParentKey(node));
  const changedInB = new Set<PlanKey>();
  for (const folder of folders) {
    const order = orderOf.get(folder) ?? [];
    const ends = new Set(order);
    const here = sim(folder);
    for (const [at, key] of order.entries()) {
      const before = at === 0 ? null : (order[at - 1] ?? null);
      const after = before === null ? null : anchorOf(before);
      const from = bFolderOf.get(key);
      let fits = false;
      if (from === folder && bOf.has(key)) {
        const index = here.indexOf(key);
        let prior: PlanKey | null = null;
        for (let back = index - 1; back >= 0; back -= 1) {
          const candidate = here[back];
          if (candidate !== undefined && ends.has(candidate)) {
            prior = candidate;
            break;
          }
        }
        fits = index !== -1 && prior === before;
      }
      if (fits) continue;
      if (toMake.has(key)) {
        const made = content.get(key) ?? { title: "", url: null };
        browserChanges.push({
          _tag: "create",
          ref: key as BookmarkId,
          parent: placeOf(folder),
          after,
          title: made.title,
          ...(made.url === null ? {} : { url: made.url }),
        });
      } else {
        const id = bOf.get(key);
        if (id === undefined) continue;
        browserChanges.push({ _tag: "move", id, parent: placeOf(folder), after });
        if (from !== undefined && from !== folder) {
          const left = sim(from);
          const was = left.indexOf(key);
          if (was !== -1) left.splice(was, 1);
        }
      }
      changedInB.add(key);
      const was = here.indexOf(key);
      if (was !== -1) here.splice(was, 1);
      here.splice(before === null ? 0 : here.indexOf(before) + 1, 0, key);
      bFolderOf.set(key, folder);
    }
  }
  for (const [key, ends] of content) {
    const id = bOf.get(key);
    const node = id === undefined ? undefined : bNodes.get(id);
    if (id === undefined || node === undefined || sameContent(contentOf(node), ends)) continue;
    browserChanges.push({
      _tag: "update",
      id,
      title: ends.title,
      ...(ends.url === null ? {} : { url: ends.url }),
    });
    changedInB.add(key);
  }
  for (const id of bRemoved) {
    const node = bNodes.get(id);
    if (node !== undefined && !bUnderRemoved(node.parent))
      browserChanges.push({ _tag: "remove", id });
  }

  // -------------------------------------------------------------------------
  // The pairs as they end.

  const planned: Array<PlannedPair> = [];
  for (const folder of folders)
    for (const [position, key] of (orderOf.get(folder) ?? []).entries()) {
      const made = content.get(key);
      if (made === undefined) continue;
      const own = bOf.get(key);
      planned.push({
        key,
        browser:
          own === undefined ? { _tag: "made", ref: key as BookmarkId } : { _tag: "id", id: own },
        agreed: { parent: folder, position, ...made },
        pending: changedInB.has(key),
      });
    }
  return { library: libraryChanges, browser: browserChanges, pairs: planned, dropped };
};
