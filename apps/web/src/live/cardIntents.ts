// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type ActionState,
  cardAction,
  type IntentResult,
  type J3Client,
  refusedWith,
  retryAction,
  type RoutineCardCommand,
} from "@j3-bots/client-runtime";
import { ownAppSetup } from "@j3-bots/client-runtime/presentation";
import { useActions } from "@j3-bots/client-runtime/react";
import { cardFailureText, retryFailureText } from "@j3-bots/client-runtime/wording";
import type { EntryId } from "@j3-bots/contracts";
import { useMemo } from "react";
import { useI18n } from "../app/context";
import type { ConnectorAppAccess } from "../components/ConnectorAppCard";
import type { BotAppServer } from "../components/apps/access";
import type { TimelineIntents } from "../components/Timeline";
import { useBotAppServer } from "./botApps";
import { desktop } from "./desktop";
import { saveBytes } from "./openFile";

/**
 * What a timeline's cards and messages ask of the server, the same wherever
 * the conversation shows: an answer to a question or an approval, a secret,
 * a message sent again or taken out, a reaction, a connector's request, a bot
 * app's records. What opens another screen is left to whoever shows the
 * timeline, as where a bot app opens (`BotAppAccess.show`).
 */
export type CardIntents = Pick<
  TimelineIntents,
  | "connectorApp"
  | "answerAppDelete"
  | "answerExtension"
  | "answerQuestion"
  | "dismissQuestion"
  | "decideApproval"
  | "provideSecret"
  | "declineSecret"
  | "answerBrowserHelp"
  | "declineSecretAsk"
  | "retryNotice"
  | "retryMessage"
  | "react"
  | "resendMessage"
  | "discardMessage"
  | "answerConnectorInput"
  | "openConnectorPage"
  | "connectorAskSetup"
  | "allowConnectorAsk"
  | "declineConnectorAsk"
  | "routineCard"
> & { readonly botApps: BotAppServer };

/** What the operator is told when their command on a routine's run did not reach it. */
const routineFailed = {
  answer: "routine.you.answerFailed",
  retry: "routine.failed.retryFailed",
  stop: "routine.track.stopFailed",
} as const satisfies Record<RoutineCardCommand["_tag"], string>;

const submitting = (state: ActionState | undefined) => state?._tag === "submitting";

/** Whether the operator's answer to a card, or their retry of an entry, is still on its way to the server. */
export function useCardSubmitting(): (entryId: EntryId) => boolean {
  const actions = useActions();
  return (entryId) =>
    submitting(actions.get(cardAction(entryId))) || submitting(actions.get(retryAction(entryId)));
}

/**
 * The cards' intents on `j3`, which talks to the server at `origin`; `say`
 * tells the operator what the server refused. `serverSignIn`: a connector's
 * sign-in comes back to the server itself, which an own app's setup then names.
 */
export function useCardIntents(
  j3: J3Client,
  say: (text: string) => void,
  origin: URL,
  serverSignIn: boolean,
): CardIntents {
  const i18n = useI18n();
  const { t, locale } = i18n;
  // One for as long as the client is: an app's frame is drawn again only when its view changes.
  const connectorApp = useMemo<ConnectorAppAccess>(() => {
    const value = <A>(
      result: { readonly _tag: "done"; readonly value: A } | { readonly _tag: "failed" },
    ) => (result._tag === "done" ? result.value : null);
    return {
      server: origin,
      platform: desktop === null ? "web" : "desktop",
      open: (viewId) => j3.connectors.app.open(viewId).then(value),
      callTool: (viewId, name, args, allowed) =>
        j3.connectors.app.callTool(viewId, name, args, allowed).then(value),
      readResource: (viewId, uri) => j3.connectors.app.readResource(viewId, uri).then(value),
      setContext: (viewId, context) => j3.connectors.app.setContext(viewId, context).then(value),
      sendMessage: (botId, text) =>
        j3
          .send({ target: { _tag: "conversation", botId }, text })
          .then((result) => result._tag === "done"),
      openLink: (url) => {
        window.open(url.href, "_blank", "noopener,noreferrer");
      },
      save: (files) => {
        for (const file of files) saveBytes(file.name, file.bytes);
      },
    };
  }, [j3, origin]);
  const botApps = useBotAppServer(j3, say);
  const told = (text: string | null) => {
    if (text !== null) say(text);
  };
  // One that did not take leaves its card open, or its Retry there, and says so.
  const answered = (result: Promise<IntentResult>) =>
    void result.then((ended) => told(cardFailureText(ended, i18n)));
  const retried = (result: Promise<IntentResult>) =>
    void result.then((ended) => told(retryFailureText(ended, i18n)));
  return {
    connectorApp,
    botApps,
    answerAppDelete: (entryId, remove) =>
      answered(j3.answerCard(entryId, remove ? { _tag: "bot-app-delete" } : { _tag: "dismiss" })),
    answerExtension: (entryId, yes) =>
      answered(j3.answerCard(entryId, yes ? { _tag: "browser-extension" } : { _tag: "dismiss" })),
    answerQuestion: (entryId, answers) =>
      answered(j3.answerCard(entryId, { _tag: "question", answers })),
    dismissQuestion: (entryId) => answered(j3.answerCard(entryId, { _tag: "dismiss" })),
    decideApproval: (entryId, decision) =>
      answered(j3.answerCard(entryId, { _tag: "approval", decision })),
    provideSecret: (entryId, answer) => answered(j3.provideSecret(entryId, answer)),
    declineSecret: (entryId) => answered(j3.provideSecret(entryId, { _tag: "decline" })),
    answerBrowserHelp: (entryId, outcome) =>
      answered(j3.answerCard(entryId, { _tag: "browser-help", outcome })),
    declineSecretAsk: (entryId) => answered(j3.answerCard(entryId, { _tag: "dismiss" })),
    retryNotice: (entryId) => retried(j3.retryNotice(entryId)),
    retryMessage: (entryId) => retried(j3.retryMessage(entryId)),
    react: (entryId, emoji) =>
      void j3.react(entryId, emoji).then((result) => {
        if (result._tag === "failed") say(t("reaction.failed"));
      }),
    resendMessage: (commandId, mentions) =>
      void j3.resend(commandId, mentions).then((result) => {
        if (result._tag === "not-kept") say(t("message.changeNotKept"));
      }),
    discardMessage: (commandId) =>
      void j3.discard(commandId).then((discarded) => {
        if (!discarded) say(t("message.changeNotKept"));
      }),
    answerConnectorInput: (entryId, answer) =>
      answered(j3.answerCard(entryId, { _tag: "connector-input", answer })),
    openConnectorPage: (url) => {
      window.open(url, "_blank", "noopener");
    },
    connectorAskSetup: (listing) =>
      j3.connectors
        .listing(listing, locale)
        .then((result) =>
          result._tag === "done"
            ? { _tag: "done", value: ownAppSetup(result.value, serverSignIn) }
            : result,
        ),
    allowConnectorAsk: (entryId, client) =>
      answered(j3.answerCard(entryId, { _tag: "connector-ask", client })),
    declineConnectorAsk: (entryId) => answered(j3.answerCard(entryId, { _tag: "dismiss" })),
    // A run that moved on meanwhile closed the card: the card already shows where it is.
    routineCard: (entryId, name, command) =>
      void j3.routineCard(entryId, command).then((result) => {
        if (result._tag === "done" || refusedWith(result, "card-closed")) return;
        say(t(routineFailed[command._tag], { name }));
      }),
  };
}
