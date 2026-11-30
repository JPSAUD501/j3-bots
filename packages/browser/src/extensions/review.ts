// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type BrowserExtensionCard,
  type BrowserExtensionId,
  type BrowserExtensionReview,
  LANGUAGES,
} from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import { localizedManifest } from "./localize.ts";
import { apiPermissionsOf, type ExtensionManifest, hostAccessOf, lacksOf } from "./manifest.ts";

// What the person is asked about an extension from the Chrome Web Store
// before it is added (decision 0129), read from its own package: on the
// desktop, by its review over the browser's window; for a bot's card, by
// the server, or by a desktop that has one a bot asks to remove. One
// reading, so the card shows what the review does.

const text = (value: string, max: number) => value.slice(0, max);

/**
 * The review of the extension `id` unpacked in `folder`, whose manifest is
 * `manifest`, for a person who reads `language`. `icon` is its icon as the
 * caller draws it, null for none.
 */
export const reviewOf = Effect.fn("extensions.reviewOf")(function* (input: {
  readonly id: BrowserExtensionId;
  readonly folder: string;
  readonly manifest: ExtensionManifest;
  readonly language: string;
  readonly icon: string | null;
}) {
  const named = yield* localizedManifest(input.folder, input.manifest, input.language);
  const permissions = apiPermissionsOf(input.manifest);
  return {
    id: input.id,
    name: text(named.name, 256),
    version: text(input.manifest.version, 64),
    description: text(named.description, 1024),
    icon: input.icon,
    permissions: permissions.slice(0, 200).map((each) => text(each, 128)),
    hosts: hostAccessOf(input.manifest)
      .slice(0, 200)
      .map((each) => text(each, 1024)),
    ...lacksOf(permissions, true),
  } satisfies BrowserExtensionReview;
});

/**
 * The card a bot's ask shows of the extension `id` unpacked in `folder`:
 * its review, its name and description in each language J3 Bots speaks.
 */
export const cardOf = Effect.fn("extensions.cardOf")(function* (input: {
  readonly id: BrowserExtensionId;
  readonly folder: string;
  readonly manifest: ExtensionManifest;
  readonly icon: string | null;
}) {
  const [first, ...rest] = yield* Effect.forEach(LANGUAGES, (language) =>
    Effect.map(reviewOf({ ...input, language }), (review) => ({ language, review })),
  );
  if (first === undefined) return yield* Effect.die("J3 Bots speaks no language.");
  const { review } = first;
  const textOf = (each: typeof first) => ({
    language: each.language,
    name: each.review.name,
    description: each.review.description,
  });
  return {
    id: input.id,
    version: review.version,
    icon: review.icon,
    texts: [textOf(first), ...rest.map(textOf)],
    permissions: review.permissions,
    hosts: review.hosts,
    missing: review.missing,
    onServer: review.onServer,
  } satisfies BrowserExtensionCard;
});
