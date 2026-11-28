// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  dataIconFile,
  fetchIconFile,
  type IconFile,
  IconUnreached,
  makeSiteIcons,
} from "./icons.ts";

const drawn = (name: string) => `data:image/png;base64,${btoa(name)}`;
const file: IconFile = { type: "image/png", bytes: new Uint8Array([1, 2, 3]) };

/** A host's fetching and drawing, counted: each icon file draws as the address it came from. */
const host = () => {
  const fetched: Array<string> = [];
  let drawing = "";
  return {
    fetched,
    fetch: (url: string) =>
      Effect.sync(() => {
        fetched.push(url);
        drawing = url;
        return url.includes("missing") ? null : file;
      }),
    draw: () => Effect.sync(() => (drawing.includes("unreadable") ? null : drawn(drawing))),
  };
};

describe("a host's site icons", () => {
  it.effect("draws the first icon a page names that comes, and keeps it for its site", () =>
    Effect.gen(function* () {
      const icons = makeSiteIcons();
      const { fetch, draw, fetched } = host();
      const candidates = [
        "https://bakery.example/missing.png",
        "https://bakery.example/unreadable.ico",
        "https://bakery.example/icon.svg",
      ];
      const icon = yield* icons.resolve({
        pageUrl: "https://bakery.example/orders",
        candidates,
        fetch,
        draw,
      });
      assert.strictEqual(icon, drawn("https://bakery.example/icon.svg"));
      assert.strictEqual(icons.known("https://bakery.example/menu"), icon);

      // Another page of the site that names the same icons fetches nothing again.
      yield* icons.resolve({ pageUrl: "https://bakery.example/menu", candidates, fetch, draw });
      assert.strictEqual(fetched.length, 3);
    }),
  );

  it.effect("fetches a site's icon again once its pages name another", () =>
    Effect.gen(function* () {
      const icons = makeSiteIcons();
      const { fetch, draw } = host();
      const pageUrl = "https://bakery.example/";
      yield* icons.resolve({ pageUrl, candidates: ["https://bakery.example/a.png"], fetch, draw });
      const next = yield* icons.resolve({
        pageUrl,
        candidates: ["https://bakery.example/b.png"],
        fetch,
        draw,
      });
      assert.strictEqual(next, drawn("https://bakery.example/b.png"));
    }),
  );

  it.effect("keeps a site with no icon that draws as having none, without fetching it again", () =>
    Effect.gen(function* () {
      const icons = makeSiteIcons();
      const { fetch, draw, fetched } = host();
      const input = {
        pageUrl: "https://news.example/",
        candidates: ["https://news.example/missing.ico"],
        fetch,
        draw,
      };
      assert.isNull(yield* icons.resolve(input));
      assert.isNull(yield* icons.resolve(input));
      assert.strictEqual(fetched.length, 1);
    }),
  );

  it.effect("tries a site's icon again when it did not come, rather than taking it as none", () =>
    Effect.gen(function* () {
      const icons = makeSiteIcons();
      const { fetch, draw } = host();
      let reachable = false;
      const input = {
        pageUrl: "https://news.example/",
        candidates: ["https://news.example/icon.png"],
        fetch: (url: string) => (reachable ? fetch(url) : Effect.fail(new IconUnreached())),
        draw,
      };
      assert.isNull(yield* icons.resolve(input));
      reachable = true;
      assert.strictEqual(yield* icons.resolve(input), drawn("https://news.example/icon.png"));
    }),
  );

  it.effect("forgets the site used least recently once it keeps its number of sites", () =>
    Effect.gen(function* () {
      const icons = makeSiteIcons(2);
      const { fetch, draw } = host();
      const keep = (site: string) =>
        icons.resolve({
          pageUrl: `https://${site}.example/`,
          candidates: [`https://${site}.example/icon.png`],
          fetch,
          draw,
        });
      yield* keep("one");
      yield* keep("two");
      // Using a site's icon again makes it the most recent.
      yield* keep("one");
      yield* keep("three");
      assert.isNotNull(icons.known("https://one.example/"));
      assert.isNull(icons.known("https://two.example/"));
      assert.isNotNull(icons.known("https://three.example/"));
    }),
  );
});

describe("an icon in a data: address", () => {
  it("reads base64 and text alike, and refuses what is no image", () => {
    assert.deepStrictEqual(
      dataIconFile("data:image/png;base64,AQID")?.bytes,
      new Uint8Array([1, 2, 3]),
    );
    assert.strictEqual(
      new TextDecoder().decode(dataIconFile("data:image/svg+xml,%3Csvg%2F%3E")?.bytes),
      "<svg/>",
    );
    assert.isNull(dataIconFile("data:text/html;base64,AQID"));
    assert.isNull(dataIconFile("data:image/png;base64,%%%"));
  });
});

describe("an icon file a host fetches", () => {
  const response = (body: ReadableStream<Uint8Array>) =>
    new Response(body, { headers: { "content-type": "image/png; charset=binary" } });

  it.effect("goes without the person's sign-ins, and is given up past its cap", () =>
    Effect.gen(function* () {
      const asked: Array<RequestInit> = [];
      let cancelled = false;
      const endless = new ReadableStream<Uint8Array>({
        pull: (controller) => controller.enqueue(new Uint8Array(64 * 1024)),
        cancel: () => {
          cancelled = true;
        },
      });
      const file = yield* fetchIconFile(async (_url, init) => {
        asked.push(init);
        return response(endless);
      }, "https://bakery.example/icon.png");
      assert.isNull(file);
      assert.isTrue(cancelled);
      assert.strictEqual(asked[0]?.credentials, "omit");

      const small = yield* fetchIconFile(
        async () => response(new Blob([new Uint8Array([1, 2, 3])]).stream()),
        "https://bakery.example/icon.png",
      );
      assert.deepStrictEqual(small, { type: "image/png", bytes: new Uint8Array([1, 2, 3]) });
    }),
  );
});
