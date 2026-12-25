// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment happy-dom
import { type Attachment, AttachmentId } from "@j3-bots/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createTestRoot } from "../app/testRoot";
import { AttachmentImagesProvider, type DrawnImage } from "./attachmentImages";
import { MessageFile } from "./FileCard";
import { ImageViewer } from "./ImageViewer";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const photo: Attachment = {
  id: AttachmentId.make("att_photo"),
  name: "beach.jpg",
  mediaType: "image/jpeg",
  size: 4_000_000,
};

let root: Root;
let container: HTMLDivElement;
const fetched: Array<DrawnImage> = [];
const fetch = (image: DrawnImage) => {
  fetched.push(image);
  return Promise.resolve({ blob: new Blob([], { type: "image/webp" }), photoEdge: null });
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  fetched.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createTestRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("a photo in a conversation", () => {
  it("is drawn from its preview, and only opening it fetches the photo itself", async () => {
    const render = (opened: boolean) =>
      root.render(
        <AttachmentImagesProvider fetch={fetch}>
          <MessageFile attachment={photo} onOpen={() => {}} />
          <ImageViewer
            image={opened ? { _tag: "file", attachment: photo } : null}
            onClose={() => {}}
            onSave={() => {}}
          />
        </AttachmentImagesProvider>,
      );

    await act(async () => render(false));
    expect(fetched).toEqual([{ _tag: "preview", attachment: photo }]);

    await act(async () => render(true));
    expect(fetched).toEqual([
      { _tag: "preview", attachment: photo },
      { _tag: "file", attachment: photo },
    ]);
  });

  it("says that it cannot be shown when its bytes are no image", async () => {
    await act(async () =>
      root.render(
        <AttachmentImagesProvider fetch={fetch}>
          <ImageViewer
            image={{ _tag: "file", attachment: photo }}
            onClose={() => {}}
            onSave={() => {}}
          />
        </AttachmentImagesProvider>,
      ),
    );
    const whole = document.querySelector(`img[alt="${photo.name}"]`);
    act(() => void whole?.dispatchEvent(new Event("error")));
    expect(document.querySelector("[role=status]")?.className).not.toContain("sr-only");
  });
});
