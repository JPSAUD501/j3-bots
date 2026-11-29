// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type CommandId,
  Conflict,
  DeviceId,
  Folder,
  FolderId,
  Invalid,
  MAX_FOLDERS,
  type NewFolder,
  NotFound,
} from "@j3-bots/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { CommandReceipts } from "../commands/CommandReceipts.ts";
import { ServerConfig } from "../config.ts";
import { Ids } from "../Ids.ts";
import { Time, timeText } from "../persistence/columns.ts";
import { isWithin, realLocation } from "../paths.ts";
import { FolderHosts } from "./FolderHosts.ts";

const Row = Schema.Struct({
  id: FolderId,
  name: Schema.String,
  device_id: Schema.NullOr(DeviceId),
  device_name: Schema.NullOr(Schema.String),
  path: Schema.String,
  added_at: Time,
});
type Row = typeof Row.Type;

const decodeFolder = Schema.decodeUnknownOption(Folder);

/** A folder as clients read it; none for a row this server cannot show, as a name too long. */
const toFolder = (row: Row): Option.Option<Folder> =>
  decodeFolder({
    id: row.id,
    name: row.name,
    computer:
      row.device_id === null ? { _tag: "server" } : { _tag: "device", deviceId: row.device_id },
    computerName: row.device_name,
    path: row.path,
    addedAt: row.added_at,
  });

/**
 * The folders the person gives bots (decision 0130). Every bot may watch
 * any of them, by its name; only the person adds or removes one. A folder
 * is on the server's own computer, or on a device's whose desktop app lists
 * it for the server.
 */
export class Folders extends Context.Service<
  Folders,
  {
    readonly list: Effect.Effect<ReadonlyArray<Folder>>;
    /** Every folder now, then again after each change has committed. */
    readonly changes: Stream.Stream<ReadonlyArray<Folder>>;
    /** The folder a bot names, as the person named it, whatever its case. */
    readonly named: (name: string) => Effect.Effect<Option.Option<Folder>>;
    readonly find: (id: FolderId) => Effect.Effect<Option.Option<Folder>>;
    /** Gives bots a folder, from `device`'s request: `this-computer` is that device's own. */
    readonly add: (input: {
      readonly commandId: CommandId;
      readonly device: DeviceId;
      readonly folder: NewFolder;
    }) => Effect.Effect<Folder, Invalid | Conflict>;
    readonly remove: (input: {
      readonly commandId: CommandId;
      readonly folderId: FolderId;
    }) => Effect.Effect<void, NotFound | Conflict>;
  }
>()("@j3-bots/server/folders/Folders") {}

export const layer = Layer.effect(
  Folders,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const receipts = yield* CommandReceipts;
    const ids = yield* Ids;
    const hosts = yield* FolderHosts;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { home } = yield* ServerConfig;

    const SELECT = sql.literal(`
      SELECT f.id, f.name, f.device_id, d.name AS device_name, f.path, f.added_at
      FROM folders f LEFT JOIN devices d ON d.id = f.device_id
    `);
    const rows = SqlSchema.findAll({
      Request: Schema.Void,
      Result: Row,
      execute: () => sql`${SELECT} ORDER BY f.name`,
    });
    const listNow = Effect.map(rows(undefined), (found) =>
      found.flatMap((row) => Option.toArray(toFolder(row))),
    ).pipe(Effect.orDie);
    const current = yield* SubscriptionRef.make<ReadonlyArray<Folder>>(yield* listNow);
    const publish = SubscriptionRef.updateEffect(current, () => listNow);
    // A revoked device's folders went with it (`DeviceAuth.revoke`).
    yield* (yield* DeviceAuth).revokedDevices.pipe(
      Stream.runForEach(() => publish),
      Effect.forkScoped,
    );

    /** Whether `location` is a folder the server can read that is not J3 Bots' own data, nor holds it. */
    const serverFolder = Effect.fn("Folders.serverFolder")(function* (location: string) {
      if (!path.isAbsolute(location)) return Option.none<string>();
      const real = yield* realLocation(location).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      );
      if (Option.isNone(real)) return Option.none<string>();
      const realHome = Option.getOrElse(
        yield* realLocation(home).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        ),
        () => path.resolve(home),
      );
      if (isWithin(realHome, real.value) || isWithin(real.value, realHome)) {
        return Option.none<string>();
      }
      const readable = yield* fs.readDirectory(real.value).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      return readable ? Option.some(path.resolve(location)) : Option.none<string>();
    });

    /** Where a new folder is: on the server, or on the requesting device's computer. */
    const placeOf = Effect.fn("Folders.placeOf")(function* (device: DeviceId, folder: NewFolder) {
      const [local] = yield* sql<{ readonly local: number }>`
        SELECT signed_in_locally AS local FROM devices WHERE id = ${device}
      `.pipe(Effect.orDie);
      if (folder.where === "server" || local?.local === 1) {
        const checked = yield* serverFolder(folder.path);
        if (Option.isNone(checked)) return yield* new Invalid({ reason: "folder-path" });
        return { device: null, path: checked.value };
      }
      // The device's app must list it now: one it does not give, or cannot read, is refused.
      const host = yield* hosts.of(device);
      if (Option.isNone(host)) return yield* new Invalid({ reason: "folder-path" });
      yield* host.value
        .list(folder.path, null)
        .pipe(Effect.mapError(() => new Invalid({ reason: "folder-path" })));
      return { device, path: folder.path };
    });

    /** The folder's name: its last segment, with its computer's name when another has that name. */
    const nameOf = (
      place: { readonly device: DeviceId | null; readonly path: string },
      taken: ReadonlySet<string>,
      computerName: string | null,
    ): string => {
      const segment =
        place.path
          .split(/[\\/]/)
          .filter((part) => part !== "")
          .at(-1) ?? place.path;
      const base = segment.slice(0, 60);
      const candidates = [base, `${base} (${(computerName ?? "server").slice(0, 16)})`];
      for (const candidate of candidates) if (!taken.has(candidate.toLowerCase())) return candidate;
      for (let count = 2; ; count++) {
        const numbered = `${candidates[1]} ${count}`;
        if (!taken.has(numbered.toLowerCase())) return numbered;
      }
    };

    const add = Effect.fn("Folders.add")(function* (input: {
      readonly commandId: CommandId;
      readonly device: DeviceId;
      readonly folder: NewFolder;
    }) {
      // Checked outside the command's transaction, which a slow disk or app would hold.
      const place = yield* placeOf(input.device, input.folder);
      const folderId = yield* receipts.once({
        commandId: input.commandId,
        method: "folder.add",
        payload: input.folder,
        result: FolderId,
        apply: Effect.gen(function* () {
          const existing = yield* rows(undefined).pipe(Effect.orDie);
          if (existing.some((row) => row.device_id === place.device && row.path === place.path)) {
            return yield* new Conflict({ reason: "folder-exists" });
          }
          if (existing.length >= MAX_FOLDERS)
            return yield* new Conflict({ reason: "folders-full" });
          const [device] =
            place.device === null
              ? []
              : yield* sql<{ readonly name: string }>`
                  SELECT name FROM devices WHERE id = ${place.device}
                `.pipe(Effect.orDie);
          const name = nameOf(
            place,
            new Set(existing.map((row) => row.name.toLowerCase())),
            device?.name ?? null,
          );
          const id = FolderId.make(yield* ids.make("folder"));
          yield* sql`
            INSERT INTO folders (id, name, device_id, path, added_at)
            VALUES (${id}, ${name}, ${place.device}, ${place.path}, ${timeText(yield* DateTime.now)})
          `.pipe(Effect.orDie);
          return id;
        }),
      });
      yield* publish;
      const added = yield* find(folderId);
      return yield* Option.match(added, {
        onNone: () => Effect.die("A folder just added is gone"),
        onSome: Effect.succeed,
      });
    });

    const remove = Effect.fn("Folders.remove")(function* (input: {
      readonly commandId: CommandId;
      readonly folderId: FolderId;
    }) {
      yield* receipts.once({
        commandId: input.commandId,
        method: "folder.remove",
        payload: { folderId: input.folderId },
        result: Schema.Void,
        apply: Effect.gen(function* () {
          const removed = yield* sql`
            DELETE FROM folders WHERE id = ${input.folderId} RETURNING id
          `.pipe(Effect.orDie);
          if (removed.length === 0) return yield* new NotFound({ resource: "folder" });
        }),
      });
      yield* publish;
    });

    const findRow = SqlSchema.findOneOption({
      Request: FolderId,
      Result: Row,
      execute: (id) => sql`${SELECT} WHERE f.id = ${id}`,
    });
    const find = (id: FolderId) =>
      Effect.map(findRow(id), Option.flatMap(toFolder)).pipe(Effect.orDie);

    const namedRow = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Row,
      execute: (name) => sql`${SELECT} WHERE f.name = ${name} COLLATE NOCASE`,
    });

    const named = Effect.fn("Folders.named")(function* (name: string) {
      return Option.flatMap(yield* namedRow(name.trim()).pipe(Effect.orDie), toFolder);
    });

    return Folders.of({
      list: listNow,
      changes: SubscriptionRef.changes(current),
      named,
      find,
      add,
      remove,
    });
  }),
);
