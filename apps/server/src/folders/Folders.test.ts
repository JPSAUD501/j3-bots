// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import { CommandId, type DeviceId, type NewFolder } from "@j3-bots/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { DeviceAuth } from "../auth/DeviceAuth.ts";
import { ServerConfig } from "../config.ts";
import { Devices } from "../devices/Devices.ts";
import * as TestDomain from "../testing/domain.ts";
import { Folders } from "./Folders.ts";

const pairDevice = (name: string) =>
  Effect.gen(function* () {
    const devices = yield* Devices;
    const { code } = yield* devices.startPairing;
    return (yield* devices.pair({ code, name })).deviceId;
  });

let commands = 0;

/** Adds `folder` from `device`: the refusal's reason, or none once it is added. */
const added = (device: DeviceId, folder: NewFolder) =>
  Effect.gen(function* () {
    const exit = yield* (yield* Folders)
      .add({ commandId: CommandId.make(`add-${++commands}`), device, folder })
      .pipe(Effect.exit);
    return Exit.isSuccess(exit)
      ? Option.none<string>()
      : Option.map(Exit.findErrorOption(exit), (error) => error.reason);
  });

it.effect("gives a folder on the server only where it can read it, outside its own data", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { home } = yield* ServerConfig;
    const laptop = yield* pairDevice("Laptop");
    const scans = yield* fs.makeTempDirectoryScoped();
    const onServer = (location: string) => added(laptop, { where: "server", path: location });

    assert.deepStrictEqual(yield* onServer("scans"), Option.some("folder-path"));
    assert.deepStrictEqual(
      yield* onServer(path.join(scans, "missing")),
      Option.some("folder-path"),
    );
    assert.deepStrictEqual(yield* onServer(home), Option.some("folder-path"));
    const inside = path.join(home, "inside");
    yield* fs.makeDirectory(inside);
    assert.deepStrictEqual(yield* onServer(inside), Option.some("folder-path"));
    assert.deepStrictEqual(yield* onServer(path.dirname(home)), Option.some("folder-path"));

    assert.deepStrictEqual(yield* onServer(scans), Option.none());
    assert.deepStrictEqual(yield* onServer(scans), Option.some("folder-exists"));
    const [folder] = yield* (yield* Folders).list;
    assert.strictEqual(folder?.name, path.basename(scans));
    assert.deepStrictEqual(folder?.computer, { _tag: "server" });
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("takes a device's folders away when the device is revoked", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const folders = yield* Folders;
    const laptop = yield* pairDevice("Laptop");
    const phone = yield* pairDevice("Phone");
    // As the laptop's app gave it: what the revocation must take away.
    yield* sql`
      INSERT INTO folders (id, name, device_id, path, added_at)
      VALUES ('downloads', 'Downloads', ${laptop}, '/home/person/Downloads', '2026-11-20T17:40:00.000Z')
    `;
    assert.deepStrictEqual(
      (yield* folders.list).map((folder) => folder.computerName),
      ["Laptop"],
    );

    yield* (yield* DeviceAuth).revoke(phone);
    assert.strictEqual((yield* folders.list).length, 1);
    yield* (yield* DeviceAuth).revoke(laptop);
    assert.deepStrictEqual(yield* folders.list, []);
    // Every client watching the folders is told.
    const told = yield* folders.changes.pipe(
      Stream.filter((list) => list.length === 0),
      Stream.runHead,
    );
    assert.isTrue(Option.isSome(told));
  }).pipe(Effect.provide(TestDomain.layer)),
);
