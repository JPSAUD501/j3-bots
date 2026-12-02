# 0153: Search finds what was said, from an index the database keeps

**Status:** Accepted for 0.23.

## Context

Until 0.23 the list's search found bots by name or title, rooms by name and pairs of bots by either bot's name. Nothing found what was said: a person who remembered a word from a conversation, a Telegram chat or a room scrolled until they saw it. A bot had the same gap. It read a room's newest messages, or the newest holding some words (`read_room`, [0043](0043-a-bot-reads-its-rooms-from-anywhere-and-posts-there-only-on-what-it-has-seen.md)), and had nothing for its own conversations past what its session remembered.

Every message is an entry in J3 Bots' SQLite database (`entries`), whose words live in its JSON body. A server runs on hardware as small as a Raspberry Pi with an SD card.

## Decision

**The database keeps a full-text index of the messages' words, and both the person and the bots search it: the person across everything they have, a bot across what it can already read.**

- **The index is SQLite's FTS5**, a table of its own (`message_search`, migration 0096) whose row is an entry's `seq`. It holds each message's text and, apart, the words of what it quotes: a quoted passage or opening, and the person's comment on it. J3 Bots' own messages and the cards are not in it.
  - **Triggers on `entries` keep it in step** as a message is written, changed and deleted, so no code path can forget it. A change that leaves the words as they were, as a delivery's, does not touch it.
  - **It holds its own copy of the words**, not a view over `entries`: SQLite cannot rename a table a view names, which a later migration that rebuilds `entries` would need to.
  - **The words are folded as `unicode61 remove_diacritics 2` folds them**: case and accents set aside, so "acao" finds "ação". There is no stemming: a stemmer is one language's, and the person writes in theirs.
  - **The migration fills it with every message already there**, so the first start after the update makes the old ones searchable too.
- **What is searched is words.** Each word of a search must start a word of the message, the last one too, so typing finds as it goes. What is not a letter or a digit only separates words: a person never types the index's own syntax.
- **The best match comes first.** The order is bm25's, the text weighing twice what a quote does, and the newest first among equals.
- **The person searches with `messages.search`**: every conversation of every bot, each bot's Telegram conversation and every room, archived ones included, a page of 30 hits at a time. A hit carries where it is, its author, its time and a few words around what was found, marked. The search is the list's own: the bots, rooms and pairs it found by name come first, then the messages, grouped by where they were said. A Telegram conversation is labeled so, and an archived room too. A hit opens its conversation, or the bot's read-only Telegram conversation, at that message.
- **A bot searches with `search_messages`**: its own conversation with the person, its Telegram conversation and the rooms it is a member of, archived ones included. That is exactly what it can already read (`read_room` reads only a room it is in), so the tool reveals nothing new. Its result is framed as an envelope frames what was said: the person's words in `<message from="user">`, the bot's own and its teammates' in `data-` blocks. Its description says what it does, with no rule on when to call it.
- **Clients offer it only from a server that has it**: the roster snapshot says `messageSearch: true`.

## Consequences

- **The database grows by about what its messages' words take.** On 20,000 messages of realistic length the index is about 13 MB, close to the size of the entries' own table. Writing a message costs one more insert into the index: on a Raspberry Pi 4 with an SD card, about 60 ms against 11 ms without it, at the message's own commit. A search takes tens of milliseconds there.
- **The first start after the update builds the index**: about 2.7 s for 20,000 messages on that Pi.
- **The index goes wherever the database goes.** An export copies it with the rest (`VACUUM INTO`), and an import from before 0.23 builds it as the migration runs. A rollback puts back the database from before the update, which has none; the update after builds it again.
- **A message's words are searchable for as long as the message is kept**, and stop being so the moment it is deleted.
- **An older client** never asks, and its search finds names, as before. An older server says nothing, and a client of 0.23 finds names there.

## Rejected

- **Searching the JSON bodies with `LIKE`.** Every search would read every message, and nothing sets accents aside.
- **An index the server keeps in its own code**, written as each message is. A path that writes an entry another way, as an import or a future migration, would leave it behind; triggers cannot be skipped.
- **`detail=column`**, which keeps less of where each word is. It saved under 3% of the index and made searches about four times slower.
- **A stemmer** (`porter`). It is English's, and would find wrong words in Portuguese.
- **A bot searching every conversation.** A bot does not read another bot's conversation with the person, and a search would let it.
