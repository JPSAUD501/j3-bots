// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopDownload } from "@j3-bots/desktop-bridge";
import { describe, expect, it } from "vite-plus/test";
import { downloadsProgress, downloadsShown, secondsLeft } from "./state";

const download = (
  state: DesktopDownload["state"],
  more: Partial<DesktopDownload> = {},
): DesktopDownload => ({
  id: `download-${state}`,
  name: "report.pdf",
  url: "https://example.com/report.pdf",
  received: 10,
  total: 10,
  speed: 0,
  state,
  danger: null,
  resumable: false,
  by: "bot",
  tab: null,
  at: 0,
  inDownloads: false,
  ...more,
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

  it("stays while a download is paused, or waits on the person's answer to a warning", () => {
    expect(downloadsShown({ downloads: [download("paused")], downloadsUnseen: false }, false)).toBe(
      true,
    );
    expect(
      downloadsShown(
        { downloads: [download("completed", { danger: "file" })], downloadsUnseen: false },
        false,
      ),
    ).toBe(true);
  });

  it("stays while the person holds the list, with nothing to show", () => {
    expect(downloadsShown({ downloads: [], downloadsUnseen: false }, true)).toBe(true);
  });
});

describe("the ring around the downloads button", () => {
  it("fills with what the downloads coming in received of them together", () => {
    expect(
      downloadsProgress([
        download("progressing", { received: 25, total: 100 }),
        download("progressing", { received: 75, total: 100 }),
        download("completed", { received: 0, total: 1_000 }),
      ]),
    ).toBe(0.5);
  });

  it("turns while one of them has no size, and is gone when none comes in", () => {
    expect(
      downloadsProgress([
        download("progressing", { received: 5, total: 10 }),
        download("progressing", { received: 5, total: 0 }),
      ]),
    ).toBe("unknown");
    expect(downloadsProgress([download("paused"), download("completed")])).toBeNull();
  });
});

describe("the time a download has left", () => {
  it("is what it lacks at the speed it comes in now, and unknown without a size or a speed", () => {
    expect(secondsLeft(download("progressing", { received: 0, total: 1_000, speed: 300 }))).toBe(4);
    expect(secondsLeft(download("progressing", { received: 0, total: 0, speed: 300 }))).toBeNull();
    expect(secondsLeft(download("paused", { received: 0, total: 1_000, speed: 300 }))).toBeNull();
  });
});
