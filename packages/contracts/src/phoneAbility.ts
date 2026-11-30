// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { BotId } from "./base.ts";

/**
 * What a bot may use on a phone, each only once the person turns it on there
 * for the bots they choose (decision 0130): its calendar, its contacts, its
 * photos, where it is, and its clipboard, which a bot only writes to.
 */
export const PHONE_ABILITIES = ["calendar", "contacts", "photos", "location", "clipboard"] as const;
export const PhoneAbility = Schema.Literals(PHONE_ABILITIES);
export type PhoneAbility = typeof PhoneAbility.Type;

/**
 * Each thing a bot asks of a phone (`PhoneRequest`), named by the ability it
 * uses first. A work step that used the phone says which it was (`StepPhone`).
 */
export const PHONE_ACTIONS = [
  "calendar.events",
  "calendar.create",
  "calendar.update",
  "calendar.delete",
  "contacts.search",
  "contacts.create",
  "contacts.update",
  "photos.search",
  "photos.get",
  "photos.save",
  "location.current",
  "clipboard.set",
] as const;
export const PhoneAction = Schema.Literals(PHONE_ACTIONS);
export type PhoneAction = typeof PhoneAction.Type;

/** An ability turned on on a phone, and the bots that may use it there; none, as when the one it named was deleted. */
export const PhoneAbilityGrant = Schema.Struct({
  ability: PhoneAbility,
  botIds: Schema.Array(BotId).check(Schema.isMaxLength(1_000)),
});
export type PhoneAbilityGrant = typeof PhoneAbilityGrant.Type;
