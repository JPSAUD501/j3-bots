# 0156: The server makes a photo's preview, in WebAssembly

**Status:** Accepted for 0.24.

## Context

A photo in a conversation shows in a frame of 240 by 176 CSS pixels, or as a 40-pixel thumbnail in a card or a chip. Until 0.24 every client drew it from the file itself: a phone's photo of 2 to 5 MB, a screenshot or an image a bot made, fetched whole for every bubble. On a phone over a mobile link, a screen of eight photos was about 3.9 MB and took about 11 seconds to show (the speed bench's phone profile, measured in the pull request that made this). The photo itself is wanted only when it is opened.

A smaller image has to be made from the file by decoding it, so something must decode JPEG, PNG and WebP, apply the Exif orientation a camera writes (a browser shows a photo turned by it), and leave out the metadata: a photo's Exif can carry where it was taken, which a preview has no reason to repeat. It has to work for every image already stored and for the ones a bot makes, not only for what a client uploads from now on.

The server runs as a bundled Node program, from a release archive for Linux on x64 and arm64 (a Raspberry Pi among them, updated by `j3-bots update`), and as each desktop package's server runtime on Linux, Windows and macOS ([0015](0015-a-release-is-a-self-contained-archive.md)). The bundle carries no native module: only plain JavaScript packages with no dependencies of their own sit beside it, and the project has removed native ones before rather than build them per platform.

## Decision

**The server makes each photo's preview once, with codecs compiled to WebAssembly, in a worker thread of its own, and keeps it beside the photo's bytes for good. Clients draw a photo from its preview, and fetch the photo itself only when it is opened.**

- **A preview** is a WebP at most 480 pixels on its longest edge, never larger than the photo, turned upright by its Exif orientation, at quality 75, with nothing but its pixels: no Exif, no XMP, no color profile. A GIF or an animated WebP stays as it is, since a preview would stand still; so does an image over 50 megapixels, whose decoded pixels would not fit in the server's memory, and bytes that do not decode. 480 pixels covers the bubble's frame at twice its CSS size for a landscape photo; a portrait one is slightly enlarged in it on a screen of high density, which a bubble that is not the photo can afford.
- **The codecs are jSquash's** (`@jsquash/jpeg`, `@jsquash/png`, `@jsquash/webp`, Apache-2.0): Squoosh's builds of MozJPEG, libwebp and Rust's png, about 830 KB of WebAssembly that runs the same on every platform Node does. The build copies their `.wasm` files beside the bundle (`codecs/`); their code is bundled as any other dependency is, and their licenses reach `THIRD_PARTY_NOTICES` with it. The downscale is J3 Bots' own: an average of what each pixel of the preview covers, weighted by alpha.
- **In a worker thread** (`previewWorker.mjs`), because a decode is synchronous and would hold the server's event loop for as long as it takes. One preview is made at a time; the worker starts when one is asked for and ends after 30 seconds without another, which gives back the memory WebAssembly does not release otherwise.
- **Made as a photo is stored**, after its transaction commits, in the background, and when one is first asked for that has none (a photo stored before 0.24, an import's, or one whose making failed), while that request waits. It is kept beside its blob, `<blob>.preview-<version>.webp`, removed with it, and left out of an export.
- **Served at its own address**, `GET /attachments/:id/preview/<version>`, with the same token as the file and the same `Cache-Control` ([Server: attachments](../architecture/server.md#attachments)). The version is in the address, so a later change to how previews are made is a new address, never a changed answer. A client asks for one only from a server whose `ServerInfo` names `attachmentPreviews`, and takes whichever version it names; against an older server it fetches the photo, as before. No protocol version changes.

## Consequences

- **A screen of photos costs a few dozen KB instead of a few MB.** Six 4K photographs of 1.4 to 5.6 MB gave previews of 4 to 40 KB. The numbers for a phone are in the pull request that made this.
- **Making one takes the server's time, once per photo.** On a laptop's Core i7-7700HQ, a 4K JPEG takes 0.26 to 0.71 s, the first after the worker starts the longest, as the codecs compile. A Raspberry Pi 4 is estimated at about three times that, around 1.5 s (**Assumed**, not measured). The first request for an old photo waits for it; a photo sent from 0.24 on usually has its preview before anyone asks.
- **Memory while one is made.** A 12-megapixel photo decodes to 48 MB of pixels, held in the worker with the codecs' heaps until it ends. Over 50 megapixels the photo is sent as it is instead.
- **The disk holds a preview beside each photo**, a few dozen KB against the photo's megabytes.
- **The release grows** by the codecs' WebAssembly and their glue, under 1 MB.

## Rejected

- **sharp** (libvips, native). It is faster, but it is a native module with a prebuilt binary per platform and libc, plus packages of its own: the release would carry a binary per archive and per desktop runtime, built or fetched for each, which the bundle carries none of today, and a Raspberry Pi updated by `j3-bots update` would depend on the binary matching it.
- **wasm-vips** (libvips in WebAssembly). One package for every format, but its first call took 5.6 s and it used 382 MB of memory on the same laptop, and every call after about 280 ms: too heavy for a server that runs on a Pi beside the bots.
- **Clients make the preview.** A client that receives a photo would need the whole photo to make it, which is the cost this removes. A client that sends one could make one first, but a photo a bot makes, one Telegram brings and every one already stored would have none.
- **A tiny placeholder inline in the message** (a blurred few bytes drawn before the preview arrives). The bubble's frame is already fixed, so nothing moves while it loads, and a placeholder would have to be stored with each attachment and made for every old one. Not worth it for a preview of a few dozen KB.
