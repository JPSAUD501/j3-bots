// SPDX-License-Identifier: AGPL-3.0-or-later
import * as Schema from "effect/Schema";
import { BotId } from "./base.ts";

/**
 * What a bot may use on a phone, each only once the person turns it on there
 * for the bots they choose (decision 0129): its calendar, its contacts, its
 * photos, where it is, and its clipboard, which a bot only writes to.
 */
export const PHONE_ABILITIES = ["calendar", "contacts", "photos", "location", "clipboard"] as const;
export const PhoneAbility = Schema.Literals(PHONE_ABILITIES);
export type PhoneAbility = typeof PhoneAbility.Type;

/** An ability turned on on a phone, and the bots that may use it there; none, as when the one it named was deleted. */
export const PhoneAbilityGrant = Schema.Struct({
  ability: PhoneAbility,
  botIds: Schema.Array(BotId).check(Schema.isMaxLength(1_000)),
});
export type PhoneAbilityGrant = typeof PhoneAbilityGrant.Type;
