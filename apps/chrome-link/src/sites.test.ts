// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { shareableSite, siteOfAccess } from "./sites.ts";

// Which sites a person can share, as the server's sign-ins name them.

describe("a site J3 Link shares", () => {
  it("is a page's own site under a private suffix, not every site under it", () => {
    expect(shareableSite("https://myapp.vercel.app/dashboard")).toBe("myapp.vercel.app");
    expect(shareableSite("https://docs.myapp.github.io/")).toBe("myapp.github.io");
    expect(shareableSite("https://mail.example.co.uk/")).toBe("example.co.uk");
    expect(shareableSite("https://vercel.app/")).toBeUndefined();
  });

  it("is never an address or localhost, however the browser gave access to it", () => {
    expect(siteOfAccess("https://example.com/*")).toBe("example.com");
    expect(siteOfAccess("https://localhost/*")).toBeUndefined();
    expect(siteOfAccess("https://127.0.0.1/*")).toBeUndefined();
    expect(siteOfAccess("https://[::1]/*")).toBeUndefined();
    expect(siteOfAccess("https://mail.example.com/*")).toBeUndefined();
  });
});
