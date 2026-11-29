// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopDownload } from "@j3-bots/desktop-bridge";
import { describe, expect, it } from "vite-plus/test";
import { downloadsShown } from "./state";

const download = (state: DesktopDownload["state"]): DesktopDownload => ({
  id: `download-${state}`,
  name: "report.pdf",
  received: 10,
  total: 10,
  state,
  by: "bot",
  tab: null,
  at: 0,
  inDownloads: false,
});

describe("the downloads button", () => {
  it("shows while a download comes in, seen or not", () => {
    expect(
      downloadsShown({ downloads: [download("progressing")], downloadsUnseen: false }, false),
    ).toBe(true);
  });

  it("shows a download that ended until the person sees it, then goes", () => {
    const ended = [download("completed"), download("interrupted")];
    expect(downloadsShown({ downloads: ended, downloadsUnseen: true }, false)).toBe(true);
    expect(downloadsShown({ downloads: ended, downloadsUnseen: false }, false)).toBe(false);
  });

  it("stays while the person holds the list, with nothing to show", () => {
    expect(downloadsShown({ downloads: [], downloadsUnseen: false }, true)).toBe(true);
  });
});
