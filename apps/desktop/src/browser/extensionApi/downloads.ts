// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- whether a download's file is still there is asked of the file system as an extension's call runs.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { app, shell } from "electron";
import type { DownloadRecord, Downloads } from "../downloads.ts";
import type { Loaded } from "./loaded.ts";
import { type Caller, refuse, type Router } from "./router.ts";

// `chrome.downloads` over the browser's own downloads (`downloads.ts`): the
// person's, as the downloads page lists them. A bot's download is the
// server's and a private tab's is none of an extension's, so neither is
// listed. A download an extension begins is the person's, and goes where
// theirs go, warned about as theirs are. What an item says, the events, the
// checks and the messages are Chromium's (**Read** at 152cb858,
// `chrome/browser/extensions/api/downloads/downloads_api.cc` and
// `download_extension_errors.h`). Electron tells neither why a download was
// interrupted, so an interrupted one says `NETWORK_FAILED`, nor what began
// it with a request body, so a download is begun with GET alone.

const INVALID_ID = "Invalid downloadId";
const INVALID_URL = "Invalid URL";
const INVALID_FILENAME = "Invalid filename";
const UNSAFE_HEADER = "Unsafe request header name";
const INVALID_HEADER_NAME = "Invalid request header name";
const INVALID_HEADER_VALUE = "Invalid request header value";
const NOT_IN_PROGRESS = "Download must be in progress";
const NOT_RESUMABLE = "DownloadItem.canResume must be true";
const NOT_COMPLETE = "Download must be complete";
const NOT_DANGEROUS = "Download must be dangerous";
const FILE_ALREADY_DELETED = "Download file already deleted";
const FILE_NOT_REMOVED = "Unable to remove file";
const EMPTY_FILE = "Filename not yet determined";
const ICON_NOT_FOUND = "Icon not found";
const INVALID_QUERY_LIMIT = "Invalid query limit";
const INVALID_ORDER_BY = "Invalid orderBy field";
const OPEN_PERMISSION = 'The "downloads.open" permission is required';
const USER_GESTURE = "User gesture required";
/** Electron begins a download only as a GET: J3's own message. */
const GET_ONLY = "This browser begins a download only with the GET method.";

/** How many items a search answers when it names no limit. */
const QUERY_LIMIT = 1000;

/** Header names a page may not set, as Chromium refuses them (the Fetch standard's forbidden names). */
const FORBIDDEN_HEADERS = new Set([
  "accept-charset",
  "accept-encoding",
  "access-control-request-headers",
  "access-control-request-method",
  "connection",
  "content-length",
  "cookie",
  "cookie2",
  "date",
  "dnt",
  "expect",
  "host",
  "keep-alive",
  "origin",
  "referer",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "via",
]);
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const opt = Schema.optional;
const Id = Schema.Int;
const DownloadOptions = Schema.Struct({
  url: Schema.String,
  filename: opt(Schema.String),
  conflictAction: opt(Schema.Literals(["uniquify", "overwrite", "prompt"])),
  saveAs: opt(Schema.Boolean),
  method: opt(Schema.Literals(["GET", "POST"])),
  headers: opt(Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String }))),
  body: opt(Schema.String),
});
const State = Schema.Literals(["in_progress", "interrupted", "complete"]);
const Query = Schema.Struct({
  query: opt(Schema.Array(Schema.String)),
  startedBefore: opt(Schema.String),
  startedAfter: opt(Schema.String),
  endedBefore: opt(Schema.String),
  endedAfter: opt(Schema.String),
  totalBytesGreater: opt(Schema.Finite),
  totalBytesLess: opt(Schema.Finite),
  filenameRegex: opt(Schema.String),
  urlRegex: opt(Schema.String),
  finalUrlRegex: opt(Schema.String),
  limit: opt(Schema.Int),
  orderBy: opt(Schema.Array(Schema.String)),
  id: opt(Id),
  url: opt(Schema.String),
  finalUrl: opt(Schema.String),
  filename: opt(Schema.String),
  danger: opt(Schema.String),
  mime: opt(Schema.String),
  startTime: opt(Schema.String),
  endTime: opt(Schema.String),
  state: opt(State),
  paused: opt(Schema.Boolean),
  error: opt(Schema.String),
  bytesReceived: opt(Schema.Finite),
  totalBytes: opt(Schema.Finite),
  fileSize: opt(Schema.Finite),
  exists: opt(Schema.Boolean),
});
type Query = typeof Query.Type;
const IconOptions = Schema.Struct({ size: opt(Schema.Literals([16, 32])) });

/** A download as the extensions are told it: `downloads.DownloadItem`. */
export interface ChromeDownload {
  readonly id: number;
  readonly url: string;
  readonly finalUrl: string;
  readonly referrer: string;
  readonly filename: string;
  readonly incognito: false;
  readonly danger: "file" | "safe";
  readonly mime: string;
  readonly startTime: string;
  readonly endTime?: string;
  readonly estimatedEndTime?: string;
  readonly state: typeof State.Type;
  readonly paused: boolean;
  readonly canResume: boolean;
  readonly error?: "USER_CANCELED" | "NETWORK_FAILED";
  readonly bytesReceived: number;
  readonly totalBytes: number;
  readonly fileSize: number;
  readonly exists: boolean;
  readonly byExtensionId?: string;
  readonly byExtensionName?: string;
}

/** The fields `onChanged` tells of, as Chromium's `DownloadItemToJSON` names them, the bytes received aside. */
const WATCHED = [
  "url",
  "finalUrl",
  "filename",
  "danger",
  "mime",
  "startTime",
  "endTime",
  "state",
  "canResume",
  "paused",
  "error",
  "totalBytes",
  "fileSize",
  "exists",
] as const;

/** The number an extension knows the download `id` by, the same from launch to launch. */
const downloadNumberOf = (id: string): number => {
  // FNV-1a, 31 bits, never 0.
  let hash = 0x811c9dc5;
  for (let at = 0; at < id.length; at += 1) {
    hash ^= id.charCodeAt(at);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash & 0x7fffffff || 1;
};

/** `record` as Chrome tells a download, at `now`. */
const chromeDownloadOf = (
  record: DownloadRecord,
  now: number,
  exists: (path: string) => boolean,
): ChromeDownload => {
  const { entry } = record;
  const live = entry.state === "progressing" || entry.state === "paused";
  const remaining =
    entry.state === "progressing" && entry.speed > 0 && entry.total > entry.received
      ? ((entry.total - entry.received) / entry.speed) * 1000
      : null;
  return {
    id: downloadNumberOf(entry.id),
    url: record.firstUrl,
    finalUrl: record.finalUrl,
    referrer: record.referrer,
    filename: record.path ?? "",
    incognito: false,
    // An insecure one waits for the person as Chrome's does, which counts it no danger.
    danger: entry.danger === "file" ? "file" : "safe",
    mime: record.mime,
    startTime: isoOf(entry.at),
    ...(record.ended === null ? {} : { endTime: isoOf(record.ended) }),
    ...(remaining === null ? {} : { estimatedEndTime: isoOf(now + remaining) }),
    state: live ? "in_progress" : entry.state === "completed" ? "complete" : "interrupted",
    paused: entry.state === "paused",
    canResume: entry.state === "paused" || entry.resumable,
    ...(entry.state === "cancelled"
      ? { error: "USER_CANCELED" }
      : entry.state === "interrupted"
        ? { error: "NETWORK_FAILED" }
        : {}),
    bytesReceived: entry.received,
    totalBytes: entry.total,
    fileSize: entry.total,
    exists: entry.state !== "completed" || (record.path !== null && exists(record.path)),
    ...(record.byExtension === null
      ? {}
      : { byExtensionId: record.byExtension.id, byExtensionName: record.byExtension.name }),
  };
};

const regexOf = (source: string | undefined) => {
  if (source === undefined) return null;
  try {
    return new RegExp(source);
  } catch {
    return refuse("Invalid query filter");
  }
};
/** A time as an extension reads one: ISO 8601, in UTC. */
const isoOf = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));

const timeOf = (text: string | undefined) => {
  if (text === undefined) return null;
  const at = DateTime.make(text);
  return Option.isSome(at) ? DateTime.toEpochMillis(at.value) : refuse("Invalid query filter");
};

/**
 * The downloads `query` finds, as Chromium's `DownloadQuery` finds them:
 * each field given equal, each word of `query` in the file's name or an
 * address (`-word` in neither), the times and sizes within their bounds,
 * ordered by `orderBy` (`-` for the most first; the latest begun first
 * when none), at most `limit` (0 for all).
 */
export const searchDownloads = (
  items: ReadonlyArray<ChromeDownload>,
  query: Query,
): ReadonlyArray<ChromeDownload> => {
  const limit = query.limit ?? QUERY_LIMIT;
  if (limit < 0) refuse(INVALID_QUERY_LIMIT);
  const filenameRegex = regexOf(query.filenameRegex);
  const urlRegex = regexOf(query.urlRegex);
  const finalUrlRegex = regexOf(query.finalUrlRegex);
  const bounds = {
    startedBefore: timeOf(query.startedBefore),
    startedAfter: timeOf(query.startedAfter),
    endedBefore: timeOf(query.endedBefore),
    endedAfter: timeOf(query.endedAfter),
  };
  const startTime = timeOf(query.startTime);
  const endTime = timeOf(query.endTime);
  const terms = (query.query ?? []).map((term) => term.toLocaleLowerCase());
  const found = items.filter((item) => {
    const started = timeOf(item.startTime);
    const ended = timeOf(item.endTime);
    const text = `${item.filename} ${item.url} ${item.finalUrl}`.toLocaleLowerCase();
    return (
      (query.id === undefined || item.id === query.id) &&
      (query.url === undefined || item.url === query.url) &&
      (query.finalUrl === undefined || item.finalUrl === query.finalUrl) &&
      (query.filename === undefined || item.filename === query.filename) &&
      (query.danger === undefined || item.danger === query.danger) &&
      (query.mime === undefined || item.mime === query.mime) &&
      (startTime === null || started === startTime) &&
      (endTime === null || ended === endTime) &&
      (query.state === undefined || item.state === query.state) &&
      (query.paused === undefined || item.paused === query.paused) &&
      (query.error === undefined || item.error === query.error) &&
      (query.bytesReceived === undefined || item.bytesReceived === query.bytesReceived) &&
      (query.totalBytes === undefined || item.totalBytes === query.totalBytes) &&
      (query.fileSize === undefined || item.fileSize === query.fileSize) &&
      (query.exists === undefined || item.exists === query.exists) &&
      (query.totalBytesGreater === undefined || item.totalBytes > query.totalBytesGreater) &&
      (query.totalBytesLess === undefined || item.totalBytes < query.totalBytesLess) &&
      (bounds.startedBefore === null || (started !== null && started < bounds.startedBefore)) &&
      (bounds.startedAfter === null || (started !== null && started > bounds.startedAfter)) &&
      (bounds.endedBefore === null || (ended !== null && ended < bounds.endedBefore)) &&
      (bounds.endedAfter === null || (ended !== null && ended > bounds.endedAfter)) &&
      (filenameRegex === null || filenameRegex.test(item.filename)) &&
      (urlRegex === null || urlRegex.test(item.url)) &&
      (finalUrlRegex === null || finalUrlRegex.test(item.finalUrl)) &&
      terms.every((term) =>
        term.startsWith("-") ? !text.includes(term.slice(1)) : text.includes(term),
      )
    );
  });
  const order = query.orderBy ?? ["-startTime"];
  const keys = order
    .filter((key) => key !== "")
    .map((key) => {
      const field = key.startsWith("-") ? key.slice(1) : key;
      if (!ORDERABLE.has(field)) refuse(INVALID_ORDER_BY);
      return { field, descending: key.startsWith("-") };
    });
  const sorted = found.toSorted((a, b) => {
    for (const { field, descending } of keys) {
      const left = orderValue(a, field);
      const right = orderValue(b, field);
      if (left === right) continue;
      const before = left < right ? -1 : 1;
      return descending ? -before : before;
    }
    return 0;
  });
  return limit === 0 ? sorted : sorted.slice(0, limit);
};

const ORDERABLE = new Set([
  "id",
  "url",
  "finalUrl",
  "filename",
  "danger",
  "mime",
  "startTime",
  "endTime",
  "state",
  "paused",
  "error",
  "bytesReceived",
  "totalBytes",
  "fileSize",
  "exists",
]);

const orderValue = (item: ChromeDownload, field: string): string | number => {
  const value: unknown = Reflect.get(item, field);
  if (typeof value === "number" || typeof value === "string") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  return "";
};

/** A file's name an extension gives, as one under the downloads folder; refused when it reaches out of it. */
export const downloadPathOf = (filename: string): string => {
  const parts = filename.split(/[/\\]/);
  if (
    filename.trim() === "" ||
    NodePath.isAbsolute(filename) ||
    /^[A-Za-z]:/.test(filename) ||
    parts.some((part) => part === "" || part === "." || part === ".." || part.trim() !== part)
  )
    refuse(INVALID_FILENAME);
  return parts.join(NodePath.sep);
};

export const makeDownloadsApi = (options: {
  readonly router: Router;
  readonly downloads: Downloads;
  readonly now: () => number;
  /** The person's ask to keep a dangerous download an extension asked to keep: answers their yes. */
  readonly confirmKeep: (name: string, extension: Loaded) => Promise<boolean>;
}) => {
  const { router, downloads } = options;
  const permission = "downloads";
  const exists = (path: string) => NodeFS.existsSync(path);

  const items = () =>
    downloads.records().map((record) => ({
      record,
      item: chromeDownloadOf(record, options.now(), exists),
    }));
  const find = (id: number) => {
    const found = items().find((each) => each.item.id === id);
    if (found === undefined) refuse(INVALID_ID);
    return found;
  };

  router.handle("downloads.download", {
    permission,
    args: Schema.Tuple([DownloadOptions]),
    run: async (caller, [asked]) => {
      const url = URL.parse(asked.url);
      if (url === null || !["http:", "https:", "data:", "blob:"].includes(url.protocol))
        refuse(INVALID_URL);
      if ((asked.method ?? "GET") !== "GET" || asked.body !== undefined) refuse(GET_ONLY);
      const headers: Record<string, string> = {};
      for (const { name, value } of asked.headers ?? []) {
        if (!TOKEN.test(name)) refuse(INVALID_HEADER_NAME);
        const lower = name.toLowerCase();
        if (FORBIDDEN_HEADERS.has(lower) || lower.startsWith("proxy-") || lower.startsWith("sec-"))
          refuse(UNSAFE_HEADER);
        if (/[\0\r\n]/.test(value)) refuse(INVALID_HEADER_VALUE);
        headers[name] = value;
      }
      const begun = await downloads.begin({
        url: url.href,
        headers,
        filename: asked.filename === undefined ? null : downloadPathOf(asked.filename),
        conflict: asked.conflictAction ?? "uniquify",
        saveAs: asked.saveAs ?? null,
        by: { id: caller.extension.id, name: caller.extension.name },
      });
      if (begun._tag === "failed") refuse(begun.error);
      return downloadNumberOf(begun.id);
    },
  });
  router.handle("downloads.search", {
    permission,
    args: Schema.Tuple([Query]),
    run: (_caller, [query]) =>
      searchDownloads(
        items().map((each) => each.item),
        query,
      ),
  });
  router.handle("downloads.pause", {
    permission,
    args: Schema.Tuple([Id]),
    run: (_caller, [id]) => {
      const { record, item } = find(id);
      if (item.state !== "in_progress") refuse(NOT_IN_PROGRESS);
      downloads.command({ _tag: "pauseDownload", id: record.entry.id }, "shared", null);
    },
  });
  router.handle("downloads.resume", {
    permission,
    args: Schema.Tuple([Id]),
    run: (_caller, [id]) => {
      const { record, item } = find(id);
      if (record.entry.state === "cancelled" || (item.state === "interrupted" && !item.canResume))
        refuse(NOT_RESUMABLE);
      downloads.command({ _tag: "resumeDownload", id: record.entry.id }, "shared", null);
    },
  });
  router.handle("downloads.cancel", {
    permission,
    args: Schema.Tuple([Id]),
    run: (_caller, [id]) => {
      // As Chrome's, one that is not there or has ended is cancelled already.
      const found = items().find((each) => each.item.id === id);
      if (found !== undefined && found.item.state === "in_progress")
        downloads.command({ _tag: "cancelDownload", id: found.record.entry.id }, "shared", null);
    },
  });
  router.handle("downloads.erase", {
    permission,
    args: Schema.Tuple([Query]),
    run: (_caller, [query]) => {
      const all = items();
      const erased = searchDownloads(
        all.map((each) => each.item),
        query,
      ).filter((item) => item.state !== "in_progress");
      for (const item of erased) {
        const found = all.find((each) => each.item.id === item.id);
        if (found !== undefined)
          downloads.command({ _tag: "removeDownload", id: found.record.entry.id }, "shared", null);
      }
      return erased.map((item) => item.id);
    },
  });
  router.handle("downloads.removeFile", {
    permission,
    args: Schema.Tuple([Id]),
    run: async (_caller, [id]) => {
      const { record, item } = find(id);
      if (item.state !== "complete") refuse(NOT_COMPLETE);
      if (!item.exists) refuse(FILE_ALREADY_DELETED);
      if (!(await downloads.removeFile(record.entry.id))) refuse(FILE_NOT_REMOVED);
    },
  });
  router.handle("downloads.open", {
    permission,
    gesture: USER_GESTURE,
    args: Schema.Tuple([Id]),
    run: (caller, [id]) => {
      if (!mayOpen(caller)) refuse(OPEN_PERMISSION);
      const { record, item } = find(id);
      if (item.state !== "complete") refuse(NOT_COMPLETE);
      if (!item.exists) refuse(FILE_ALREADY_DELETED);
      downloads.command({ _tag: "openDownload", id: record.entry.id }, "shared", null);
    },
  });
  router.handle("downloads.show", {
    permission,
    args: Schema.Tuple([Id]),
    run: (_caller, [id]) => {
      const { record } = find(id);
      downloads.command({ _tag: "showDownload", id: record.entry.id }, "shared", null);
      return true;
    },
  });
  router.handle("downloads.showDefaultFolder", {
    permission,
    args: Schema.Tuple([]),
    run: () => void shell.openPath(downloads.settings().folder),
  });
  router.handle("downloads.acceptDanger", {
    permission,
    args: Schema.Tuple([Id]),
    run: async (caller, [id]) => {
      const { record, item } = find(id);
      if (item.state !== "in_progress") refuse(NOT_IN_PROGRESS);
      if (item.danger === "safe") refuse(NOT_DANGEROUS);
      // As Chrome's, the person is asked: an extension never keeps a dangerous file itself.
      if (await options.confirmKeep(record.entry.name, caller.extension))
        downloads.command({ _tag: "keepDownload", id: record.entry.id }, "shared", null);
    },
  });
  router.handle("downloads.getFileIcon", {
    permission,
    args: Schema.Tuple([Id, opt(IconOptions)]),
    run: async (_caller, [id, iconOptions]) => {
      const { item } = find(id);
      if (item.filename === "") refuse(EMPTY_FILE);
      // The picture the system shows for the file, as Chrome's, at 16 or 32 pixels.
      const icon = await app
        .getFileIcon(item.filename, { size: iconOptions?.size === 16 ? "small" : "normal" })
        .catch(() => null);
      if (icon === null || icon.isEmpty()) refuse(ICON_NOT_FOUND);
      return icon.toDataURL();
    },
  });

  // What changed, as Chrome's events tell it: one begun, one taken off the list, and the fields
  // of one that changed, each with what it was and what it is.
  let heard = new Map(items().map(({ item }) => [item.id, item]));
  downloads.watch(() => {
    const now = new Map(items().map(({ item }) => [item.id, item]));
    for (const [id, item] of now) {
      const was = heard.get(id);
      if (was === undefined) {
        router.emit("downloads.onCreated", () => [item]);
        continue;
      }
      const delta: Record<string, unknown> = {};
      for (const field of WATCHED) {
        const before = was[field];
        const after = item[field];
        if (before === after) continue;
        delta[field] = {
          ...(before === undefined ? {} : { previous: before }),
          ...(after === undefined ? {} : { current: after }),
        };
      }
      if (Object.keys(delta).length > 0)
        router.emit("downloads.onChanged", () => [{ id, ...delta }]);
    }
    for (const id of heard.keys()) if (!now.has(id)) router.emit("downloads.onErased", () => [id]);
    heard = now;
  });
};

/** Whether `caller`'s extension may open a download's file: `downloads.open`. */
const mayOpen = (caller: Caller) =>
  (caller.extension.manifest.permissions ?? []).includes("downloads.open") ||
  caller.extension.granted.permissions.has("downloads.open");
