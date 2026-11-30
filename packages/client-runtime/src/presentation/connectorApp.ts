// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- the host answers its frame from the platform's message events, outside any Effect program.
import {
  CONNECTOR_APP_WIDEST_POLICY,
  type ConnectorAppAnswer,
  ConnectorAppContext,
  type ConnectorAppContextOutcome,
  type ConnectorAppCsp,
  type ConnectorAppRefusal,
  type ConnectorAppView,
  type ConnectorAppViewId,
  connectorAppContentPolicy,
  fitsUtf8,
  MAX_CONNECTOR_APP_DATA_BYTES,
  visualEscapesGuard,
} from "@j3-bots/contracts";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  appStartHeight,
  type ConnectorAppDisplayMode,
  type ConnectorAppPlace,
  decodeTextBlock,
  DENIED,
  type HostMessage,
  INTERNAL_ERROR,
  INVALID_PARAMS,
  linkOf,
  MAX_CONNECTOR_APP_MESSAGE_LENGTH,
  type McpAppReplies,
  mcpAppHost,
  type RequestId,
  textOf,
  TOO_LARGE,
} from "./mcpAppHost.ts";
import { PAGE_GUARD } from "./visual.ts";

export {
  clampConnectorAppHeight,
  CONNECTOR_APP_DEFAULT_HEIGHT,
  CONNECTOR_APP_TEARDOWN_WAIT,
  type ConnectorAppDisplay,
  ConnectorAppDisplayMode,
  type ConnectorAppPlace,
  type HostMessage,
  MAX_CONNECTOR_APP_INLINE_HEIGHT,
  MAX_CONNECTOR_APP_PIP_HEIGHT,
  MIN_CONNECTOR_APP_HEIGHT,
} from "./mcpAppHost.ts";

/**
 * How every client hosts a connector's app (the MCP Apps extension at
 * `MCP_APPS_PROTOCOL_VERSION`, decision 0048): the document it draws, the
 * frame it draws it in, and the host side of the protocol the app speaks
 * with it over `postMessage`. The web and the desktop app frame the client's
 * app page; Android frames `connectorAppShell`'s. Both run the same
 * `connectorAppHost`. docs/architecture/security.md, "Connector apps", says
 * what each rule keeps out.
 */

/**
 * The `sandbox` of an app's frame: scripts, and forms, whose submission its
 * policy sends nowhere (`form-action 'none'`), so a form's own script still
 * runs. Never `allow-same-origin`, which would give the app the client's
 * origin, its storage and its session; never top navigation, popups or
 * modals. Every document the app makes inherits it.
 */
export const CONNECTOR_APP_FRAME_SANDBOX = "allow-scripts allow-forms";

/**
 * The object an Android WebView puts on `connectorAppShell`'s window to take
 * what the app sends: a `postMessage(string)` that receives each message as
 * JSON. Android's side names it with the same literal.
 */
export const CONNECTOR_APP_BRIDGE = "J3App";

/** The height an app's frame starts at: the one it last reported, or the default. */
export const connectorAppStartHeight = (viewId: ConnectorAppViewId): number =>
  appStartHeight(viewId);

/**
 * An app's document, ready for the client's app page or `connectorAppShell`:
 * the policy its server declared, as J3 Bots allows it, then the guard every
 * visual runs first (no WebRTC, which no policy covers, and no nested
 * document, which would have it again), then the document as its server
 * wrote it. They come before any of it, so the policy holds from its first
 * byte and the guard has run before its first script.
 *
 * Of the declared origins, none that reaches the host of `server`, the J3
 * Bots server the client speaks to, at any port, directly or through a
 * wildcard: an app never sends a request there, with or without credentials.
 *
 * Null when the document's markup holds what the guard could not watch,
 * another document or a declarative shadow root (`visualEscapesGuard`): the
 * client shows that it could not show it.
 */
export const connectorAppDocument = (
  view: Pick<ConnectorAppView, "html" | "csp">,
  server: URL,
): string | null =>
  visualEscapesGuard(view.html)
    ? null
    : "<!doctype html>" +
      `<meta http-equiv="Content-Security-Policy" content="${connectorAppContentPolicy(withoutServer(view.csp, server))}">` +
      '<meta name="viewport" content="width=device-width, initial-scale=1">' +
      `<script>${PAGE_GUARD}</script>` +
      view.html;

/** Whether `origin` (`ConnectorAppOrigin`) reaches `host`: the same host, or a wildcard over it. */
const reaches = (origin: string, host: string): boolean => {
  const named = origin.replace(/^[a-z]+:\/\//, "").replace(/:[0-9]+$/, "");
  return named.startsWith("*.") ? host.endsWith(named.slice(1)) : named === host;
};

/** `csp` without an origin that reaches the host of `server`. */
const withoutServer = (csp: ConnectorAppCsp, server: URL): ConnectorAppCsp => {
  // A host may be written with the root's trailing dot; an origin never is.
  const host = server.hostname.toLowerCase().replace(/\.$/, "");
  const kept = (origins: ReadonlyArray<string>) =>
    origins.filter((origin) => !reaches(origin, host));
  return {
    connectDomains: kept(csp.connectDomains),
    resourceDomains: kept(csp.resourceDomains),
    baseUriDomains: kept(csp.baseUriDomains),
  };
};

/** `text` as a double-quoted attribute's value: the parser gives back `text`. */
const attributeValue = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

// Passes on what the app's frame sends, from that frame's window alone, to
// the WebView's bridge as JSON; a request longer than any client takes is
// answered here, as the host answers it, so the app does not wait on it.
// Gives the app what the app's side hands `deliver`, as the web client would post it.
const RELAY = `(function(){var f=document.getElementById("app"),b=window[${JSON.stringify(CONNECTOR_APP_BRIDGE)}];window.addEventListener("message",function(e){if(e.source!==f.contentWindow||!b)return;var t;try{t=JSON.stringify(e.data);}catch(x){return;}if(typeof t!=="string")return;if(t.length>${MAX_CONNECTOR_APP_MESSAGE_LENGTH}){var d=e.data;if(d&&d.id!==undefined&&typeof d.method==="string")f.contentWindow.postMessage({jsonrpc:"2.0",id:d.id,error:{code:${DENIED},message:${JSON.stringify(TOO_LARGE)}}},"*");return;}b.postMessage(t);});window.deliver=function(t){f.contentWindow.postMessage(JSON.parse(t),"*");};})();`;

/**
 * The page a WebView loads to show `document`, as `connectorAppDocument`
 * builds it. A WebView loads its own page unsandboxed, so the app runs in a
 * frame sandboxed as on the web, under its own policy, and this page, under
 * the widest an app may have, relays its messages to and from the app's bridge
 * (`CONNECTOR_APP_BRIDGE`). The frame fills the page; the app sizes the
 * WebView to the height the app reports.
 */
export const connectorAppShell = (document: string): string =>
  "<!doctype html>" +
  `<meta http-equiv="Content-Security-Policy" content="${CONNECTOR_APP_WIDEST_POLICY}">` +
  '<meta name="viewport" content="width=device-width, initial-scale=1">' +
  "<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}iframe{display:block;width:100%;height:100%;border:0}</style>" +
  `<iframe id="app" sandbox="${CONNECTOR_APP_FRAME_SANDBOX}" srcdoc="${attributeValue(document)}"></iframe>` +
  `<script>${RELAY}</script>`;

/**
 * Whether a message reached the client from `frame`, the window of the app's
 * own frame: anything from another window, another app's or a visual's
 * included, is not the app's and is dropped unread.
 */
export const fromOwnFrame = (
  event: { readonly source: unknown },
  frame: object | null | undefined,
): boolean => frame !== null && frame !== undefined && event.source === frame;

// ---- The protocol --------------------------------------------------------------------

/** The most files one `ui/download-file` may hold. */
export const MAX_CONNECTOR_APP_DOWNLOADS = 8;

/** The most bytes the files of one `ui/download-file` may hold together. */
export const MAX_CONNECTOR_APP_DOWNLOAD_BYTES = 16 * 1024 * 1024;

const ToolCallParams = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.-]{1,128}$/)),
  arguments: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
});
const ReadParams = Schema.Struct({
  uri: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2_048)),
});
const ContextParams = Schema.Struct({
  content: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  structuredContent: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
});
const EmbeddedFile = Schema.Struct({
  type: Schema.Literal("resource"),
  resource: Schema.Union([
    Schema.Struct({
      uri: Schema.String,
      mimeType: Schema.optionalKey(Schema.String),
      text: Schema.String,
    }),
    Schema.Struct({
      uri: Schema.String,
      mimeType: Schema.optionalKey(Schema.String),
      blob: Schema.String,
    }),
  ]),
});
const LinkedFile = Schema.Struct({
  type: Schema.Literal("resource_link"),
  uri: Schema.String,
  name: Schema.String,
  mimeType: Schema.optionalKey(Schema.String),
});
const DownloadParams = Schema.Struct({
  contents: Schema.Array(Schema.Union([EmbeddedFile, LinkedFile])).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_CONNECTOR_APP_DOWNLOADS),
  ),
});

const decodeToolCall = Schema.decodeUnknownOption(ToolCallParams);
const decodeRead = Schema.decodeUnknownOption(ReadParams);
const decodeContextParams = Schema.decodeUnknownOption(ContextParams);
const decodeContext = Schema.decodeUnknownOption(ConnectorAppContext);
const decodeDownload = Schema.decodeUnknownOption(DownloadParams);

/** A tool call the app asked for: allowed or not, and what came of it. */
export type ConnectorAppAsk = "allowed" | "declined";

/** A file an app offers the operator (`ui/download-file`): its content, or an address to fetch it from. */
export type ConnectorAppDownload =
  | {
      readonly _tag: "file";
      /** A file name, with no folder in it, safe to save under. */
      readonly name: string;
      readonly mediaType: string;
      readonly bytes: Uint8Array;
    }
  | { readonly _tag: "link"; readonly name: string; readonly url: URL };

/** What a client does for the app, each when the app asks. */
export interface ConnectorAppHostOptions {
  readonly view: ConnectorAppView;
  readonly place: ConnectorAppPlace;
  /** Sends the app one message (`postMessage` to its frame's window, or through the shell). */
  readonly send: (message: HostMessage) => void;
  /**
   * Makes the call, as the bot (`connectorApp.callTool`), saying whether the
   * operator `allowed` it; null when the server could not be reached.
   */
  readonly callTool: (
    name: string,
    args: Schema.JsonObject,
    allowed: boolean,
  ) => Promise<ConnectorAppAnswer | null>;
  /** Reads the resource (`connectorApp.readResource`); null when the server could not be reached. */
  readonly readResource: (uri: string) => Promise<ConnectorAppAnswer | null>;
  /**
   * Keeps what the app sets as context for its bot (`connectorApp.setContext`);
   * null when the server could not be reached. Asked only when the server
   * offers it (`ConnectorAppView.modelContext`).
   */
  readonly setContext: (context: ConnectorAppContext) => Promise<ConnectorAppContextOutcome | null>;
  /**
   * Asks the operator whether the app may call `tool`, in the client's own
   * line beside the frame, where the app cannot reach: when the server
   * answers `needs-allow`, since the bot is not in full access as the call
   * comes. Each tool is asked once while the app is drawn.
   */
  readonly confirmCall: (tool: string) => Promise<ConnectorAppAsk>;
  /**
   * Shows the operator a message the app would send the bot as theirs; true
   * once they sent it, false when they put it aside. Nothing is sent unless
   * they press it.
   */
  readonly proposeMessage: (text: string) => Promise<boolean>;
  /** Asks the operator to open `url` in their browser; true once they opened it. */
  readonly openLink: (url: URL) => Promise<boolean>;
  /**
   * Shows the operator the files the app offers; true once they saved them,
   * false when they put them aside. Nothing is saved unless they press it.
   */
  readonly download: (files: ReadonlyArray<ConnectorAppDownload>) => Promise<boolean>;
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
}

/** The host's side of one drawn app. */
export interface ConnectorAppHost {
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
}

/** Why J3 Bots did not pass on a request, as the app reads it in its error. */
const REFUSAL_MESSAGE: Readonly<Record<ConnectorAppRefusal, string>> = {
  gone: "The connector was removed, or the bot no longer has it.",
  "not-for-apps": "The connector does not let apps call that tool.",
  unavailable: "The connector is not connected, or did not answer.",
  "too-large": TOO_LARGE,
  "needs-allow": "The operator did not allow this call.",
};

/** Whether a file name may hold `char`: not a control character, nor one that names a folder or a device. */
const safeInName = (char: string): boolean => {
  const code = char.codePointAt(0) ?? 0;
  return code > 0x1f && code !== 0x7f && !'/\\:*?"<>|'.includes(char);
};

/**
 * A file name safe to save under, from what the app named it: the last part
 * of its address, without anything that would reach another folder, or
 * "download" when nothing is left.
 */
export const connectorAppFileName = (named: string): string => {
  const last =
    named
      .split(/[/\\]/)
      .filter((part) => part !== "")
      .at(-1) ?? "";
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    // An address with a stray `%`: kept as written.
  }
  const safe = Array.from(decoded)
    .filter(safeInName)
    .join("")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 128);
  return safe === "" ? "download" : safe;
};

/** The files of a `ui/download-file`, or null when one of them cannot be offered. */
const downloadsOf = (params: unknown): ReadonlyArray<ConnectorAppDownload> | null => {
  const decoded = decodeDownload(params);
  if (Option.isNone(decoded)) return null;
  const files: Array<ConnectorAppDownload> = [];
  let bytes = 0;
  for (const item of decoded.value.contents) {
    if (item.type === "resource_link") {
      const url = linkOf(item.uri);
      if (url === null) return null;
      files.push({ _tag: "link", name: connectorAppFileName(item.name), url });
      continue;
    }
    const { resource } = item;
    const content =
      "text" in resource
        ? Option.some(new TextEncoder().encode(resource.text))
        : Result.getSuccess(Base64.decode(resource.blob));
    if (Option.isNone(content)) return null;
    bytes += content.value.byteLength;
    if (bytes > MAX_CONNECTOR_APP_DOWNLOAD_BYTES) return null;
    files.push({
      _tag: "file",
      name: connectorAppFileName(resource.uri),
      mediaType: resource.mimeType ?? "application/octet-stream",
      bytes: content.value,
    });
  }
  return files;
};

/**
 * The host side of the protocol for one drawn connector's app, on the
 * extension's core (`mcpAppHost`). Once the app says it is initialized, it
 * gives it the tool's input and its answer. It passes on the app's
 * `tools/call` and `resources/read` to its own connector, through J3 Bots,
 * asking the operator first when the bot's permission mode asks for its own
 * calls; it takes a `ui/download-file` as files the operator may save and a
 * `ui/update-model-context` as context for its bot.
 */
export const connectorAppHost = (options: ConnectorAppHostOptions): ConnectorAppHost => {
  const { view } = options;
  const allowed = new Set<string>();
  const asking = new Map<string, Promise<ConnectorAppAsk>>();

  const answer = (replies: McpAppReplies, id: RequestId, outcome: ConnectorAppAnswer | null) => {
    if (outcome === null) {
      return replies.error(id, INTERNAL_ERROR, "J3 Bots could not reach its server.");
    }
    if (outcome._tag === "refused") {
      return replies.error(id, DENIED, REFUSAL_MESSAGE[outcome.reason]);
    }
    return replies.result(id, outcome.result);
  };

  /** Asks the operator once per tool while the app is drawn; a call asked meanwhile waits on the same answer. */
  const mayCall = (tool: string): Promise<ConnectorAppAsk> => {
    if (allowed.has(tool)) return Promise.resolve("allowed");
    const pending = asking.get(tool);
    if (pending !== undefined) return pending;
    const ask = options.confirmCall(tool).then((outcome) => {
      asking.delete(tool);
      if (outcome === "allowed") allowed.add(tool);
      return outcome;
    });
    asking.set(tool, ask);
    return ask;
  };

  const callTool = async (replies: McpAppReplies, id: RequestId, params: unknown) => {
    const call = decodeToolCall(params);
    if (Option.isNone(call)) return replies.error(id, INVALID_PARAMS, "A tool call names a tool.");
    const args = call.value.arguments ?? {};
    if (!fitsUtf8(JSON.stringify(args), MAX_CONNECTOR_APP_DATA_BYTES)) {
      return replies.error(id, DENIED, REFUSAL_MESSAGE["too-large"]);
    }
    const { name } = call.value;
    const declined = () => replies.error(id, DENIED, REFUSAL_MESSAGE["needs-allow"]);
    // The server says whether the bot's mode asks for this call, as it is now.
    let outcome = await options.callTool(name, args, allowed.has(name));
    if (outcome?._tag === "refused" && outcome.reason === "needs-allow") {
      if ((await mayCall(name)) === "declined") return declined();
      outcome = await options.callTool(name, args, true);
    }
    answer(replies, id, outcome);
  };

  const readResource = async (replies: McpAppReplies, id: RequestId, params: unknown) => {
    const read = decodeRead(params);
    if (Option.isNone(read)) return replies.error(id, INVALID_PARAMS, "A read names a resource.");
    answer(replies, id, await options.readResource(read.value.uri));
  };

  const download = async (replies: McpAppReplies, id: RequestId, params: unknown) => {
    const files = downloadsOf(params);
    if (files === null) return replies.error(id, INVALID_PARAMS, "Invalid content");
    if (await options.download(files)) return replies.result(id, {});
    replies.error(id, DENIED, "Download denied by user");
  };

  const updateContext = async (replies: McpAppReplies, id: RequestId, params: unknown) => {
    if (view.modelContext !== true) return replies.error(id, DENIED, "Context update denied");
    const decoded = decodeContextParams(params);
    if (Option.isNone(decoded)) return replies.error(id, INVALID_PARAMS, "Invalid context");
    const blocks = decoded.value.content ?? [];
    // Text and structured content only, as `hostCapabilities` says.
    if (blocks.some((block) => Option.isNone(decodeTextBlock(block)))) {
      return replies.error(
        id,
        INVALID_PARAMS,
        "J3 Bots takes text and structured content as context.",
      );
    }
    const context = decodeContext({
      text: textOf(blocks),
      structured: decoded.value.structuredContent ?? null,
    });
    if (Option.isNone(context)) return replies.error(id, DENIED, REFUSAL_MESSAGE["too-large"]);
    const outcome = await options.setContext(context.value);
    if (outcome === null) {
      return replies.error(id, INTERNAL_ERROR, "J3 Bots could not reach its server.");
    }
    if (outcome._tag === "refused") {
      return replies.error(id, DENIED, REFUSAL_MESSAGE[outcome.reason]);
    }
    replies.result(id, {});
  };

  const core = mcpAppHost({
    place: options.place,
    send: options.send,
    heightKey: view.viewId,
    hostCapabilities: {
      openLinks: {},
      downloadFile: {},
      serverTools: {},
      serverResources: {},
      logging: {},
      message: { text: {} },
      ...(view.modelContext === true
        ? { updateModelContext: { text: {}, structuredContent: {} } }
        : {}),
      sandbox: {
        permissions: {},
        csp: {
          connectDomains: [...view.csp.connectDomains],
          resourceDomains: [...view.csp.resourceDomains],
          frameDomains: [],
          baseUriDomains: [...view.csp.baseUriDomains],
        },
      },
    },
    hostContext: {
      toolInfo: {
        tool: {
          name: view.tool.name,
          ...(view.tool.title === null ? {} : { title: view.tool.title }),
          description: view.tool.description,
          inputSchema: view.tool.inputSchema,
        },
      },
    },
    proposeMessage: options.proposeMessage,
    openLink: options.openLink,
    setDisplayMode: options.setDisplayMode,
    onModes: options.onModes,
    onHeight: options.onHeight,
    // Once the app is ready: the call's input, then its answer, or why there is none.
    onInitialized: ({ notify }) => {
      notify("ui/notifications/tool-input", { arguments: view.input });
      if (view.result === null) {
        notify("ui/notifications/tool-cancelled", {
          reason: "J3 Bots did not keep this call's answer for the app.",
        });
      } else {
        notify("ui/notifications/tool-result", view.result);
      }
    },
    request: (id, method, params, replies) => {
      switch (method) {
        case "tools/call":
          void callTool(replies, id, params);
          return true;
        case "resources/read":
          void readResource(replies, id, params);
          return true;
        case "ui/download-file":
          void download(replies, id, params);
          return true;
        case "ui/update-model-context":
          void updateContext(replies, id, params);
          return true;
        default:
          return false;
      }
    },
  });

  return { receive: core.receive, placeChanged: core.placeChanged, teardown: core.teardown };
};
