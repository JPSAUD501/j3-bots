// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * `@j3-bots/prompts`: everything a bot reads that J3 Bots writes.
 *
 * - {@link renderSystemFile}, {@link renderBaseInstructions} and
 *   {@link renderBotInstructions}: a bot's standing instructions, per harness.
 * - {@link renderWake}: the envelope every dispatched message is wrapped in.
 * - {@link tools} and {@link toolList}: the `j3` MCP tools, their descriptions
 *   and the schemas their arguments decode with, within
 *   {@link MAX_TOOL_INPUT_BYTES}; {@link NO_TURN_REFUSAL}: what a call that
 *   matches no running turn, such as a subagent's, reads;
 *   {@link BROWSER_HELP_REQUESTED}: what a request for help in the browser
 *   answers; {@link SECRET_ASK_SHOWN} and {@link SECRET_ASK_EXISTS}: what an
 *   ask for a secret answers; {@link MANAGEMENT_NOTES} and
 *   {@link MANAGEMENT_REFUSED}: what the MCP server and skill tools answer;
 *   and {@link preApprovedTools}: the tools that run without asking.
 * - {@link renderRoomRead}: what `read_room` answers; {@link renderRoomMovedOn}:
 *   why a post to a room that moved on since the bot last saw it went out
 *   nowhere, with what it missed. Both frame room entries as envelopes do.
 * - {@link sharedSkills}: the skills J3 Bots ships, which the server installs
 *   for every bot.
 * - {@link renderConnectorResult}: what a bot reads back from a connector's
 *   tool, framed as untrusted data; {@link connectorToolDescription}: a
 *   connector tool's description, after a line saying whose it is;
 *   {@link defuseTags}, for other remote text a bot reads.
 * - {@link renderScreenInstructions} and {@link renderScreenLook}: what a bot
 *   on its user's screen reads, first and with each picture;
 *   {@link renderEarsPrompt}: what hears the person there live is told.
 * - {@link PROMPT_VERSION}: one identifier for all of the above.
 *
 * Every function here is pure. `renderWake`, `renderConnectorResult` and the room renders draw their nonce from `SecureRandom`.
 */
export {
  type AskAnswer,
  type AttachmentRef,
  type BotWake,
  type CatchUpItem,
  type DigestMessage,
  LOOKING_AT_APP_LINE,
  LOOKING_AT_WINDOW_LINE,
  type LookingAtRef,
  type MentionRef,
  MENTIONS_LINE,
  QUOTES_LINE,
  PAGES_LINE,
  type PageRef,
  type OperatorMessage,
  type SentFromRef,
  type ProfileChange,
  type QuoteRef,
  REACTION_LINE,
  type ReactionNews,
  type ReactionWho,
  renderWake,
  renderWakeForSize,
  wakeRenderer,
  type WakeRenderer,
  ROOM_BOTS_ONLY_CLOSING_NOTE,
  ROOM_BOTS_ONLY_LINE,
  ROOM_CLOSING_LINES,
  ROOM_CLOSING_NOTE,
  ROOM_INTRODUCTION_LINES,
  ROOM_NAMING_LINE,
  ROOM_NEWCOMER_LINE,
  ROOM_PAUSED_LINE,
  type RoomEntry,
  type RoomMentions,
  type RoomReason,
  type RoomWake,
  type RoutineEventOccurrence,
  type RoutineEvents,
  type RoutinePageChange,
  ROUTINE_STEP_CLOSING_LINE,
  type EarlierStep,
  type RoutineRunSummary,
  type RoutineStopReason,
  type WatchStopReason,
  type RoutineStepWake,
  type RoutineTrigger,
  type RoutineWake,
  type SystemEvent,
  type SystemWake,
  type TeammateMessage,
  type TeammateRef,
  type UserWake,
  type Wake,
  type WakeKind,
} from "./envelope.ts";
export {
  type BotInstructionsInput,
  type OperatorInfo,
  renderBaseInstructions,
  renderBotInstructions,
  renderSystemFile,
} from "./instructions.ts";
export {
  BROWSER_HELP_REQUESTED,
  DECODE_OPTIONS,
  FILL_NOTES,
  FORM_NOTES,
  MAX_BOTS_PER_REQUEST,
  MAX_HANDOFF,
  MAX_TOOL_INPUT_BYTES,
  inputCapRefusal,
  isConnectorTool,
  MANAGEMENT_NOTES,
  MANAGEMENT_REFUSED,
  type McpTool,
  NO_TURN_REFUSAL,
  MESSAGE_SEARCH_COUNT,
  SCREEN_HISTORY_COUNT,
  ROOM_READ_COUNT,
  SECRET_ASK_EXISTS,
  SECRET_ASK_SHOWN,
  SECRET_ASK_VALUES_SHOWN,
  THEME_NOTES,
  type ToolDefinition,
  readSteps,
  type RoutineStepDraft,
  type ToolInput,
  type ToolName,
  toolList,
  tools,
} from "./tools.ts";
export {
  type CatalogSkill,
  APP_SHOWN_LINE,
  CONNECTOR_UNAVAILABLE,
  type ConnectorData,
  type ConnectorResult,
  connectorSkillsDescription,
  type ConnectorUnavailable,
  connectorToolDescription,
  type ListedEvent,
  type ListedPrompt,
  type ListedResource,
  type ListedSkill,
  listingText,
  MAX_LISTING_CHARACTERS,
  NOTHING_LISTED,
  renderConnectorResult,
  SKILL_REFUSALS,
  type SkillRefusal,
} from "./connectorResult.ts";
export {
  APP_DATA_LIMIT,
  type AppDataAuthor,
  type AppDataRead,
  type AppDataRecord,
  renderAppData,
} from "./appData.ts";
export {
  type FoundMessage,
  type FoundPlace,
  MESSAGE_SEARCH_LIMIT,
  messageSearchFits,
  type MessageSearchResult,
  renderMessageSearch,
  renderMessageSearchWithNonce,
} from "./messageSearch.ts";
export {
  renderScreenHistory,
  SCREEN_HISTORY_LIMIT,
  type ScreenHistory,
  screenHistoryFits,
  type ScreenRequestRead,
} from "./screenHistory.ts";
export {
  renderRoomMovedOn,
  renderRoomRead,
  ROOM_READ_LIMIT,
  type RoomMovedOn,
  roomMovedOnFits,
  type RoomRead,
  type RoomReadAuthor,
  type RoomReadEntry,
  roomReadFits,
} from "./roomRead.ts";
export {
  BATCH_NOTES,
  BOOKMARK_NOTES,
  BROWSER_NOTES,
  EXTENSION_NOTES,
  type BrowserBatchStep,
  type BrowserToolInput,
  browserToolList,
  browserTools,
  preApprovedTools,
  type ServerBrowserProblem,
} from "./browserTools.ts";
export {
  PHONE_CONTACTS_DEFAULT,
  PHONE_EVENTS_DAYS,
  PHONE_EVENTS_DEFAULT,
  PHONE_NOTES,
  PHONE_PHOTOS_DEFAULT,
  type PhoneToolInput,
  type PhoneToolName,
  phoneToolList,
  phoneTools,
  renderPhoneAnswer,
} from "./phoneTools.ts";
export {
  COMPUTER_NOTES,
  type ComputerToolInput,
  type ComputerToolName,
  computerToolList,
  computerTools,
  renderComputerAnswer,
} from "./computerTools.ts";
export {
  renderEarsPrompt,
  renderEarsVocabulary,
  renderScreenGlance,
  renderScreenHeard,
  renderScreenInstructions,
  renderScreenLook,
  SCREEN_NAMES_ASK,
  SCREEN_JUDGE_INSTRUCTIONS,
  SCREEN_JUDGE_READY,
  SCREEN_NAMES_INSTRUCTIONS,
  SCREEN_PHRASE_INSTRUCTIONS,
  type ScreenInstructionsInput,
  type ScreenLookInput,
  type ScreenLookPicture,
  type ScreenRan,
  type ScreenRecap,
} from "./screen.ts";
export { sharedSkills } from "./skills.ts";
export { defuseTags } from "./text.ts";
export { THEME_GUIDE } from "./themeGuide.ts";
export { PROMPT_VERSION } from "./version.ts";
