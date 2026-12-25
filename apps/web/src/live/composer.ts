// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Addressing,
  type Draft,
  type DraftSendResult,
  type J3Client,
  targetKey,
  type WindowContext,
} from "@j3-bots/client-runtime";
import type { AppTarget } from "@j3-bots/contracts";
import { useReadable } from "@j3-bots/client-runtime/react";
import { useI18n } from "../app/context";
import type { ShellData, ShellIntents } from "../shell/data";
import { desktop } from "./desktop";
import { note } from "../lib/moments";
import { useDictationSource } from "./dictation";
import { openMicrophone } from "./microphone";

const blankDraft: Draft = {
  text: "",
  mentions: [],
  quotes: [],
  pages: [],
  files: [],
  sending: false,
};

/** What a conversation's composer shows and asks for, the same wherever the conversation shows. */
export interface ComposerSource {
  readonly data: Pick<
    ShellData,
    | "draft"
    | "offer"
    | "draftsLoading"
    | "draftsFailed"
    | "draftNotSaved"
    | "replyAside"
    | "conversationMentions"
    | "quotes"
    | "quoteComments"
    | "suggestReplies"
  >;
  readonly intents: Pick<
    ShellIntents,
    | "setDraftText"
    | "attachFiles"
    | "detachFile"
    | "quoteInDraft"
    | "unquoteInDraft"
    | "unaskInDraft"
    | "sendDraft"
    | "retryDrafts"
    | "restoreDraft"
    | "dismissDraftOffer"
    | "setReplyAside"
    | "connectorPrompts"
    | "renderPrompt"
    | "dictation"
  >;
  /**
   * Sends the draft of `target`, with `context` when the window the
   * operator was looking at goes with it; telling the operator when it
   * could not go.
   */
  readonly send: (
    target: AppTarget,
    addressing: Addressing | undefined,
    context?: Promise<WindowContext | undefined>,
  ) => Promise<DraftSendResult>;
}

/**
 * The drafts `j3` keeps on this device, and what the composer does with
 * them, dictation included; `say` tells the operator when a message could
 * not be kept.
 */
export function useComposerSource(
  j3: J3Client,
  say: (text: string) => void,
  /** Opens Settings → Voice, where it is at hand. */
  openVoiceSettings?: () => void,
): ComposerSource {
  const { t } = useI18n();
  const drafts = useReadable(j3.drafts);
  const offers = useReadable(j3.draftOffers);
  const draftsLoading = useReadable(j3.draftsSwitching);
  const draftsFailed = useReadable(j3.draftsReadFailed);
  const notSaved = useReadable(j3.draftsNotSaved);
  const repliesAside = useReadable(j3.repliesAside);
  const conversationMentions = useReadable(j3.conversationMentions);
  const quotes = useReadable(j3.quotes);
  const quoteComments = useReadable(j3.quoteComments);
  const settings = useReadable(j3.settings);
  const dictation = useDictationSource({
    voice: j3.voice,
    settings: settings._tag === "ready" ? settings.value.voice : null,
    microphone: openMicrophone,
    app: desktop === null ? "browser" : "desktop",
    setUp: openVoiceSettings,
  });
  const send: ComposerSource["send"] = (target, addressing, context) => {
    note({ _tag: "sent", target });
    return j3.sendDraft(target, addressing, context).then((result) => {
      if (result === "not-kept") say(t("composer.notKept"));
      if (result === "picture-failed") say(t("quickAccess.picture.notSent"));
      return result;
    });
  };
  return {
    data: {
      draft: (asked) => drafts.get(targetKey(asked)) ?? blankDraft,
      offer: (asked) => offers.get(targetKey(asked)) ?? null,
      draftsLoading,
      draftsFailed,
      draftNotSaved: (asked) => notSaved.has(targetKey(asked)),
      replyAside: (asked) => repliesAside.get(targetKey(asked)) ?? null,
      conversationMentions,
      quotes,
      quoteComments,
      suggestReplies: settings._tag === "ready" && settings.value.suggestReplies === true,
    },
    intents: {
      setDraftText: j3.setDraftText,
      attachFiles: (asked, picked, at) =>
        j3.attachFiles(
          asked,
          picked.map((file) => ({ name: file.name, body: file })),
          at,
        ),
      detachFile: j3.detachFile,
      quoteInDraft: j3.quoteInDraft,
      unquoteInDraft: j3.unquoteInDraft,
      unaskInDraft: j3.unaskInDraft,
      restoreDraft: j3.restoreDraft,
      retryDrafts: j3.retryDrafts,
      dismissDraftOffer: j3.dismissDraftOffer,
      setReplyAside: j3.setReplyAside,
      sendDraft: (asked, addressing) => void send(asked, addressing),
      connectorPrompts: (botId) =>
        j3.connectors
          .prompts(botId)
          .then((result) => (result._tag === "done" ? result.value : null)),
      renderPrompt: (botId, prompt, given) =>
        j3.connectors
          .renderPrompt({
            botId,
            connectorId: prompt.connectorId,
            name: prompt.name,
            arguments: given,
          })
          .then((result) => (result._tag === "done" ? result.value : null)),
      dictation,
    },
    send,
  };
}
