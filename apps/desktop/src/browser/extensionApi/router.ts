// SPDX-License-Identifier: AGPL-3.0-or-later
import { BrowserExtensionId } from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type IpcMainServiceWorkerEvent,
  type IpcMainServiceWorkerInvokeEvent,
  type ServiceWorkerMain,
  type Session,
  type WebContents,
  type WebFrameMain,
} from "electron";
import {
  type Answer,
  EXTENSION_CALL,
  EXTENSION_EVENT,
  EXTENSION_LISTEN,
  NATIVE_EVENT,
  NATIVE_POST,
} from "./wire.ts";
import type { Loaded } from "./loaded.ts";

// Where an extension's calls arrive and its events leave (decision 0178).
// Who calls is read from the sender, never from what it sends: a frame by
// its origin, a service worker by its scope, each in the shared tabs'
// session and of an extension loaded there. Each call's arguments are
// decoded with the schema its handler names before it runs, and a failed
// call answers Chrome's kind of message, never a cause's own.

/** Who made a call: one of an extension's own pages, in a frame, or its service worker. */
export type Caller =
  | {
      readonly _tag: "frame";
      readonly extension: Loaded;
      readonly frame: WebFrameMain;
      readonly contents: WebContents;
    }
  | { readonly _tag: "worker"; readonly extension: Loaded; readonly worker: ServiceWorkerMain };

/** Why a call failed, in the words Chrome gives the extension. */
export class ApiError extends Schema.TaggedError<ApiError>()("ApiError", {
  message: Schema.String,
}) {}

/** Fails the call with Chrome's message `message`. */
export function refuse(message: string): never {
  throw new ApiError({ message });
}

/** A call the router answers: its arguments' schema, what it needs, and what it does. */
interface Handler<A extends ReadonlyArray<unknown>> {
  readonly args: Schema.Codec<A, unknown>;
  /** The permission the extension's manifest must ask for, if any. */
  readonly permission?: string;
  /**
   * Chrome's message for a call made outside a user gesture, for a call that
   * needs one: in a listener of an event the person's act raised, or on a
   * page of the extension's the person just used.
   */
  readonly gesture?: string;
  readonly run: (caller: Caller, args: A) => unknown;
}

/** A native port's ends in the main process: what the extension sends, and its close. */
interface NativeEnds {
  readonly receive: (message: string) => void;
  readonly close: () => void;
}

/** One context of an extension that listens: a page's frame, or its worker, woken for its events. */
type Listener =
  | { readonly _tag: "frame"; readonly extension: BrowserExtensionId; readonly frame: WebFrameMain }
  | { readonly _tag: "worker"; readonly extension: BrowserExtensionId };

export interface Router {
  readonly handle: <A extends ReadonlyArray<unknown>>(name: string, handler: Handler<A>) => void;
  /**
   * Tells each extension that listens for `name` of it, with the arguments
   * `argsFor` gives that extension: `null` keeps it from that one. A worker
   * is woken for its events, as Chrome wakes one. `gesture`: the person's
   * act raised it, and a listener's calls as it runs are made in a user
   * gesture, as Chrome has them.
   */
  readonly emit: (
    name: string,
    argsFor: (extension: Loaded) => ReadonlyArray<unknown> | null,
    only?: BrowserExtensionId,
    gesture?: boolean,
  ) => void;
  /** Whether `extension` listens for `name` anywhere. */
  readonly listens: (extension: BrowserExtensionId, name: string) => boolean;
  /** Opens the native port `port` of `caller`, whose messages go to `ends`. */
  readonly openPort: (
    caller: Caller,
    port: string,
    ends: NativeEnds,
  ) => {
    /** Hands the extension a message from its host. */
    readonly deliver: (message: string) => void;
    /** Tells the extension its host is gone, with why, or nothing for its own disconnect. */
    readonly closed: (error: string | null) => void;
  };
  /** Forgets what `extension` listened for, as it unloads. */
  readonly forget: (extension: BrowserExtensionId) => void;
}

const frameKey = (frame: WebFrameMain) => `frame:${frame.processId}:${frame.routingId}`;
const workerKey = (extension: BrowserExtensionId) => `worker:${extension}`;
const decodeId = Schema.decodeUnknownOption(BrowserExtensionId);

/** The extension whose `chrome-extension:` origin or scope `address` is. */
const extensionOf = (address: string) => {
  const url = URL.parse(address);
  return url === null || url.protocol !== "chrome-extension:"
    ? Option.none()
    : decodeId(url.hostname);
};

export const makeRouter = (options: {
  readonly shared: Session;
  /** The extension `id`, while it is loaded in the shared session. */
  readonly loaded: (id: BrowserExtensionId) => Loaded | undefined;
  /** Logs what went wrong in the app's own code, which no extension is told. */
  readonly logError: (message: string, cause: unknown) => void;
}): Router => {
  const { shared } = options;
  /** A failure's answer: Chrome's message, or a plain one for anything else, logged. */
  const failed = (name: string, cause: unknown): Answer => {
    if (Schema.is(ApiError)(cause)) return { ok: false, error: cause.message };
    options.logError(`An extension's call to ${name} failed`, cause);
    return { ok: false, error: "An unexpected error occurred." };
  };
  /** Each call's handler, its arguments decoded as it names. */
  const handlers = new Map<
    string,
    {
      readonly permission: string | undefined;
      readonly gesture: string | undefined;
      readonly run: (caller: Caller, args: unknown) => Promise<Answer>;
    }
  >();
  /** Who listens for each event, by the listener's key. */
  const listeners = new Map<string, Map<string, Listener>>();
  /** Each open native port, by its id, with the caller that opened it. */
  const ports = new Map<string, { readonly owner: string; readonly ends: NativeEnds }>();
  const watched = new WeakSet<WebContents>();

  const callerOfFrame = (event: IpcMainEvent | IpcMainInvokeEvent): Caller | null => {
    const frame = event.senderFrame;
    if (frame === null || event.sender.session !== shared) return null;
    const id = extensionOf(frame.origin);
    if (Option.isNone(id)) return null;
    const extension = options.loaded(id.value);
    return extension === undefined
      ? null
      : { _tag: "frame", extension, frame, contents: event.sender };
  };
  const callerOfWorker = (
    event: IpcMainServiceWorkerEvent | IpcMainServiceWorkerInvokeEvent,
  ): Caller | null => {
    if (event.session !== shared) return null;
    const id = extensionOf(event.serviceWorker.scope);
    if (Option.isNone(id)) return null;
    const extension = options.loaded(id.value);
    return extension === undefined
      ? null
      : { _tag: "worker", extension, worker: event.serviceWorker };
  };
  const ownerOf = (caller: Caller) =>
    caller._tag === "frame" ? frameKey(caller.frame) : workerKey(caller.extension.id);

  const call = async (
    caller: Caller | null,
    name: unknown,
    args: unknown,
    gesture: unknown,
  ): Promise<Answer> => {
    if (caller === null) return { ok: false, error: "No extension may make this call here." };
    const handler = typeof name === "string" ? handlers.get(name) : undefined;
    if (handler === undefined || typeof name !== "string")
      return { ok: false, error: `${String(name)} is not available.` };
    if (
      handler.permission !== undefined &&
      !(caller.extension.manifest.permissions ?? []).includes(handler.permission) &&
      !caller.extension.granted.permissions.has(handler.permission)
    )
      return {
        ok: false,
        error: `'${handler.permission}' permission is required to call ${name}.`,
      };
    if (handler.gesture !== undefined && gesture !== true)
      return { ok: false, error: handler.gesture };
    return await handler.run(caller, args);
  };

  const listen = (caller: Caller | null, name: unknown, listening: unknown) => {
    if (caller === null || typeof name !== "string" || typeof listening !== "boolean") return;
    const key = ownerOf(caller);
    const of = listeners.get(name) ?? new Map<string, Listener>();
    listeners.set(name, of);
    if (!listening) {
      of.delete(key);
      return;
    }
    // A worker's listeners outlast it: it is woken for its events, as Chrome's is.
    if (caller._tag === "worker") {
      of.set(key, { _tag: "worker", extension: caller.extension.id });
      return;
    }
    of.set(key, { _tag: "frame", extension: caller.extension.id, frame: caller.frame });
    if (watched.has(caller.contents)) return;
    watched.add(caller.contents);
    const { contents } = caller;
    contents.once("destroyed", () => {
      for (const each of listeners.values())
        for (const [at, listener] of each)
          if (
            listener._tag === "frame" &&
            (listener.frame.isDestroyed() || listener.frame.detached)
          )
            each.delete(at);
    });
  };

  const post = (caller: Caller | null, port: unknown, message: unknown) => {
    if (caller === null || typeof port !== "string") return;
    const open = ports.get(port);
    if (open === undefined || open.owner !== ownerOf(caller)) return;
    if (typeof message === "string") open.ends.receive(message);
    else {
      ports.delete(port);
      open.ends.close();
    }
  };

  ipcMain.handle(EXTENSION_CALL, (event, name: unknown, args: unknown, gesture: unknown) =>
    call(callerOfFrame(event), name, args, gesture),
  );
  ipcMain.on(EXTENSION_LISTEN, (event, name: unknown, listening: unknown) =>
    listen(callerOfFrame(event), name, listening),
  );
  ipcMain.on(NATIVE_POST, (event, port: unknown, message: unknown) =>
    post(callerOfFrame(event), port, message),
  );
  // A worker's messages come on its own channels, which it has from as it starts.
  const workers = new WeakSet<ServiceWorkerMain>();
  shared.serviceWorkers.on("running-status-changed", ({ versionId, runningStatus }) => {
    if (runningStatus !== "starting") return;
    const worker = shared.serviceWorkers.getWorkerFromVersionID(versionId);
    if (worker === undefined || workers.has(worker) || Option.isNone(extensionOf(worker.scope)))
      return;
    workers.add(worker);
    worker.ipc.handle(EXTENSION_CALL, (event, name: unknown, args: unknown, gesture: unknown) =>
      call(callerOfWorker(event), name, args, gesture),
    );
    worker.ipc.on(EXTENSION_LISTEN, (event, name: unknown, listening: unknown) =>
      listen(callerOfWorker(event), name, listening),
    );
    worker.ipc.on(NATIVE_POST, (event, port: unknown, message: unknown) =>
      post(callerOfWorker(event), port, message),
    );
  });

  const sendTo = (
    listener: Listener,
    extension: Loaded,
    channel: string,
    args: ReadonlyArray<unknown>,
  ) => {
    if (listener._tag === "frame") {
      if (listener.frame.isDestroyed() || listener.frame.detached) return false;
      listener.frame.send(channel, ...args);
      return true;
    }
    shared.serviceWorkers
      .startWorkerForScope(extension.url)
      .then((worker) => worker.send(channel, ...args))
      .catch((cause: unknown) =>
        options.logError(`The service worker of ${extension.id} could not be woken`, cause),
      );
    return true;
  };

  return {
    handle: (name, handler) => {
      const decode = Schema.decodeUnknownOption(handler.args);
      handlers.set(name, {
        permission: handler.permission,
        gesture: handler.gesture,
        run: async (caller, args) => {
          const decoded = decode(args);
          if (Option.isNone(decoded))
            return { ok: false, error: `Error in invocation of ${name}: invalid arguments.` };
          try {
            return { ok: true, value: await handler.run(caller, decoded.value) };
          } catch (cause) {
            return failed(name, cause);
          }
        },
      });
    },
    emit: (name, argsFor, only, gesture = false) => {
      const of = listeners.get(name);
      if (of === undefined) return;
      /** Each extension's arguments, worked out once however many of its contexts listen. */
      const made = new Map<BrowserExtensionId, ReadonlyArray<unknown> | null>();
      for (const [key, listener] of of) {
        if (only !== undefined && listener.extension !== only) continue;
        const extension = options.loaded(listener.extension);
        if (extension === undefined) {
          of.delete(key);
          continue;
        }
        if (!made.has(extension.id)) made.set(extension.id, argsFor(extension));
        const args = made.get(extension.id);
        if (args === null || args === undefined) continue;
        if (!sendTo(listener, extension, EXTENSION_EVENT, [name, args, gesture])) of.delete(key);
      }
    },
    listens: (extension, name) =>
      [...(listeners.get(name)?.values() ?? [])].some((each) => each.extension === extension),
    openPort: (caller, port, ends) => {
      const owner = ownerOf(caller);
      ports.set(port, { owner, ends });
      const listener: Listener =
        caller._tag === "frame"
          ? { _tag: "frame", extension: caller.extension.id, frame: caller.frame }
          : { _tag: "worker", extension: caller.extension.id };
      // A worker stays up while its port is open, as Chrome keeps one.
      const task = caller._tag === "worker" ? caller.worker.startTask() : null;
      let open = true;
      return {
        deliver: (message) => {
          if (open) sendTo(listener, caller.extension, NATIVE_EVENT, [port, message, null]);
        },
        closed: (error) => {
          if (!open) return;
          open = false;
          ports.delete(port);
          task?.end();
          sendTo(listener, caller.extension, NATIVE_EVENT, [port, null, error]);
        },
      };
    },
    forget: (extension) => {
      for (const of of listeners.values())
        for (const [key, listener] of of) if (listener.extension === extension) of.delete(key);
    },
  };
};
