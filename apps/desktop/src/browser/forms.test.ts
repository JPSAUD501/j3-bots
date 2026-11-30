// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vite-plus/test";
import { cardShareOf, frameAsked } from "./forms.ts";

const SHOP = "https://shop.example.test";
const PAY = "https://pay.example.test";
const ADS = "https://ads.example.test";

describe("how much of a card a frame of the page takes", () => {
  it("is all of it in a frame of the origin the person asked from", () => {
    // The person clicked in the payment provider's number field.
    expect(cardShareOf({ origin: PAY, policy: false }, PAY, SHOP)).toBe("all");
    expect(cardShareOf({ origin: SHOP, policy: false }, SHOP, SHOP)).toBe("all");
  });

  it("is nothing in another site's frame when the person asked from the top page, unless its document turns autofill on", () => {
    // What every frame says today: Chromium leaves the `autofill` feature off.
    expect(cardShareOf({ origin: PAY, policy: false }, SHOP, SHOP)).toBe("none");
    expect(cardShareOf({ origin: PAY, policy: true }, SHOP, SHOP)).toBe("all");
  });

  it("is the name and expiry alone in the top page's frames, when the person asked from another frame", () => {
    expect(cardShareOf({ origin: SHOP, policy: false }, PAY, SHOP)).toBe("plain");
  });

  it("is nothing in a third origin's frame when the person asked from another frame", () => {
    expect(cardShareOf({ origin: ADS, policy: true }, PAY, SHOP)).toBe("none");
  });
});

describe("the frame a card the person confirmed goes into", () => {
  const asked = { session: "pay-session", frame: "F1", origin: PAY };

  it("is the frame they clicked into, while it shows the origin it had then", () => {
    const frames = [{ session: "", frame: "TOP", origin: SHOP }, asked];
    expect(frameAsked(frames, asked)).toBe(asked);
  });

  it("is none once the page sent that frame to another origin, in the same process or not", () => {
    expect(frameAsked([{ ...asked, origin: ADS }], asked)).toBeUndefined();
    expect(frameAsked([{ ...asked, frame: "F2" }], asked)).toBeUndefined();
    expect(frameAsked([{ ...asked, session: "other" }], asked)).toBeUndefined();
  });

  it("is none for a frame of an origin a card never goes to", () => {
    const plain = { session: "", frame: "F3", origin: "http://shop.example.test" };
    expect(frameAsked([plain], plain)).toBeUndefined();
  });
});
