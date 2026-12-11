# 0188: Bots put together by hand build their team themselves

**Status:** Accepted for 0.28.

## Context

A team of bots came about in two ways: the operator asked a bot for one, which made the teammates it lacked and started a room with a kickoff, or the operator opened the room form, picked a name and two to six bots, and wrote. Both are fine for a team with a goal. Neither is quick when the operator only wants two bots they already have to work together, or one more bot in a room: the form asks for a name before anything exists, and asking a bot spends a turn to do what a hand could.

The roster already shows every bot as a face. Putting two of them together by picking one up and dropping it on the other is the gesture people expect from a list of faces, as from icons on a phone's home screen.

## Decision

**In the roster, a bot dropped on another bot forms a room of the two, and a bot dropped on a room joins it. Once the operator can no longer take it back, the bots build the team themselves: they name the room and each says what it brings.**

- **The gesture.** With the mouse, a bot's row, Pinned tile or folded-rail face lifts once pressed and moved; on a phone, a long press opens the bot's menu as ever, and moving the finger then lifts the bot, the menu giving way. Only bots are picked up. Over another bot, letting go forms a room; over a room the bot is not in, it joins it, a room of bots only too; a room of six turns it down. Itself, or a room it is in, takes nothing. A row's middle takes the drop, and the list scrolls at its very edges, faster past them, so the row at an edge still takes one. The bot's menu offers the same as "Form a room with…", for those who do not drag. Escape, or letting go elsewhere, puts it back.
- **The bot shows how it feels.** Held, its row lifts off the list as a card, a little larger over a wide soft shadow, its place left faint behind it, and its eye goes wide and it trembles, a pose the avatar model holds it in (`poseAvatar`, with the drag's poses and moves in `teamMotion`) that every client draws alike. The place under it takes a dashed outline and a light fill; the rows around it stay where they are. Over another bot the two look at each other, and the other's face shows behind the held one's, as their room's will. Let go on a place, it is relieved, its place in the list comes back, and its face is thrown on a spring, along a curve that overshoots a little, into its place in the room's picture as the card fades. The place is followed as it moves: a room it forms comes into the list while the faces fly, and they go to it, or, where the list is scrolled away from it, as far as the list's edge nearest it, where they fade. That room has arrived through the flight, so it has no entrance of its own: the faces land in its picture and stay, its name and line there with it. Under reduced motion it neither lifts nor flies: it fades, and the room shows as it comes.
- **A room's picture shows its size.** Two members overlap, three stand in a triangle, four in a grid, and past four the fourth place says how many more ("+3"). The layout is shared code (`roomPicture`), which the web, the phone app and the server's notification faces ([0147](0147-a-phones-notifications-read-like-a-messaging-apps.md)) all draw from, so a third bot dropped on a room visibly changes it: the faces there move to their new places and the newcomer grows into its own.
- **Undo before anything is spent.** The room or the join exists at once, so the list shows it, but no bot is woken for `ROOM_UNDO_SECONDS` (6). A bar offers Undo for a second less, which deletes the formed room, or takes the join back as if it never happened. After that the server refuses it.
- **The bots name the room.** A formed room is called by its members' names in the operator's language ("Vinícius and Robercleydson") until they agree on one. Each member is woken in the room, in a short `system` turn, to call `name_room` with a few words for what they can do together, if no member did yet, and to say in one sentence what it brings. The first name given stands, with a quiet line saying who gave it. What they say wakes nobody, so the introductions do not turn into a conversation.
- **The row says how far they are.** A formed room comes in at the top of the list, under what needs the operator, reading "Building the team…" while a member can still introduce itself, then "Ready to work", until the operator writes there. While the team builds, its faces melt into one soft blob, a part of it in each member's color, that slowly swirls and blinks; once it is ready the blob splits back into the faces with a ring of their colors, and they greet each other: a blink, a look, a small bounce. Its name and line change in place, one after the other. A member stuck or at a usage limit holds nobody up. Nothing pretends to progress: the line and the blob follow what the members did, not a timer.
- **A bot that joins** comes in with a quiet line ("Lia joined") and says in one sentence what it brings. The members already there are not woken.
- **Only the operator's gesture.** Nothing else forms a room this way: no bot, routine or room starts it, and no tool does.

## Costs

- **One short turn per member.** A room of two spends two short turns, and a join one, which the operator did not ask for in words. Undo before they start costs nothing.
- **Two names for a moment.** The room is called by its members' names until the first of them speaks, and the operator may see it renamed a few seconds after they made it.
- **Two ways to make a room by hand.** The room form stays, for a room with a name the operator chooses, or with more than two bots at once.

## Rejected

- **A room named by the client, or left with its members' names.** The members' names do not say what the room is for, and only the bots know what they can do together.
- **A kickoff message from the operator's side.** It would put words in the operator's mouth. The introductions are the bots' own, in the room.
- **Waking the bots at once, with Undo deleting what they said.** Undo would come after the usage it should spare.
- **A progress line or animation driven by a timer.** It would say the team is building when nothing happens, or ready when a bot is still at it.
- **Dragging rooms onto bots, or rooms onto rooms.** Merging rooms has no clear meaning for what was said in each; picking up a bot is the one gesture.
