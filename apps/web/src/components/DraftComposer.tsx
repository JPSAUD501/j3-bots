// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Addressing } from "@j3-bots/client-runtime";
import { targetKey } from "@j3-bots/client-runtime";
import { withComment } from "@j3-bots/client-runtime/presentation";
import type { AppTarget, BotId, SuggestedReply } from "@j3-bots/contracts";
import type { RefObject } from "react";
import { useBots } from "../app/context";
import { shortcutLabel } from "../lib/accelerator";
import type { ShellData, ShellIntents } from "../shell/data";
import { isMac } from "../shell/shortcuts";
import { Composer, type MentionChoices } from "./Composer";
import type { PromptMenu } from "./PromptPicker";

interface DraftComposerProps {
  /** The conversation or room the draft is written to. */
  readonly target: AppTarget;
  /** Who the message goes to: a bot's or a room's name. */
  readonly recipient: string;
  readonly data: Pick<
    ShellData,
    | "draft"
    | "offer"
    | "draftsLoading"
    | "draftsFailed"
    | "draftNotSaved"
    | "replyAside"
    | "connectors"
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
    | "openAttachment"
    | "sendDraft"
    | "retryDrafts"
    | "restoreDraft"
    | "dismissDraftOffer"
    | "setReplyAside"
    | "connectorPrompts"
    | "renderPrompt"
    | "dictation"
    | "recordScreen"
    | "takeToScreen"
    | "screenShortcut"
  >;
  /** Whom the message is for as the draft stands (`addressingOf`). */
  readonly addressing?: Addressing | undefined;
  /** What `@` offers (`mentionChoicesOf`); nothing when left out. */
  readonly mentionable?: MentionChoices | undefined;
  /**
   * The reply the operator may well send next (`offeredReply`), offered
   * unless Settings turns that off or the operator set it aside.
   */
  readonly suggestion?: SuggestedReply | null;
  /** Why the composer takes nothing for now, as while a new bot writes its first message. */
  readonly paused?: string | null;
  /** It is put away, as with the window it is in (`Composer`). */
  readonly away?: boolean;
  readonly inputRef?: RefObject<HTMLDivElement | null>;
}

/**
 * The composer on the draft of one conversation or room: what the operator
 * wrote there and has not sent, kept on the device, the same wherever that
 * conversation shows. In a bot's conversation, `/` offers its connectors'
 * prompts, each by its connector's name.
 */
export function DraftComposer({
  target,
  recipient,
  data,
  intents,
  addressing,
  mentionable,
  suggestion = null,
  paused = null,
  away = false,
  inputRef,
}: DraftComposerProps) {
  const draft = data.draft(target);
  const offer = data.offer(target);
  const { recordScreen, takeToScreen, screenShortcut } = intents;
  const bots = useBots();
  // It opens the primary bot, whichever conversation is in front.
  const shortcutOf = (botId: BotId) =>
    screenShortcut !== undefined &&
    screenShortcut.status.state !== "taken" &&
    bots.get(botId)?.primary === true
      ? shortcutLabel(screenShortcut.status.accelerator, isMac())
      : undefined;
  const promptMenu = (botId: BotId): PromptMenu => ({
    load: () =>
      intents.connectorPrompts(botId).then(
        (prompts) =>
          prompts?.flatMap((prompt) => {
            const connector = data.connectors?.find((one) => one.id === prompt.connectorId);
            return connector === undefined ? [] : [{ ...prompt, connector: connector.name }];
          }) ?? null,
      ),
    render: (prompt, given) => intents.renderPrompt(botId, prompt, given),
  });
  return (
    <Composer
      draftKey={targetKey(target)}
      recipient={recipient}
      value={draft.text}
      mentions={draft.mentions}
      onValueChange={(value, picked, order) => intents.setDraftText(target, value, picked, order)}
      files={draft.files}
      quotes={draft.quotes}
      onUnquote={(index) => intents.unquoteInDraft(target, index)}
      pages={draft.pages}
      onUnask={(index) => intents.unaskInDraft(target, index)}
      {...(data.quoteComments
        ? {
            onCommentQuote: (index: number, comment: string) => {
              const quote = draft.quotes[index];
              if (quote !== undefined) intents.quoteInDraft(target, withComment(quote, comment));
            },
          }
        : {})}
      sending={draft.sending}
      loading={data.draftsLoading}
      {...(data.draftsFailed ? { unread: { onRetry: intents.retryDrafts } } : {})}
      notSaved={data.draftNotSaved(target)}
      paused={paused}
      onAttachFiles={(files, at) => intents.attachFiles(target, files, at)}
      onDetachFile={(fileKey) => intents.detachFile(target, fileKey)}
      onOpenFile={intents.openAttachment}
      onSend={() => intents.sendDraft(target, addressing)}
      dictation={intents.dictation}
      away={away}
      {...(recordScreen ? { onRecordScreen: () => recordScreen(target) } : {})}
      {...(takeToScreen && target._tag === "conversation"
        ? {
            onOpenScreen: () => takeToScreen(target.botId),
            screenShortcut: shortcutOf(target.botId),
          }
        : {})}
      {...(offer === null
        ? {}
        : {
            replaced: {
              revision: offer,
              onRestore: () => intents.restoreDraft(target),
              onDismiss: () => intents.dismissDraftOffer(target),
            },
          })}
      {...(inputRef === undefined ? {} : { inputRef })}
      {...(mentionable === undefined ? {} : { mentionable })}
      {...(target._tag === "conversation" ? { prompts: promptMenu(target.botId) } : {})}
      suggestion={
        data.suggestReplies && suggestion?.after !== data.replyAside(target) ? suggestion : null
      }
      onSetAside={(after) => intents.setReplyAside(target, after)}
    />
  );
}
