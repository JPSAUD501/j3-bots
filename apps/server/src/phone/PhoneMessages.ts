// SPDX-License-Identifier: AGPL-3.0-or-later
import { DeviceId, type PhoneUnsentReason } from "@j3-bots/contracts";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";
import { Entries } from "../entries/Entries.ts";
import { failureTag } from "../logs/failureTag.ts";
import { Durability } from "../persistence/Durability.ts";
import * as CaughtErrors from "../telemetry/CaughtErrors.ts";
import { Pipeline } from "../turns/Pipeline.ts";
import { type PhoneInbound, PhoneLinks } from "./PhoneLinks.ts";

/**
 * What a phone says from its notifications (decision 0147), handled one at
 * a time as its link brings it. A reply is sent as a message the person
 * wrote in the app, under the command id the phone gave it, so one the phone
 * says again, as it does on its next link until it hears an answer, is sent
 * once; it marks the conversation read up to the last message the
 * notification showed (`readThrough`), never past it, and the phone hears
 * `replied` once that is on the disk, or `unsent` with why. Mark as read moves the read mark, which
 * takes what every phone shows of it back. A phone revoked since it said
 * either has nothing of it done.
 */
export class PhoneMessages extends Context.Service<
  PhoneMessages,
  {
    /** Handles one reply or read, as the worker does with each the links bring. */
    readonly handle: (inbound: PhoneInbound) => Effect.Effect<void>;
  }
>()("@j3-bots/server/phone/PhoneMessages") {}

export const layer = Layer.effect(
  PhoneMessages,
  Effect.gen(function* () {
    const links = yield* PhoneLinks;
    const pipeline = yield* Pipeline;
    const entries = yield* Entries;
    const sql = yield* SqlClient.SqlClient;
    const durability = yield* Durability;

    const paired = SqlSchema.findOneOption({
      Request: DeviceId,
      Result: Schema.Struct({ id: DeviceId }),
      execute: (id) => sql`SELECT id FROM devices WHERE id = ${id} AND revoked_at IS NULL`,
    });

    const handle = Effect.fn("PhoneMessages.handle")(function* ({ deviceId, frame }: PhoneInbound) {
      // What a link heard before its device was revoked waits no longer.
      if (Option.isNone(yield* paired(deviceId).pipe(Effect.orDie))) return;
      if (frame.type === "read") {
        return yield* entries
          .markRead(frame.target, frame.through)
          .pipe(Effect.catchTag("NotFound", () => Effect.void));
      }
      const unsent = (reason: PhoneUnsentReason) =>
        links.tell(deviceId, { type: "unsent", id: frame.id, reason });
      // Sent from this phone, from its notification: its link says which phone.
      const sent = yield* pipeline
        .sendMessage(
          { commandId: frame.id, target: frame.target, text: frame.text, attachments: [] },
          { device: deviceId, via: "notification" },
        )
        .pipe(
          Effect.asSome,
          Effect.catchTags({
            NotFound: () => unsent("gone").pipe(Effect.as(Option.none())),
            Conflict: () => unsent("refused").pipe(Effect.as(Option.none())),
            Invalid: () => unsent("refused").pipe(Effect.as(Option.none())),
          }),
        );
      if (Option.isNone(sent)) return;
      // The person read what the notification showed, and no more: a
      // message it had not shown yet stays unread.
      if (frame.readThrough !== undefined) {
        yield* entries
          .markRead(frame.target, frame.readThrough)
          .pipe(Effect.catchTag("NotFound", () => Effect.void));
      }
      // The phone forgets its own copy as it hears this. While the disk
      // refuses it hears nothing, and says the reply again on its next link.
      yield* durability.patiently.pipe(
        Effect.andThen(links.tell(deviceId, { type: "replied", id: frame.id })),
        Effect.catchTag("NotOnDisk", () => Effect.void),
      );
    });

    // One at a time, in the order they came. One that fails is logged and
    // the next is handled: a reply the phone hears nothing of, it says again.
    yield* Effect.forkScoped(
      Effect.forever(
        links.inbound.pipe(
          Effect.flatMap((inbound) =>
            handle(inbound).pipe(
              Effect.catchCauseIf(
                (cause) => !Cause.hasInterruptsOnly(cause),
                (cause) =>
                  Effect.logError("A phone's reply or read could not be handled").pipe(
                    Effect.annotateLogs({ deviceId: inbound.deviceId, failure: failureTag(cause) }),
                    Effect.andThen(CaughtErrors.report(cause)),
                  ),
              ),
            ),
          ),
        ),
      ),
    );

    return PhoneMessages.of({ handle });
  }),
);
