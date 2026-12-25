// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  BotFile,
  BotId,
  BrowserTab,
  BrowserTabRef,
  EntryId,
  LittleOneId,
  EntryOrder,
  EntryTarget,
  MemoryFile,
  MemoryScope,
  PairBotIds,
  PairSeq,
  Routine,
  RoutineId,
  SharedBrowserTab,
} from "@j3-bots/contracts";
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useState,
  useSyncExternalStore,
} from "react";
import type {
  BrowserViewHandle,
  ConversationHandle,
  J3Client,
  PairHandle,
  SignInsHandle,
  UsageHandle,
  LittleOneHandle,
  WorkStepsHandle,
} from "../client.ts";
import { type ActionState, cardAction } from "../intents/Actions.ts";
import type { Readable } from "../Store.ts";
import type { BrowserViewSize } from "../stores/browserView.ts";
import { targetKey } from "../presentation/targetKey.ts";
import type { ConversationState, Revealed } from "../stores/Conversations.ts";
import type { Draft } from "../stores/Drafts.ts";
import type { RoutineRuns } from "../stores/Details.ts";
import type { Loaded } from "../stores/reads.ts";
import type { SignInsState } from "../stores/Settings.ts";
import type { PairConversationState } from "../stores/TeammatePairs.ts";
import { pairKeyText } from "../presentation/pairs.ts";
import { type RecentTurnsState, turnsNotRead } from "../stores/Usage.ts";
import type { LittleOneHistoryState } from "../stores/LittleOneHistories.ts";
import type { WorkStepsState } from "../stores/WorkSteps.ts";
import { AiSessionProvider } from "./aiConnect.ts";
import { holding, type Releasable } from "./held.ts";
import { useReadable, useSelected } from "./readable.ts";

// Thin bindings: every decision lives in the runtime. A hook reads a
// `Readable` and returns what it holds; intents are called on the client.
// The form hooks hold one form's edit, deciding with the presentation's
// helpers, so every client's form behaves the same.

const ClientContext = createContext<J3Client | null>(null);

export const J3ClientProvider = (props: {
  readonly client: J3Client;
  readonly children?: ReactNode;
}) =>
  createElement(
    ClientContext.Provider,
    { value: props.client },
    // What the app remembers of connecting an AI lasts as long as its client does.
    createElement(AiSessionProvider, null, props.children),
  );

export const useJ3Client = (): J3Client => {
  const client = useContext(ClientContext);
  if (client === null) throw new Error("useJ3Client needs a J3ClientProvider above it.");
  return client;
};

export { useReadable, useSelected };

export const useConnection = () => useReadable(useJ3Client().connection);
export const useEngineStatus = () => useReadable(useJ3Client().engine);
export const useSettings = () => useReadable(useJ3Client().settings);
export const useDevices = () => useReadable(useJ3Client().devices);
export const useServerUpdate = () => useReadable(useJ3Client().serverUpdate.view);
export const useServerUpdateEnded = () => useReadable(useJ3Client().serverUpdate.ended);
export const useConnectors = () => useReadable(useJ3Client().connectors.state);
export const useSkills = () => useReadable(useJ3Client().skills.state);
/** Every pair of bots that wrote each other, latest first. */
export const usePairs = () => useReadable(useJ3Client().pairs);

/** Where an action on a card stands, to disable its buttons while it runs. */
export const useCardAction = (entryId: EntryId): ActionState | undefined =>
  useSelected(useJ3Client().actions, (actions) => actions.get(cardAction(entryId)));

/** Every action in flight or just accepted, by key. */
export const useActions = () => useReadable(useJ3Client().actions);

const emptyDraft: Draft = {
  text: "",
  mentions: [],
  quotes: [],
  pages: [],
  files: [],
  sending: false,
};

/** What the operator has written to `target` and not sent, kept on the device. */
export const useDraft = (target: EntryTarget): Draft => {
  const key = targetKey(target);
  return useSelected(useJ3Client().drafts, (drafts) => drafts.get(key) ?? emptyDraft);
};

const nothing = () => () => {};
const none = () => null;

/** What `useHeld` holds for one key: the handle while it is watched. */
interface Hold<H> {
  readonly client: J3Client;
  readonly key: string | null;
  readonly handle: Readable<H | null>;
}

const holdFor = <I, H extends Releasable>(
  client: J3Client,
  input: I | null,
  keyOf: (input: I) => string,
  open: (client: J3Client, input: I) => H,
): Hold<H> =>
  input === null
    ? { client, key: null, handle: { get: none, subscribe: nothing } }
    : { client, key: keyOf(input), handle: holding(() => open(client, input)) };

/**
 * Holds `open(client, input)` while the component is mounted and the key of
 * `input` stays the same. A null `input` holds nothing. A handle is opened once
 * the render that asks for it is committed, so a render returns null until
 * then, also the first one after the key changes.
 */
const useHeld = <I, H extends Releasable>(
  input: I | null,
  keyOf: (input: I) => string,
  open: (client: J3Client, input: I) => H,
): H | null => {
  const client = useJ3Client();
  const key = input === null ? null : keyOf(input);
  // One hold for each key: `input` and `open` are new every render, and the key
  // says when they mean something else. Stored during render, as React allows
  // for state that follows a prop.
  const [hold, setHold] = useState(() => holdFor(client, input, keyOf, open));
  if (hold.client !== client || hold.key !== key) setHold(holdFor(client, input, keyOf, open));
  return useSyncExternalStore(hold.handle.subscribe, hold.handle.get, hold.handle.get);
};

/** What a held handle's state holds, or `null` when nothing is held yet. */
const useHeldState = <A>(handle: { readonly state: Readable<A> } | null): A | null =>
  useSyncExternalStore(
    handle?.state.subscribe ?? nothing,
    handle?.state.get ?? none,
    handle?.state.get ?? none,
  );

const same = (key: string) => key;
const scopeKey = (scope: MemoryScope) => (scope._tag === "bot" ? `bot:${scope.botId}` : "shared");

/** The files a bot delivered, newest first, while mounted. A null `botId` reads nothing. */
export const useBotFiles = (botId: BotId | null): Loaded<ReadonlyArray<BotFile>> | null =>
  useHeldState<Loaded<ReadonlyArray<BotFile>>>(
    useHeld(botId, same, (client, id) => client.openBotFiles(id)),
  );

/** The files of a memory scope, while mounted. A null `scope` reads nothing. */
export const useMemory = (scope: MemoryScope | null): Loaded<ReadonlyArray<MemoryFile>> | null =>
  useHeldState<Loaded<ReadonlyArray<MemoryFile>>>(
    useHeld(scope, scopeKey, (client, value) => client.openMemory(value)),
  );

/** A bot's routines, live, while mounted. A null `botId` reads nothing. */
export const useRoutines = (botId: BotId | null): Loaded<ReadonlyArray<Routine>> | null =>
  useHeldState<Loaded<ReadonlyArray<Routine>>>(
    useHeld(botId, same, (client, id) => client.openRoutines(id)),
  );

/** A routine's newest runs, while mounted. A null `routineId` reads nothing. */
export const useRoutineRuns = (routineId: RoutineId | null): Loaded<RoutineRuns> | null =>
  useHeldState<Loaded<RoutineRuns>>(
    useHeld(routineId, same, (client, id) => client.openRoutineRuns(id)),
  );

/** A bot's browser tabs, live, while mounted. A null `botId` reads nothing. */
export const useBrowserTabs = (botId: BotId | null): Loaded<ReadonlyArray<BrowserTab>> | null =>
  useHeldState<Loaded<ReadonlyArray<BrowserTab>>>(
    useHeld(botId, same, (client, id) => client.openBrowserTabs(id)),
  );

/** Whether the server shares its tabs (`sharedBrowser`), so every tab is listed. */
export const useSharedBrowser = (): boolean => useReadable(useJ3Client().sharedBrowser);

/** Every tab, live, while mounted and `on`; null otherwise and while it loads. */
export const useAllBrowserTabs = (on: boolean): Loaded<ReadonlyArray<SharedBrowserTab>> | null =>
  useHeldState<Loaded<ReadonlyArray<SharedBrowserTab>>>(
    useHeld(on ? "all" : null, same, (client) => client.openAllBrowserTabs()),
  );

/**
 * A view of the tab `ref` names while mounted, or null for the first render
 * and while `ref` is null. `size` is read for each socket the view opens.
 */
export const useBrowserView = (
  ref: BrowserTabRef | null,
  size: () => BrowserViewSize,
): BrowserViewHandle | null =>
  useHeld(ref, same, (client, value) => {
    const view = client.openBrowserView({ ref: value, size });
    return { ...view, release: view.close };
  });

/**
 * The conversation or room while the component is mounted: its state, and
 * what to call on it. Its state is `null` when `target` is null, and for the
 * first render unless the conversation is open elsewhere or kept in memory,
 * which the first render then draws.
 */
export const useConversation = (
  target: EntryTarget | null,
): {
  readonly state: ConversationState | null;
  readonly loadOlder: () => void;
  /** Reads back until `entryId` is held. `unreachable` while nothing is held. */
  readonly reveal: (entryId: EntryId) => Promise<Revealed>;
  readonly markRead: (through: EntryOrder) => void;
} => {
  const client = useJ3Client();
  const handle: ConversationHandle | null = useHeld(target, targetKey, (held, value) =>
    held.openConversation(value),
  );
  const held = useHeldState(handle);
  const state = handle === null && target !== null ? client.peekConversation(target) : held;
  return {
    state,
    loadOlder: handle?.loadOlder ?? (() => {}),
    reveal: handle?.reveal ?? revealUnreachable,
    markRead: handle?.markRead ?? (() => {}),
  };
};

const revealUnreachable = (): Promise<Revealed> => Promise.resolve("unreachable");
const doNothing = () => {};
const revealNothing = () => Promise.resolve(null);

/**
 * A teammate conversation while the component is mounted: its state, or
 * `null` for the first render or when `botIds` is null, and what to call on
 * it. `reveal` resolves null while nothing is held.
 */
export const usePair = (
  botIds: PairBotIds | null,
): {
  readonly state: PairConversationState | null;
  readonly loadOlder: () => void;
  readonly reveal: (entryId: EntryId) => Promise<PairSeq | null>;
} => {
  const handle: PairHandle | null = useHeld(botIds, pairKeyText, (client, value) =>
    client.openPair(value),
  );
  return {
    state: useHeldState(handle),
    loadOlder: handle?.loadOlder ?? doNothing,
    reveal: handle?.reveal ?? revealNothing,
  };
};

/** The steps of a work fold while the component is mounted, or `null` for the first render. */
export const useWorkSteps = (foldId: EntryId): WorkStepsState | null => {
  const handle: WorkStepsHandle | null = useHeld(foldId, same, (client, id) =>
    client.openWorkSteps(id),
  );
  return useHeldState(handle);
};

/** A little one's history while the component is mounted, or `null` for the first render. */
export const useLittleOne = (id: LittleOneId): LittleOneHistoryState | null => {
  const handle: LittleOneHandle | null = useHeld(id, same, (client, value) =>
    client.openLittleOne(value),
  );
  return useHeldState(handle);
};

/**
 * The sites the person is signed in to in J3 Bots' browser, followed while
 * `held`; `null` for the first render and while not held.
 */
export const useSignIns = (held: boolean): SignInsState | null => {
  const handle: SignInsHandle | null = useHeld(held ? "signIns" : null, same, (client) =>
    client.openSignIns(),
  );
  return useHeldState(handle);
};

/**
 * The turns bots spent recently while `held`, read again each time it
 * becomes true; not read yet for the first render or while not held.
 */
export const useRecentTurns = (
  held: boolean,
): {
  readonly state: RecentTurnsState;
  readonly loadMore: () => void;
  readonly retry: () => void;
} => {
  const handle: UsageHandle | null = useHeld(held ? "usage" : null, same, (client) =>
    client.openUsage(),
  );
  return {
    state: useHeldState(handle) ?? turnsNotRead,
    loadMore: handle?.loadMore ?? doNothing,
    retry: handle?.retry ?? doNothing,
  };
};

export {
  type ConversationEnd,
  useArrivals,
  useConversationEnd,
  useEndPill,
  useRestored,
} from "./arrivals.ts";
export {
  type AiAccountModel,
  type AiConnectInput,
  type AiConnectModel,
  type AiIntents,
  AiSessionProvider,
  useAiAccountModel,
  useAiConnect,
} from "./aiConnect.ts";
export { type BotEdit, type ProfileFieldProblem, useBotEdit } from "./botEdit.ts";
export { useListedEngine } from "./listedEngine.ts";
export { type MemoryEdit, type MemoryReading, useMemoryEdit } from "./memoryEdit.ts";
export { type NameField, useNameField } from "./profile.ts";
export {
  type RoomForm,
  type RoomFormFailure,
  type RoomFormSubmitted,
  type RoomSubmission,
  useRoomForm,
} from "./roomForm.ts";
export {
  markAppOpened,
  type RoomGesture,
  useAsleep,
  useAvatarBearing,
  useAvatarLook,
  useDawn,
  useMomentPlay,
  useRoomLooks,
} from "./avatar.ts";
export { useFirstMessageWait } from "./opening.ts";
export { SHAPE_HOLD, useTimelineOpening } from "./timelineOpening.ts";
export {
  type LittleRows,
  type TurnRow,
  type TurnRowShape,
  useLittleRows,
  useTurnRow,
} from "./littleOnes.ts";
export {
  type ConnectorSignIn,
  type SignInPhase,
  type SignInRoute,
  useConnectorSignIn,
} from "./connectorSignIn.ts";
export { useTurnAnnouncement } from "./turn.ts";
export { type MessageSearchView, type SearchMessages, useMessageSearch } from "./messageSearch.ts";
export { type PageUseHandle, usePageUse } from "./pageUse.ts";
export { useOpenParked } from "./openParked.ts";
export { useRefusedInput } from "./refusedInput.ts";
export { type Answer, useAnswer } from "./answer.ts";
export { useSaveFailed } from "./saveFailed.ts";
export { usePhoneStepWords } from "./phoneStepWords.ts";
export {
  type QuickMessageState,
  type QuickSend,
  type QuickSendResult,
  useQuickMessage,
} from "./quickMessage.ts";
