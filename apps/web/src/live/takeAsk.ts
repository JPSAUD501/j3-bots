// SPDX-License-Identifier: AGPL-3.0-or-later
import { type J3Client, targetKey } from "@j3-bots/client-runtime";
import type { AppTarget, BotId } from "@j3-bots/contracts";
import type { BrowserAsk } from "@j3-bots/desktop-bridge";
import * as Option from "effect/Option";
import { askInComposer } from "../components/Composer";
import { appended, askedPage, askedText } from "./browserAsk";

/**
 * Adds what the person asks about a page of the desktop app's browser to the
 * draft of `botId`'s conversation, after what the draft holds or where the
 * caret last stood in it: the page as a chip, and an image's file right after
 * it. Answers whether it did; `full` when the draft asks about all the pages
 * a message can.
 */
export function takeAsk(
  j3: J3Client,
  botId: BotId,
  asked: BrowserAsk,
): "added" | "full" | "not-now" {
  const target: AppTarget = { _tag: "conversation", botId };
  const draftKey = targetKey(target);
  const draft = j3.drafts.get().get(draftKey);
  const image = asked.about._tag === "image" ? asked.about.file : null;
  const imageFile =
    image === null
      ? []
      : [{ name: image.name, body: new Blob([image.bytes.slice()], { type: image.type }) }];
  const page = j3.takesPages.get() ? askedPage(asked) : Option.none();
  if (Option.isSome(page)) {
    return askInComposer(
      draftKey,
      { text: draft?.text ?? "", pages: draft?.pages ?? [] },
      page.value,
      (at) => j3.askInDraft(target, page.value, at),
      imageFile.length === 0
        ? undefined
        : { count: imageFile.length, attach: (at) => j3.attachFiles(target, imageFile, at) },
    );
  }
  // A server that predates pages takes the page's address in the text.
  j3.setDraftText(target, appended(draft?.text ?? "", askedText(asked)), draft?.mentions ?? []);
  if (imageFile.length > 0) j3.attachFiles(target, imageFile);
  return "added";
}
