// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type Bookmark,
  type BookmarkId,
  type BookmarkLibrary,
  BookmarkRpcs,
  CommandError,
  CommandId,
  HTTP_PATHS,
  type NewBookmark,
} from "@j3-bots/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as RpcClient from "effect/rpc/RpcClient";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Socket from "effect/socket/Socket";
import { linkToServer, type ServerLink } from "./link.ts";

// The person's bookmarks, as the desktop's main process reaches them
// (decision 0113): they are the server's, and the main process is one more
// client of them, as the windows' pages are. While the app is signed in, it
// holds the server's RPC socket with the device's token and speaks only
// `BookmarkRpcs` on it: the library comes on `bookmarks.subscribe`, whole
// again after each change, whoever made it, and each change is the
// person's, with a command id of its own. The browser's extensions read and
// change the bookmarks through it (`chrome.bookmarks`). A server that keeps
// no bookmarks answers the subscription with a failure: the socket then
// stays, idle, with no library, until it drops.

/** How long the socket may go without a word from the server before it counts as dropped. */
const PING_TIMEOUT = "30 seconds";

/** What a change answers: what the server saved, or why it refused it, or that no server took it. */
export type BookmarkAnswer<A> =
  | { readonly _tag: "done"; readonly value: A }
  | { readonly _tag: "refused"; readonly error: CommandError }
  | { readonly _tag: "unreachable" };

export interface ServerBookmarks {
  /** The library as the server last sent it; `null` while no server sends one. */
  readonly library: () => BookmarkLibrary | null;
  /** Tells `listener` each library the server sends, from now on, until the answer is called. */
  readonly watch: (listener: (library: BookmarkLibrary) => void) => () => void;
  readonly add: (
    parent: BookmarkId,
    bookmark: NewBookmark,
    index: number | undefined,
  ) => Promise<BookmarkAnswer<Bookmark>>;
  readonly edit: (
    id: BookmarkId,
    title: string,
    url: string | undefined,
  ) => Promise<BookmarkAnswer<Bookmark>>;
  readonly move: (
    id: BookmarkId,
    parent: BookmarkId,
    index: number,
  ) => Promise<BookmarkAnswer<void>>;
  readonly remove: (id: BookmarkId) => Promise<BookmarkAnswer<void>>;
}

type Client = RpcClient.FromGroup<typeof BookmarkRpcs, RpcClientError>;

const isCommandError = Schema.is(CommandError);
const commandId = Effect.sync(() =>
  CommandId.make(Base64Url.encode(SecureRandom.randomBytesUnsafe(16))),
);

/**
 * The bookmarks of the server the app is signed in to, as `links` says it is
 * from moment to moment, for as long as the scope lives. `refuses` says
 * whether that server no longer takes the link's token: the socket is then
 * not dialed again.
 */
export const makeServerBookmarks = (options: {
  readonly links: Stream.Stream<ServerLink | null>;
  readonly refuses: (link: ServerLink) => Effect.Effect<boolean>;
}): Effect.Effect<ServerBookmarks, never, Scope.Scope> =>
  Effect.gen(function* () {
    let library: BookmarkLibrary | null = null;
    let client: Client | null = null;
    const listeners = new Set<(library: BookmarkLibrary) => void>();
    const runPromise = Effect.runPromiseWith(yield* Effect.context<never>());

    /** Holds the socket `socket` until it drops: its library is the one kept. */
    const serve = (socket: Socket.Socket) =>
      Effect.scoped(
        Effect.gen(function* () {
          const closed = yield* Deferred.make<void>();
          const protocol = yield* RpcClient.makeProtocolSocket({
            // One socket per dial: `linkToServer` decides when to dial again.
            retryTransientErrors: false,
            retryPolicy: Schedule.recurs(0),
            pingTimeout: PING_TIMEOUT,
          }).pipe(
            Effect.provideService(Socket.Socket, socket),
            Effect.provideService(
              RpcClient.ConnectionHooks,
              RpcClient.ConnectionHooks.of({
                onConnect: Effect.void,
                onDisconnect: Deferred.succeed(closed, undefined).pipe(Effect.asVoid),
              }),
            ),
            Effect.provide(RpcSerialization.layerJson),
          );
          const opened: Client = yield* RpcClient.make(BookmarkRpcs).pipe(
            Effect.provideService(RpcClient.Protocol, protocol),
          );
          client = opened;
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              if (client === opened) client = null;
            }),
          );
          const subscribed = opened["bookmarks.subscribe"]().pipe(
            Stream.runForEach((next) =>
              Effect.sync(() => {
                library = next;
                for (const listener of listeners) listener(next);
              }),
            ),
            Effect.exit,
          );
          const ended = yield* Effect.raceFirst(
            Effect.asSome(subscribed),
            Effect.as(Deferred.await(closed), Option.none()),
          );
          // An older server keeps no bookmarks: it failed the subscription, and the socket stays.
          if (Option.isSome(ended) && Exit.isFailure(ended.value)) yield* Deferred.await(closed);
          return "closed" as const;
        }),
      ).pipe(Effect.ensuring(Effect.sync(() => (library = null))));

    yield* options.links.pipe(
      Stream.changes,
      Stream.switchMap((link) =>
        link === null
          ? Stream.empty
          : Stream.fromEffect(
              linkToServer({
                origin: link.server,
                path: HTTP_PATHS.rpc,
                token: link.token,
                serve,
                refused: options.refuses(link),
                onRefused: Effect.void,
              }),
            ),
      ),
      Stream.runDrain,
      Effect.forkScoped,
    );

    /** Runs a change on the socket open now, with a command id of its own. */
    const change = <A>(
      run: (client: Client, id: CommandId) => Effect.Effect<A, CommandError | RpcClientError>,
    ): Promise<BookmarkAnswer<A>> => {
      const open = client;
      if (open === null) return Promise.resolve({ _tag: "unreachable" });
      return runPromise(
        Effect.flatMap(commandId, (id) => run(open, id)).pipe(
          Effect.map((value): BookmarkAnswer<A> => ({ _tag: "done", value })),
          Effect.catch((error) =>
            Effect.succeed<BookmarkAnswer<A>>(
              isCommandError(error) ? { _tag: "refused", error } : { _tag: "unreachable" },
            ),
          ),
        ),
      );
    };

    return {
      library: () => library,
      watch: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      add: (parent, bookmark, index) =>
        change((open, id) =>
          open["bookmark.add"]({
            commandId: id,
            parent,
            bookmark,
            ...(index === undefined ? {} : { index }),
          }),
        ),
      edit: (bookmarkId, title, url) =>
        change((open, id) =>
          open["bookmark.edit"]({
            commandId: id,
            bookmarkId,
            title,
            ...(url === undefined ? {} : { url }),
          }),
        ),
      move: (bookmarkId, parent, index) =>
        change((open, id) => open["bookmark.move"]({ commandId: id, bookmarkId, parent, index })),
      remove: (bookmarkId) =>
        change((open, id) => open["bookmark.delete"]({ commandId: id, bookmarkId })),
    };
  });
