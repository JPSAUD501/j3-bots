# 0149: A bot's title is recommended, never required

**Status:** Accepted for 0.22. Supersedes, in [0101](0101-a-bot-is-its-name-and-its-title-and-a-helper-waits-behind-the-scenes.md), "A title is required": what `create_bot`, New bot, a template and an edit demanded of a title.

## Context

Since [0101](0101-a-bot-is-its-name-and-its-title-and-a-helper-waits-behind-the-scenes.md), every bot made from then on has a title. `create_bot` refused a call without one, New bot said "A bot needs a title: what it is for, in a few words." when Create was pressed with a name alone, a template from a bot with no title would not create until one was typed, and an edit could not empty a title once set.

The title did what 0101 wanted: a roster of first names now says which bot follows the bakeries. Making it required was a different matter. Someone trying J3 Bots for the first time, or making a bot before they know what it will do, had to invent a role to get past the form. And the apps already showed a bot with no title well, by its name alone, as they did for the bots made before titles.

## Decision

**A title is recommended wherever a bot is made or changed, and never required.**

- **`create_bot`** takes `title` as an optional field, with the same description: two to four words in the user's language, saying what the bot does for them. It still refuses a blank one. Its description tells the bot to give one whenever it can say what the new bot is for, since it helps the user tell their bots apart, and to leave it out only when the bot has no clear role yet.
- **New bot** keeps the title field beside the name, with its placeholder, and Create needs only the name.
- **A template from a bot with no title** keeps offering a field for one in its preview, and creates the bot without one when it is left empty.
- **Editing a bot** can empty its title, which the bot then no longer has.

Everything else in 0101 holds: the name over the title wherever a bot appears as a person, the name alone for a bot with no title, and Give a title in that bot's menu. The first bot the apps create is still titled "Main assistant". The server already stored no title as an empty one, so nothing changes in the database or on the wire.

## Costs

- **More bots without a title.** A bot made in a hurry, or by a bot that could not say what it is for, shows its name alone, and the person tells it apart by its face and its conversation until they give it a title.
- **The model may leave titles out more often than it should.** Its description asks for one whenever it can say what the bot is for, but nothing refuses the call when it does not.

## Rejected

**Keeping it required in the tool only.** A bot's title would still be invented when the user gave no role, which is the guess this decision stops forcing.

**Labelling the field "optional".** It would make a title look like something to skip. The field and its placeholder invite one, and Create simply works without it.
