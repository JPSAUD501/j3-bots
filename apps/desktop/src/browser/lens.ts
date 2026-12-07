// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LoadURLOptions } from "electron";

// Search image with Google, as Chrome's page menu does: the image's file is
// sent to Google Lens, which answers with its search for it. The file, not
// its address, so an image behind the page's sign-in is searched as shown.
// Lens takes it as a form's file, `encoded_image`, and redirects to the
// search (Verified on 2026-12-07: a PNG sent so answered 303 to its search).

const LENS_UPLOAD = "https://lens.google.com/v3/upload";

/**
 * What a tab loads to search for `image` with Lens: the address, and the
 * form it posts, its parts parted by `boundary`, random, so no file holds it.
 */
export const lensSearch = (
  image: { readonly name: string; readonly type: string; readonly bytes: Uint8Array },
  boundary: string,
): { readonly url: string; readonly options: LoadURLOptions } => {
  const head = new TextEncoder().encode(
    `--${boundary}\r\nContent-Disposition: form-data; name="encoded_image"; filename="${image.name.replaceAll('"', "")}"\r\nContent-Type: ${image.type}\r\n\r\n`,
  );
  const tail = new TextEncoder().encode(`\r\n--${boundary}--\r\n`);
  const url = new URL(LENS_UPLOAD);
  url.searchParams.set("ep", "ccm");
  url.searchParams.set("st", "0");
  return {
    url: url.href,
    options: {
      postData: [{ type: "rawData", bytes: Buffer.concat([head, image.bytes, tail]) }],
      extraHeaders: `Content-Type: multipart/form-data; boundary=${boundary}`,
    },
  };
};
