// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  Conflict,
  type Device,
  type DeviceId,
  J3Rpcs,
  NotFound,
  ProviderId,
  SecretId,
  SecretName,
} from "@j3-bots/contracts";
import * as TestEngine from "@j3-bots/engine-t3/testing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type * as RpcClient from "effect/rpc/RpcClient";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcTest from "effect/rpc/RpcTest";
import * as TestClock from "effect/testing/TestClock";
import { CurrentDevice } from "../auth/DeviceAuth.ts";
import { Devices } from "../devices/Devices.ts";
import { Entries } from "../entries/Entries.ts";
import { Secrets } from "../secrets/Secrets.ts";
import * as TestDomain from "../testing/domain.ts";
import { linkPhone } from "../testing/phone.ts";
import { createBot } from "../testing/turns.ts";
import { handlers } from "./handlers.ts";

type Client = RpcClient.RpcClient<RpcGroup.Rpcs<typeof J3Rpcs>>;

/** Runs `use` with a client of a socket that `deviceId` opened. */
const asDevice = <A, E, R>(deviceId: DeviceId, use: (client: Client) => Effect.Effect<A, E, R>) =>
  RpcTest.makeClient(J3Rpcs).pipe(
    Effect.flatMap(use),
    Effect.scoped,
    Effect.provide(handlers),
    Effect.provideService(CurrentDevice, { id: deviceId }),
  );

const pairDevice = (name: string) =>
  Effect.gen(function* () {
    const devices = yield* Devices;
    const { code } = yield* devices.startPairing;
    return (yield* devices.pair({ code, name })).deviceId;
  });

it.effect(
  "lists which device is this one, and whether a phone's link is open or since when not",
  () =>
    Effect.gen(function* () {
      const laptop = yield* pairDevice("Laptop");
      const phone = yield* pairDevice("Phone");
      const link = yield* linkPhone(phone);
      const list = (deviceId: DeviceId) => asDevice(deviceId, (client) => client["devices.list"]());
      const byName = (devices: ReadonlyArray<Device>) =>
        Object.fromEntries(
          devices.map((device) => [
            device.name,
            [
              device.current,
              device.phone?.connected ?? null,
              device.phone === undefined ? null : DateTime.toEpochMillis(device.phone.since),
            ],
          ]),
        );

      // A phone's state, and nothing else of its link.
      const listed = yield* list(laptop);
      const KEYS = ["current", "id", "lastSeenAt", "name", "pairedAt", "pushRegistered"];
      for (const device of listed) {
        assert.deepStrictEqual(
          Object.keys(device).sort(),
          device.name === "Phone" ? [...KEYS, "phone"].sort() : KEYS,
        );
      }
      assert.deepStrictEqual(byName(listed), {
        Laptop: [true, null, null],
        Phone: [false, true, 0],
      });

      // Heard from ten minutes in, then gone: out of reach since it was last heard from.
      yield* TestClock.adjust("10 minutes");
      yield* link.settled;
      yield* TestClock.adjust("5 minutes");
      yield* link.hangUp;
      yield* link.ended;
      assert.deepStrictEqual(byName(yield* list(phone)), {
        Laptop: [false, null, null],
        Phone: [true, false, 10 * 60_000],
      });
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect("checks a provider again when asked, and refuses one the server does not have", () =>
  Effect.gen(function* () {
    const device = yield* pairDevice("Laptop");
    yield* asDevice(device, (client) =>
      client["engine.recheckProvider"]({ providerId: ProviderId.make("codex") }),
    );
    const missing = yield* asDevice(device, (client) =>
      client["engine.recheckProvider"]({ providerId: ProviderId.make("gemini") }).pipe(Effect.flip),
    );
    assert.deepStrictEqual(missing, new NotFound({ resource: "provider" }));
    assert.deepStrictEqual(yield* (yield* TestEngine.TestEngineControl).recheckedProviders, [
      ProviderId.make("codex"),
    ]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("updates a provider only when the engine can update its harness", () =>
  Effect.gen(function* () {
    const device = yield* pairDevice("Laptop");
    const codex = ProviderId.make("codex");
    const update = asDevice(device, (client) =>
      client["engine.updateProvider"]({ providerId: codex }).pipe(Effect.flip),
    );
    const providers = yield* TestDomain.TestProviders;
    const behind = { installed: "0.170.0", latest: "0.171.0" };

    // No version reported (the harness was not found), then one it cannot update.
    assert.deepStrictEqual(yield* update, new Conflict({ reason: "provider-not-updatable" }));
    yield* providers.setVersion(codex, { ...behind, canUpdate: false });
    assert.deepStrictEqual(yield* update, new Conflict({ reason: "provider-not-updatable" }));

    yield* providers.setVersion(codex, { ...behind, canUpdate: true });
    yield* asDevice(device, (client) => client["engine.updateProvider"]({ providerId: codex }));
    const missing = yield* asDevice(device, (client) =>
      client["engine.updateProvider"]({ providerId: ProviderId.make("gemini") }).pipe(Effect.flip),
    );
    assert.deepStrictEqual(missing, new NotFound({ resource: "provider" }));
    assert.deepStrictEqual(yield* (yield* TestEngine.TestEngineControl).updatedProviders, [codex]);
  }).pipe(Effect.provide(TestDomain.layer)),
);

it.effect("lists a saved address or card only to a client that asks for its kind", () =>
  Effect.gen(function* () {
    const laptop = yield* pairDevice("Laptop");
    const secrets = yield* Secrets;
    yield* secrets.add({
      id: SecretId.make("sec_0000000000000001"),
      name: SecretName.make("home"),
      draft: {
        _tag: "address",
        address: Redacted.make({
          name: "Ana Souza",
          organization: "",
          streetAddress: "12 Example Street",
          neighborhood: "",
          city: "Springfield",
          region: "",
          postalCode: "",
          country: "",
          phone: "",
          email: "",
        }),
      },
      access: { _tag: "every-bot" },
    });
    yield* secrets.add({
      id: SecretId.make("sec_0000000000000002"),
      name: SecretName.make("token"),
      draft: { _tag: "value", value: Redacted.make("made-up-token") },
      access: { _tag: "every-bot" },
    });
    yield* secrets.add({
      id: SecretId.make("sec_0000000000000003"),
      name: SecretName.make("visa"),
      draft: {
        _tag: "card",
        card: Redacted.make({
          number: "4111111111111111",
          holder: "",
          expiryMonth: "",
          expiryYear: "",
        }),
      },
      access: { _tag: "every-bot" },
    });
    const names = (asked?: { withAddresses?: boolean; withCards?: boolean }) =>
      asDevice(laptop, (client) => client["secrets.list"](asked)).pipe(
        Effect.map((listed) => listed.map((secret) => secret.name)),
      );
    // An older client cannot read an address's or a card's kind: neither is listed there.
    assert.deepStrictEqual(yield* names(), ["token"]);
    assert.deepStrictEqual(yield* names({ withAddresses: false }), ["token"]);
    assert.deepStrictEqual(yield* names({ withAddresses: true }), ["home", "token"]);
    assert.deepStrictEqual(yield* names({ withAddresses: true, withCards: true }), [
      "home",
      "token",
      "visa",
    ]);
  }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);

it.effect(
  "keeps the device each message came from as its socket's, beside the place the client named",
  () =>
    Effect.gen(function* () {
      const entries = yield* Entries;
      const bot = yield* createBot("Ana");
      const laptop = yield* pairDevice("Laptop");
      const phone = yield* pairDevice("Phone");
      const send = (deviceId: DeviceId, id: string, via?: "web") =>
        asDevice(deviceId, (client) =>
          client["message.send"]({
            commandId: CommandId.make(id),
            target: { _tag: "conversation", botId: bot.id },
            text: "Open this one here",
            attachments: [],
            ...(via === undefined ? {} : { via }),
          }),
        );

      const fromLaptop = yield* send(laptop, "from-laptop", "web");
      // An app that predates the place names none: the device is still the socket's.
      const fromPhone = yield* send(phone, "from-phone");

      assert.deepStrictEqual(yield* entries.sentFrom(fromLaptop), { via: "web", device: laptop });
      assert.deepStrictEqual(yield* entries.sentFrom(fromPhone), { via: null, device: phone });
    }).pipe(Effect.scoped, Effect.provide(TestDomain.layer)),
);
