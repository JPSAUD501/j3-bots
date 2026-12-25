// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Attachment, WorkImageId } from "@j3-bots/contracts";
import { showsImage } from "@j3-bots/client-runtime/presentation";
import { createContext, type ReactNode, use, useEffect, useEffectEvent, useState } from "react";

/** An image's bytes as they were fetched. */
export interface FetchedImage {
  readonly blob: Blob;
  /** Of a preview: the longest edge of the photo itself, in pixels; null when it is not known. */
  readonly photoEdge: number | null;
}

/** An image the page holds: its address in this page, and what was said of it as it was fetched. */
interface Kept extends Pick<FetchedImage, "photoEdge"> {
  readonly url: string;
}

/** A file's image, as the page draws it: an address of its bytes in this page, or why there is none. */
export type ImageState =
  | { readonly _tag: "loading" }
  | ({ readonly _tag: "shown" } & Kept)
  | { readonly _tag: "failed" };

/**
 * An image the page draws: a file's, which shows as an image only when its
 * type and size let it (`showsImage`), or one a step of a bot's work looked at.
 */
export type ImageSource =
  | { readonly _tag: "file"; readonly attachment: Attachment }
  | { readonly _tag: "work"; readonly id: WorkImageId };

/**
 * An image as the page draws it: one it opens, or a photo in a bubble, a
 * chip or the composer, which is its small preview (`J3Client.preview`). The
 * photo itself is fetched only when it is opened.
 */
export type DrawnImage =
  | ImageSource
  | { readonly _tag: "preview"; readonly attachment: Attachment };

const keyOf = (source: DrawnImage) =>
  source._tag === "work" ? `work:${source.id}` : `${source._tag}:${source.attachment.id}`;

/** Each image the page has drawn, by its source. */
interface ImageCache {
  readonly peek: (source: DrawnImage) => Kept | undefined;
  readonly load: (source: DrawnImage) => Promise<Kept | null>;
}

// The most images the page keeps in hand; the oldest one drawn goes first.
const KEPT = 64;

function imageCache(fetch: (source: DrawnImage) => Promise<FetchedImage | null>): ImageCache {
  const shown = new Map<string, Kept>();
  const loading = new Map<string, Promise<Kept | null>>();
  const keep = (key: string, image: Kept) => {
    shown.delete(key);
    shown.set(key, image);
    for (const [old, { url }] of shown) {
      if (shown.size <= KEPT) break;
      shown.delete(old);
      URL.revokeObjectURL(url);
    }
  };
  return {
    peek: (source) => {
      const key = keyOf(source);
      const image = shown.get(key);
      if (image !== undefined) keep(key, image);
      return image;
    },
    load: (source) => {
      const key = keyOf(source);
      const known = shown.get(key);
      if (known !== undefined) return Promise.resolve(known);
      const pending = loading.get(key);
      if (pending !== undefined) return pending;
      const next = fetch(source).then(
        (fetched) => {
          loading.delete(key);
          if (fetched === null) return null;
          const image = {
            url: URL.createObjectURL(fetched.blob),
            photoEdge: fetched.photoEdge,
          };
          keep(key, image);
          return image;
        },
        () => {
          loading.delete(key);
          return null;
        },
      );
      loading.set(key, next);
      return next;
    },
  };
}

const ImagesContext = createContext<ImageCache | null>(null);

/**
 * Draws images from their bytes, which `fetch` gets with this device's
 * credential: an image's address is never the server's, which would need the
 * credential in it. Without it, as in the gallery, no image shows.
 */
export function AttachmentImagesProvider({
  fetch,
  children,
}: {
  fetch: (source: DrawnImage) => Promise<FetchedImage | null>;
  children: ReactNode;
}) {
  const [cache] = useState(() => imageCache(fetch));
  return <ImagesContext value={cache}>{children}</ImagesContext>;
}

/** The image of `source`, or null when it shows none or nothing draws images here. */
export function useImage(source: DrawnImage | null): ImageState | null {
  const cache = use(ImagesContext);
  const shows =
    cache !== null && source !== null && (source._tag === "work" || showsImage(source.attachment));
  const key = source === null ? null : keyOf(source);
  const [state, setState] = useState<{
    readonly key: string | null;
    readonly image: ImageState;
  }>(() => {
    const kept = shows && source !== null ? cache.peek(source) : undefined;
    return { key, image: kept === undefined ? { _tag: "loading" } : { _tag: "shown", ...kept } };
  });
  // A new source object with the same key is the same image: only a new key asks again.
  const sourceNow = useEffectEvent(() => source);
  useEffect(() => {
    const asked = sourceNow();
    if (!shows || asked === null) return;
    let current = true;
    void cache.load(asked).then((kept) => {
      if (current) {
        setState({
          key,
          image: kept === null ? { _tag: "failed" } : { _tag: "shown", ...kept },
        });
      }
    });
    return () => {
      current = false;
    };
  }, [cache, shows, key]);
  if (!shows) return null;
  return state.key === key ? state.image : { _tag: "loading" };
}

/**
 * The image of `attachment` as a bubble shows it, its preview, when it shows
 * as one (`showsImage`); null for a file that does not, or when nothing draws
 * images here.
 */
export function useAttachmentImage(attachment: Attachment | null): ImageState | null {
  return useImage(attachment === null ? null : { _tag: "preview", attachment });
}
