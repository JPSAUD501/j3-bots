// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserExtensionId, BrowserExtensionReview } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import { localizedManifest } from "./localize.ts";
import { apiPermissionsOf, type ExtensionManifest, hostAccessOf, lacksOf } from "./manifest.ts";

// What the person is asked about an extension from the Chrome Web Store
// before it is added (decision 0129), read from its own package: on the
// desktop, by its review over the browser's window; on the server, by a
// bot's card. One reading, so the card shows what the review does.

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
