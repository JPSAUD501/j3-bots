// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Saved tab groups (decision 0174). A group of tabs the person saves is the
 * server's, as their bookmarks are: its name, its color and its tabs' pages,
 * listed to every paired client. The desktop's browser shows them at the
 * start of its bookmarks bar, opens one again after it was closed, and keeps
 * the saved copy in step with the group while it is open. The bots neither
 * read nor change them.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import { CommandId, MAX_ID_LENGTH } from "./base.ts";
import { BookmarkTitle, BookmarkUrl } from "./bookmark.ts";
import { AvatarChoice } from "./bot.ts";
import { CommandError } from "./errors.ts";

export const SavedTabGroupId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ID_LENGTH),
).pipe(Schema.brand("SavedTabGroupId"));
export type SavedTabGroupId = typeof SavedTabGroupId.Type;

/** The most groups the server keeps. */
export const MAX_SAVED_TAB_GROUPS = 200;
/** The most tabs a saved group keeps. */
export const MAX_SAVED_GROUP_TABS = 100;
/** The longest name a group takes, as the browser's strip names one. */
export const MAX_SAVED_GROUP_TITLE = 64;

/** A tab of a saved group: its page, as a bookmark keeps one. */
export const SavedTab = Schema.Struct({ title: BookmarkTitle, url: BookmarkUrl });
export type SavedTab = typeof SavedTab.Type;

/** What a group is as it is saved: a name, which may be empty, a color, and its tabs in order. */
export const NewSavedTabGroup = Schema.Struct({
  title: Schema.Trim.check(Schema.isMaxLength(MAX_SAVED_GROUP_TITLE)),
  /** One of the bots' colors, as a group in the strip has. */
  color: AvatarChoice.fields.color,
  tabs: Schema.Array(SavedTab).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_SAVED_GROUP_TABS),
  ),
});
export type NewSavedTabGroup = typeof NewSavedTabGroup.Type;

/** A saved group, as the server keeps it. */
export const SavedTabGroup = Schema.Struct({
  ...NewSavedTabGroup.fields,
  id: SavedTabGroupId,
  savedAt: Schema.DateTimeUtc,
});
export type SavedTabGroup = typeof SavedTabGroup.Type;

/** What `tabGroups.subscribe` sends: every saved group, the first saved first. */
export const SavedTabGroups = Schema.Struct({ groups: Schema.Array(SavedTabGroup) });
export type SavedTabGroups = typeof SavedTabGroups.Type;

const command = { commandId: CommandId };

/**
 * The person's saved tab groups. A client calls these only on a server whose
 * roster snapshot carries `tabGroups`. `NotFound("tab-group")` names a group
 * that is not saved; `Conflict("tab-groups-full")` answers a save once the
 * server keeps `MAX_SAVED_TAB_GROUPS`.
 */
export const TabGroupRpcs = RpcGroup.make(
  /** Every saved group now, then all of them again after each change, whoever made it. */
  Rpc.make("tabGroups.subscribe", { success: SavedTabGroups, stream: true }),
  /** Saves a group, last of them. Answers it as saved. */
  Rpc.make("tabGroup.save", {
    payload: { ...command, group: NewSavedTabGroup },
    success: SavedTabGroup,
    error: CommandError,
  }),
  /** Keeps `group` as what the saved group `savedGroupId` now is. Answers it as saved. */
  Rpc.make("tabGroup.update", {
    payload: { ...command, savedGroupId: SavedTabGroupId, group: NewSavedTabGroup },
    success: SavedTabGroup,
    error: CommandError,
  }),
  /** Forgets a saved group. A group open from it stays open, no longer saved. */
  Rpc.make("tabGroup.delete", {
    payload: { ...command, savedGroupId: SavedTabGroupId },
    error: CommandError,
  }),
);
