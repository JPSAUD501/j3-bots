// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { type ChromeBookmark, linkedBookmarksOf } from "./bookmarks.ts";

const folder = (
  id: string,
  title: string,
  children: ReadonlyArray<ChromeBookmark>,
  folderType?: string,
): ChromeBookmark => ({
  id,
  title,
  children: children.map((child, index) => ({ ...child, index })),
  ...(folderType === undefined ? {} : { folderType }),
});
const link = (id: string, title: string, url: string): ChromeBookmark => ({ id, title, url });

describe("the bookmarks J3 Link keeps in step", () => {
  it("keeps the bar's and the other bookmarks' web pages and named folders, nothing else", () => {
    const tree = [
      folder("0", "", [
        folder(
          "1",
          "Bookmarks bar",
          [
            link("10", "  Docs  ", "https://docs.example/"),
            link("11", "Settings", "chrome://settings/"),
            folder("12", "", [link("13", "Inside", "https://inside.example/")]),
            folder("14", "Work", [link("15", "Mail", "https://mail.example/")]),
          ],
          "bookmarks-bar",
        ),
        folder("2", "Other bookmarks", [], "other"),
        folder("3", "Mobile bookmarks", [link("16", "Phone", "https://phone.example/")], "mobile"),
      ]),
    ];
    expect(linkedBookmarksOf(tree)).toEqual({
      roots: { bar: ["1"], other: ["2"] },
      nodes: [
        {
          _tag: "link",
          id: "10",
          parent: "1",
          index: 0,
          title: "Docs",
          url: "https://docs.example/",
        },
        { _tag: "folder", id: "14", parent: "1", index: 3, title: "Work" },
        {
          _tag: "link",
          id: "15",
          parent: "14",
          index: 0,
          title: "Mail",
          url: "https://mail.example/",
        },
      ],
    });
  });

  it("finds the roots by their ids in a Chrome before 134, and keeps nothing without both", () => {
    const old = [folder("0", "", [folder("1", "Bar", []), folder("2", "Other", [])])];
    expect(linkedBookmarksOf(old)?.roots).toEqual({ bar: ["1"], other: ["2"] });
    expect(linkedBookmarksOf([folder("0", "", [folder("1", "Bar", [])])])).toBeUndefined();
  });
});
