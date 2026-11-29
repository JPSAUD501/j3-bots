// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- the host answers its frame from the platform's message events, outside any Effect program.
import { MCP_APPS_PROTOCOL_VERSION, PROTOCOL_VERSION } from "@j3-bots/contracts";
import { appStyleVariables, type Palette } from "@j3-bots/design-tokens";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { VisualAppearance } from "./visual.ts";

/**
 * The host side of the MCP Apps extension (`MCP_APPS_PROTOCOL_VERSION`,
 * decision 0048) that every app J3 Bots draws speaks, whoever made it: a
 * connector's server (`connectorApp.ts`) or a bot (`botApp.ts`). This core
 * answers what the extension defines for any app (initialize, where it is
 * drawn and each change of it, display modes, its height, a link or a
 * message it offers the operator, teardown); each kind of app adds its own
 * requests and what it says it can do.
 */

/** The shortest an app's frame is drawn, in CSS pixels. */
export const MIN_CONNECTOR_APP_HEIGHT = 80;

/**
 * The tallest an app's frame is drawn in the bot's reply, in CSS pixels:
 * compact, so the reply reads on past it. The operator expands an app that
 * wants more room.
 */
export const MAX_CONNECTOR_APP_INLINE_HEIGHT = 560;

/** The tallest an app's frame is drawn pinned at the top of the conversation (`pip`). */
export const MAX_CONNECTOR_APP_PIP_HEIGHT = 240;

/** The height an app's frame starts at, before the app reports its own. */
export const CONNECTOR_APP_DEFAULT_HEIGHT = 360;

/** Fits a height an app reports into what its frame is drawn at in the reply. */
export const clampConnectorAppHeight = (height: number): number =>
  Math.min(MAX_CONNECTOR_APP_INLINE_HEIGHT, Math.max(MIN_CONNECTOR_APP_HEIGHT, Math.ceil(height)));

/**
 * The last height each app reported in the reply, by the key its host was
 * given, while the client runs: a frame drawn again (scrolled back to,
 * reopened, moved between modes) starts at the size the app last had, so the
 * reply does not jump as it loads.
 */
const lastHeights = new Map<string, number>();

/** The height an app's frame starts at: the one it last reported under `key`, or the default. */
export const appStartHeight = (key: string): number =>
  lastHeights.get(key) ?? CONNECTOR_APP_DEFAULT_HEIGHT;

/**
 * The longest request an app may send, as JSON, on every client: the most
 * files one `ui/download-file` may offer (16 MiB) as base64, with room for
 * the request around them. Android's bridge takes no longer message, so every
 * client refuses a longer request alike, as too large, even one whose content
 * is within its own bounds but grows past this as JSON, as text full of tabs does.
 */
export const MAX_CONNECTOR_APP_MESSAGE_LENGTH = 24 * 1024 * 1024;

/** The extension's code for a request the host turned down. */
export const DENIED = -32000;

/** JSON-RPC's own codes. */
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;

/** Why the host did not pass on a request: it, or its answer, is larger than an app may pass. */
export const TOO_LARGE = "The request or its answer is too large to pass on.";

/** A JSON-RPC id, as the app chose it. */
const RequestId = Schema.Union([Schema.String, Schema.Finite]);
export type RequestId = typeof RequestId.Type;

const Params = Schema.optionalKey(Schema.Record(Schema.String, Schema.Json));

const AppRequest = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: RequestId,
  method: Schema.String,
  params: Params,
});
const AppNotification = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  method: Schema.String,
  params: Params,
});
/** The app's answer to a request of the host's: only `ui/resource-teardown` is one. */
const AppResponse = Schema.Struct({ jsonrpc: Schema.Literal("2.0"), id: RequestId });
const decodeRequest = Schema.decodeUnknownOption(AppRequest);
const decodeNotification = Schema.decodeUnknownOption(AppNotification);
const decodeResponse = Schema.decodeUnknownOption(AppResponse);

/** How a host shows an app (`McpUiDisplayMode`). */
export const ConnectorAppDisplayMode = Schema.Literals(["inline", "fullscreen", "pip"]);
export type ConnectorAppDisplayMode = typeof ConnectorAppDisplayMode.Type;

const LinkParams = Schema.Struct({ url: Schema.String.check(Schema.isMaxLength(8_192)) });
const TextBlock = Schema.Struct({ type: Schema.Literal("text"), text: Schema.String });
const MessageParams = Schema.Struct({
  role: Schema.Literal("user"),
  content: Schema.Union([TextBlock, Schema.Array(Schema.Unknown)]),
});
const SizeParams = Schema.Struct({
  width: Schema.optionalKey(Schema.Finite),
  height: Schema.optionalKey(Schema.Finite),
});
/** What the app says of itself in `ui/initialize`: only the modes it can be shown in are read. */
const InitializeParams = Schema.Struct({
  appCapabilities: Schema.optionalKey(
    Schema.Struct({ availableDisplayModes: Schema.optionalKey(Schema.Array(Schema.String)) }),
  ),
});
const DisplayModeParams = Schema.Struct({ mode: ConnectorAppDisplayMode });

const decodeLink = Schema.decodeUnknownOption(LinkParams);
const decodeMessage = Schema.decodeUnknownOption(MessageParams);
export const decodeTextBlock = Schema.decodeUnknownOption(TextBlock);
const decodeSize = Schema.decodeUnknownOption(SizeParams);
const decodeInitialize = Schema.decodeUnknownOption(InitializeParams);
const decodeDisplayMode = Schema.decodeUnknownOption(DisplayModeParams);
const decodeMode = Schema.decodeUnknownOption(ConnectorAppDisplayMode);

/** A message the host sends the app. */
export type HostMessage =
  | {
      readonly jsonrpc: "2.0";
      readonly id: RequestId;
      readonly result: Schema.Json;
    }
  | {
      readonly jsonrpc: "2.0";
      readonly id: RequestId;
      readonly error: {
        readonly code: number;
        readonly message: string;
        readonly data?: Schema.Json;
      };
    }
  | {
      readonly jsonrpc: "2.0";
      readonly id?: RequestId;
      readonly method: string;
      readonly params: Schema.Json;
    };

/** How an app is shown now, and the room its frame has there. */
export type ConnectorAppDisplay =
  /** In the bot's reply: its height follows the app, up to `MAX_CONNECTOR_APP_INLINE_HEIGHT`. */
  | { readonly mode: "inline"; readonly width: number }
  /** Pinned at the top of the conversation: up to `MAX_CONNECTOR_APP_PIP_HEIGHT`. */
  | { readonly mode: "pip"; readonly width: number }
  /** Over the conversation, or the whole screen on a phone: the frame has all of it. */
  | { readonly mode: "fullscreen"; readonly width: number; readonly height: number };

/** What a client tells an app of where it is drawn (`hostContext`), apart from what the app is. */
export interface ConnectorAppPlace {
  readonly appearance: VisualAppearance;
  /** The colors of the theme the device shows, in `appearance`; the stock ones when left out. */
  readonly palette?: Palette;
  /** BCP 47, as the interface speaks it. */
  readonly locale: string;
  /** IANA, as the device keeps it. */
  readonly timeZone: string;
  readonly platform: "web" | "desktop" | "mobile";
  readonly touch: boolean;
  readonly hover: boolean;
  readonly display: ConnectorAppDisplay;
  /**
   * The modes this client can show an app in: `inline` always, and the
   * others where it has room for them.
   */
  readonly modes: ReadonlyArray<ConnectorAppDisplayMode>;
}

/** How long a client keeps an app's frame for its answer to `ui/resource-teardown`, in ms. */
export const CONNECTOR_APP_TEARDOWN_WAIT = 1_000;

/** The id of the host's one request to the app. */
const TEARDOWN_ID = "j3-teardown";

const containerOf = (display: ConnectorAppDisplay): Schema.JsonObject => {
  const width = Math.round(display.width);
  switch (display.mode) {
    case "inline":
      return { width, maxHeight: MAX_CONNECTOR_APP_INLINE_HEIGHT };
    case "pip":
      return { width, maxHeight: MAX_CONNECTOR_APP_PIP_HEIGHT };
    case "fullscreen":
      return { width, height: Math.round(display.height) };
  }
};

/**
 * Where the app is drawn, as `hostContext` says it. The frame always sits
 * inside the screen's safe area, under any bar or notch, so it has no inset.
 */
export const placeContext = (place: ConnectorAppPlace): Schema.JsonObject => ({
  theme: place.appearance,
  styles: {
    variables: {
      ...appStyleVariables(place.appearance, place.touch ? "touch" : "pointer", place.palette),
    },
  },
  displayMode: place.display.mode,
  availableDisplayModes: [...place.modes],
  containerDimensions: containerOf(place.display),
  locale: place.locale,
  timeZone: place.timeZone,
  platform: place.platform,
  deviceCapabilities: { touch: place.touch, hover: place.hover },
  safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
  userAgent: `j3-bots/protocol-${PROTOCOL_VERSION} (${place.platform})`,
});

/** The fields of `next` that differ from `previous`: what `host-context-changed` carries. */
const changedFields = (previous: Schema.JsonObject, next: Schema.JsonObject): Schema.JsonObject =>
  Object.fromEntries(
    Object.entries(next).filter(
      ([key, value]) => JSON.stringify(previous[key]) !== JSON.stringify(value),
    ),
  );

/** The text of a message's content: its text blocks, in order. */
export const textOf = (blocks: ReadonlyArray<unknown>): string =>
  blocks
    .flatMap((block) => Option.toArray(decodeTextBlock(block)))
    .map((block) => block.text)
    .join("\n\n")
    .trim();

/** The text of a `ui/message`'s content, one block or many. */
const messageText = (content: unknown): string =>
  textOf(Array.isArray(content) ? content : [content]);

/** An address the operator's browser may open: `http:` or `https:` only, with no user name or password. */
export const linkOf = (url: string): URL | null => {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  return (parsed.protocol === "https:" || parsed.protocol === "http:") &&
    parsed.username === "" &&
    parsed.password === ""
    ? parsed
    : null;
};

/** How the host answers the app, for the requests a kind of app adds. */
export interface McpAppReplies {
  readonly result: (id: RequestId, value: Schema.Json) => void;
  readonly error: (id: RequestId, code: number, message: string, data?: Schema.Json) => void;
  readonly notify: (method: string, params: Schema.Json) => void;
}

/** What a kind of app gives the core, and what the client does for any app. */
export interface McpAppHostOptions {
  readonly place: ConnectorAppPlace;
  /** Sends the app one message (`postMessage` to its frame's window, or through the shell). */
  readonly send: (message: HostMessage) => void;
  /** The key its height is kept under for the next time it is drawn (`appStartHeight`). */
  readonly heightKey: string;
  /** What the host says it can do in its `ui/initialize` answer (`hostCapabilities`). */
  readonly hostCapabilities: Schema.JsonObject;
  /** What `hostContext` says besides where the app is drawn, as `toolInfo`; never changes. */
  readonly hostContext: Schema.JsonObject;
  /**
   * Shows the operator a message the app would send the bot as theirs; true
   * once they sent it, false when they put it aside. Nothing is sent unless
   * they press it.
   */
  readonly proposeMessage: (text: string) => Promise<boolean>;
  /** Asks the operator to open `url` in their browser; true once they opened it. */
  readonly openLink: (url: URL) => Promise<boolean>;
  /**
   * Shows the app in `mode`, which this client has (`place.modes`) and the
   * app can be shown in, and returns the mode it is shown in now. Another
   * app shown that way goes back to the reply. The client tells the host of
   * the new place (`placeChanged`).
   */
  readonly setDisplayMode: (mode: ConnectorAppDisplayMode) => ConnectorAppDisplayMode;
  /** The modes the app can be shown in here, once it said which it has: the client offers those. */
  readonly onModes: (modes: ReadonlyArray<ConnectorAppDisplayMode>) => void;
  /**
   * The height the app reports for its content, within bounds, and the mode
   * it was told it is shown in as it did: one reported full screen or pinned
   * is not its height in the reply.
   */
  readonly onHeight: (height: number, mode: ConnectorAppDisplayMode) => void;
  /** Once the app says it is initialized, after the host told it what changed since. */
  readonly onInitialized: (replies: McpAppReplies) => void;
  /**
   * A request the core does not answer: true when this kind of app answers
   * it (now or later, through `replies`), false for one it does not know.
   */
  readonly request: (
    id: RequestId,
    method: string,
    params: unknown,
    replies: McpAppReplies,
  ) => boolean;
}

/** The host's side of one drawn app. */
export interface McpAppHost {
  /**
   * Takes one message from the app, which the caller checked came from the
   * app's own frame (`fromOwnFrame`). Anything that is not a message of the
   * protocol is dropped.
   */
  readonly receive: (data: unknown) => void;
  /** Tells the app what changed of where it is drawn, once it is initialized. */
  readonly placeChanged: (place: ConnectorAppPlace) => void;
  /**
   * Tells the app it is going away (`ui/resource-teardown`). Settles once the
   * app answered, or after `CONNECTOR_APP_TEARDOWN_WAIT` ms: a client that can
   * keep the frame until then does, so the app may save its state. Nothing is
   * sent to it, and nothing it sends is read, afterwards.
   */
  readonly teardown: (reason: string) => Promise<void>;
  /** Where the app is drawn now. */
  readonly place: () => ConnectorAppPlace;
  /** Whether the app said it is initialized, and the host is not torn down. */
  readonly live: () => boolean;
  readonly replies: McpAppReplies;
}

/**
 * The host side of what the extension defines for any app. It answers the
 * app's `ui/initialize` with what this kind of app says the host can do and
 * where the app is drawn; it takes an `ui/open-link` as a link the operator
 * may open, a `ui/message` as a message they may send, a
 * `ui/request-display-mode` as a mode the client shows it in when it can, and
 * a `ui/notifications/size-changed` as the frame's height. It sends the app
 * nothing but answers before it is initialized, as the extension asks; after,
 * each change of where it is drawn, as the fields that changed.
 */
export const mcpAppHost = (options: McpAppHostOptions): McpAppHost => {
  let place = options.place;
  /** Where the app was told it is drawn: in its `ui/initialize` answer, then each change. */
  let told: Schema.JsonObject | null = null;
  /** Whether the app said it is initialized, after which the host tells it of changes. */
  let ready = false;
  /** The modes the app said it can be shown in, or null when it named none. */
  let appModes: ReadonlyArray<ConnectorAppDisplayMode> | null = null;
  let closed = false;
  let answeredTeardown: (() => void) | null = null;

  const send = (message: HostMessage) => {
    if (!closed) options.send(message);
  };
  const replies: McpAppReplies = {
    result: (id, value) => send({ jsonrpc: "2.0", id, result: value }),
    error: (id, code, message, data) =>
      send({
        jsonrpc: "2.0",
        id,
        error: data === undefined ? { code, message } : { code, message, data },
      }),
    notify: (method, params) => send({ jsonrpc: "2.0", method, params }),
  };
  const { result, error, notify } = replies;

  /** The modes the app may be shown in here: the client's, of those the app has. */
  const showable = (): ReadonlyArray<ConnectorAppDisplayMode> =>
    place.modes.filter((mode) => appModes === null || appModes.includes(mode));

  const openLink = async (id: RequestId, params: unknown) => {
    const link = Option.flatMap(decodeLink(params), ({ url }) => Option.fromNullishOr(linkOf(url)));
    if (Option.isNone(link)) return error(id, INVALID_PARAMS, "Invalid URL");
    if (await options.openLink(link.value)) return result(id, {});
    error(id, DENIED, "Link opening denied by user");
  };

  const message = async (id: RequestId, params: unknown) => {
    const text = Option.map(decodeMessage(params), ({ content }) => messageText(content));
    if (Option.isNone(text) || text.value === "") {
      return error(id, INVALID_PARAMS, "Invalid message format");
    }
    if (await options.proposeMessage(text.value)) return result(id, {});
    error(id, DENIED, "Message sending denied");
  };

  const displayMode = (id: RequestId, params: unknown) => {
    const requested = decodeDisplayMode(params);
    if (Option.isNone(requested)) return error(id, INVALID_PARAMS, "Unknown display mode");
    const { mode } = requested.value;
    // A mode this client or the app lacks: the app stays as it is.
    if (mode === place.display.mode || !showable().includes(mode)) {
      return result(id, { mode: place.display.mode });
    }
    result(id, { mode: options.setDisplayMode(mode) });
  };

  const initialize = (id: RequestId, params: unknown) => {
    const declared = Option.flatMap(decodeInitialize(params), (init) =>
      Option.fromNullishOr(init.appCapabilities?.availableDisplayModes),
    );
    appModes = Option.isSome(declared)
      ? declared.value.flatMap((mode) => Option.toArray(decodeMode(mode)))
      : null;
    told = placeContext(place);
    result(id, {
      protocolVersion: MCP_APPS_PROTOCOL_VERSION,
      // The protocol J3 Bots' clients speak with its server names which J3 Bots this is.
      hostInfo: { name: "j3-bots", version: `protocol-${PROTOCOL_VERSION}` },
      hostCapabilities: options.hostCapabilities,
      hostContext: { ...options.hostContext, ...told },
    });
  };

  /** Tells the app what changed of where it is drawn since it was last told. */
  const tellChanges = () => {
    const context = placeContext(place);
    // An app that skipped `ui/initialize` asked for none of it.
    const changed = told === null ? {} : changedFields(told, context);
    told = context;
    if (Object.keys(changed).length > 0) notify("ui/notifications/host-context-changed", changed);
  };

  const onInitialized = () => {
    if (ready) return;
    ready = true;
    tellChanges();
    options.onModes(showable());
    options.onInitialized(replies);
  };

  const request = (id: RequestId, method: string, params: unknown) => {
    switch (method) {
      case "ui/initialize":
        return initialize(id, params);
      case "ping":
        return result(id, {});
      case "ui/open-link":
        return void openLink(id, params);
      case "ui/message":
        return void message(id, params);
      case "ui/request-display-mode":
        return displayMode(id, params);
      default:
        if (!options.request(id, method, params, replies)) {
          error(id, METHOD_NOT_FOUND, "Method not found");
        }
    }
  };

  const notification = (method: string, params: unknown) => {
    switch (method) {
      case "ui/notifications/initialized":
        return onInitialized();
      case "ui/notifications/size-changed": {
        const size = decodeSize(params);
        if (Option.isSome(size) && size.value.height !== undefined && size.value.height > 0) {
          const height = clampConnectorAppHeight(size.value.height);
          const { mode } = place.display;
          // It opens again at the height it had in the reply.
          if (mode === "inline") lastHeights.set(options.heightKey, height);
          options.onHeight(height, mode);
        }
        return;
      }
      case "ui/notifications/request-teardown":
        // The app asks to be closed: the operator closes it, from the client's own controls.
        return;
      default:
        // A log line (`notifications/message`) and anything else: read by nobody.
        return;
    }
  };

  const receive = (data: unknown) => {
    if (closed) {
      if (answeredTeardown !== null) {
        const response = decodeResponse(data);
        if (Option.isSome(response) && response.value.id === TEARDOWN_ID) answeredTeardown();
      }
      return;
    }
    const asRequest = decodeRequest(data);
    if (Option.isSome(asRequest)) {
      const { id, method, params } = asRequest.value;
      // As Android's relay answers it, so every client refuses the same requests.
      if (JSON.stringify(data).length > MAX_CONNECTOR_APP_MESSAGE_LENGTH) {
        return error(id, DENIED, TOO_LARGE);
      }
      return request(id, method, params);
    }
    const asNotification = decodeNotification(data);
    if (Option.isSome(asNotification)) {
      notification(asNotification.value.method, asNotification.value.params);
    }
  };

  const placeChanged = (next: ConnectorAppPlace) => {
    const modesBefore = showable().join();
    place = next;
    if (!ready) return;
    tellChanges();
    if (showable().join() !== modesBefore) options.onModes(showable());
  };

  const teardown = (reason: string): Promise<void> => {
    if (closed) return Promise.resolve();
    if (!ready) {
      closed = true;
      return Promise.resolve();
    }
    send({ jsonrpc: "2.0", id: TEARDOWN_ID, method: "ui/resource-teardown", params: { reason } });
    closed = true;
    return new Promise<void>((resolve) => {
      const done = () => {
        answeredTeardown = null;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, CONNECTOR_APP_TEARDOWN_WAIT);
      answeredTeardown = done;
    });
  };

  return {
    receive,
    placeChanged,
    teardown,
    place: () => place,
    live: () => ready && !closed,
    replies,
  };
};
