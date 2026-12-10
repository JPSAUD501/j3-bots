# 0183: A group's chip shows the bots on its tabs, not an owner

**Status:** Accepted for 0.27.

## Context

A bot puts the tabs it opens for a task in a group named for the task, in its color (0.22, [experience](../product/experience.md#watching-the-bots-browser-and-using-it)). Bots now group their tabs often, and the groups looked wrong on the desktop browser's strip. A chip was the chat bubble's tint of the group's color inside a 1 px ring of the color, with a line under its tabs from under the chip's middle. Rendered with the real strip in both themes, beside Chrome's groups:

- The ring around a tint read as an outlined button or a tag field. Chrome's chip has no outline.
- The bubble tint, made for messages, went muddy in the dark theme and nearly vanished in the light one.
- The line came out from under the chip instead of starting with it, and a collapsed group lost it, leaving two collapsed chips almost touching.
- Nothing on the chip said a bot was there. Only the 14 px badge on each tab's icon did.
- A phone listed every tab alone: the server did not know the groups.

The twelve bot colors are tuned for a bot's body, which keeps each silhouette at 3:1 on every canvas. In the dark theme that makes them light and very saturated: right for a face of 15 px or a 2 px line, and loud as a filled block.

Tabs have no owner: the person and the bots use any tab that is not private, and the badge on a tab's icon says who is on it now, as a notice. A bot's group is only a way to keep a task's tabs together. Anyone may move a tab out of it or use it.

## Decision

**A group's chip on the strip has no fill. It is a mark and the group's name, over a line of the group's color that starts under the chip. The mark is the faces of the bots on the group's tabs now, or else a dot of the group's color.**

- **The mark.** With no bot on any of its tabs, the mark is a 10 px dot of the group's color (12 px alone, for a group with no name). While bots are on its tabs, their faces take the dot's place: 15 px, still, at most two, overlapping. The one waiting for the person comes first, lit amber, then one acting, then one that is only on a tab. A bot shows once, lit as on the tab where it needs the most of the person (`groupFaces`).
- **The name** follows in the strip's text color, cut at 160 px.
- **The line** in the group's color starts 4 px into the chip and runs under the group's tabs. Collapsed, it draws in to the chip's width, so a collapsed group still reads as a group. It moves with the tabs, on Chrome's times and curves ([decision 0172](0172-the-browsers-chrome-moves-as-chromes.md)).
- **No owner.** The chip says who is on the group's tabs, as the badge does for one tab. Nothing records which bot made a group. A bot on a tab of the person's own group shows on its chip. A bot's group whose bot has left shows its dot, as any group does.
- **A saved group on the bookmarks bar** is the same dot and name.
- **On a phone**, the list of tabs shows a group of a computer's strip as one card, as Chrome on Android does: its first tabs' icons, each with the badge of the bot on it, over the same mark and name and the number of its tabs. A press opens the group's tabs. The desktop tells the server each shared tab's group for it: its id, name and color, never whether it is collapsed or saved.

## Consequences

- The person sees which group needs them from the chip, without reading the badges.
- A strip of many groups stays calm: color is a dot, a face and a 2 px line per group.
- A group a bot made looks like the person's once the bot leaves it. Its name and color are all that is left of the task.
- Chrome's filled chip is not reproduced. The grouping rests on the line, which Chrome draws the same way.
- A phone lists the same groups as the computer. A group of the server's own browser cannot exist, since it has no strip.

## Rejected

- **Chrome's filled chip, with the bot's face in a well of the ink color** (the v2 prototype of issue #536). It is closest to Chrome, but a face in its own color vanishes on a fill of that color, so it needs a well: three layers in 24 px. The bot colors fill as neon blocks in the dark theme, and doing it well needs a second, chip-only palette.
- **A soft wash of the color, as a pill.** It is the old chip without its ring, and the dark tints stay muddy.
- **The face of the bot that made the group, kept while the group lasts** (`by: BotId` on the group). It turns a group into the bot's, which is the ownership the browser does not have, and it needs a field the desktop and the server would carry for nothing else.
