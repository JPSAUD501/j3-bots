// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { launchOf } from "./bridge";

// What Telegram opens a Mini App with, after `#`: its proof of who opened it,
// encoded once more, and its colors as JSON.
const hashOf = (params: Record<string, string>) => `#${new URLSearchParams(params).toString()}`;

describe("launchOf", () => {
  it("reads Telegram's proof as Telegram signed it", () => {
    const initData = "query_id=AAH&user=%7B%22id%22%3A7%7D&auth_date=1700000000&hash=ab+cd";
    expect(launchOf(hashOf({ tgWebAppData: initData, tgWebAppVersion: "9.1" })).initData).toBe(
      initData,
    );
  });

  it("has no proof on a page Telegram did not open", () => {
    expect(launchOf("")).toEqual({ initData: null, appearance: null });
    expect(launchOf(hashOf({ tgWebAppData: "" })).initData).toBeNull();
  });

  it("takes its appearance from Telegram's background", () => {
    const appearance = (bg_color: string) =>
      launchOf(hashOf({ tgWebAppThemeParams: JSON.stringify({ bg_color }) })).appearance;
    expect(appearance("#17212b")).toBe("dark");
    expect(appearance("#ffffff")).toBe("light");
    expect(appearance("white")).toBeNull();
    expect(launchOf(hashOf({ tgWebAppThemeParams: "{not json" })).appearance).toBeNull();
  });
});
