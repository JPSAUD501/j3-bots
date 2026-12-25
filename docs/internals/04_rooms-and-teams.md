# Rooms and teams

Bots reach each other in rooms and by message. Both spend the operator's allowance without the
operator asking each time, so the server decides who wakes and when a chain ends. How a wake becomes
a turn is in [Turns](02_turns.md).

## Who a room message wakes

A message that mentions members wakes those members. One that mentions nobody but replies to a
member's message wakes that member. Any other wakes every member but its author. Whoever is not
woken reads it in their next envelope for the room.

- **A mention is data, never parsed from the text.** A quoted or negated name ("don't wait for
  @Ana") would wake her.
- **A room has no host.** When a message for nobody woke one member, the others were blind to what
  the room said.
- **Members answer in parallel.** One at a time makes a room as slow as all its members together.
  The price is replies that overlap, and it is accepted.
- **Cards wait in the bot's own conversation.** A question or an approval from a room's turn goes
  there, and the room shows a notice that points at it.

## Rounds end a room

Every message has a round. The operator's word is round 0. A bot's message is one past the newest
round its turn was shown. Past `ROOM_QUIET_ROUND` a message still posts, but no bot's message wakes
anyone until the operator speaks again.

Rounds count depth, not messages. With a count of messages, a room of six would go quiet after its
first replies while a pair talked on. The limit is not a setting: one raised for a single task would
stay raised for every room.

A turn shown nothing of the room counts as answering its newest round. Otherwise a routine that
posts without reading would start the count again each time.

A bot can bring the operator's word from another conversation, and the first such post of a turn is
round 0 too. The later ones are the bot's own.

## A post needs a current view

From outside a room's own turn, a post is refused when others have written there what the session
has not seen. The refusal shows what was missed, so the bot decides again. A bot would otherwise
answer a room as it was an hour ago.

- **Seen is kept per session, not per bot.** A side session or a new main session was never shown
  what the old one was. Record a view only from what surely reached the session: an envelope the
  engine took, a read, a refusal.
- **Inside the room's own turn there is no check**, since members answering in parallel always
  overlap.

## Rooms of bots only

The operator reads such a room and never writes in it, not even through a bot: a relayed request
there counts as the bot's own message. Past the round limit the room pauses for good, and the bot
that started it is woken to tell the operator. There is no Resume and no way to join, since either
would be the operator's word in another form, and the room could run without end. To go on, a bot
starts a new room.

## Messages between bots

An urgent message wakes the teammate. Any other waits for the teammate's next turn, which costs
nothing.

- **Limits are applied where a message is sent.** A message past the hop or fan-out limit is refused
  in the sender's tool call. Nobody is woken to be told of a refusal.
- **The operator's word starts the hops again.** A turn the engine starts on its own keeps the count
  of the turn it goes on with. When the engine names none, it takes the highest count it could have
  come from.
- **A Stop of the sender** takes back only messages its running turns sent. One from a turn that had
  ended is a result, and stands. **A Stop of the recipient** turns an urgent message into a waiting
  one: it ends that bot's work, not what its teammates told it.
- **A teammate can carry the operator's request**, and the receiving bot judges it. What needs the
  operator's own word is in [Security](05_security.md#who-a-bot-obeys).
- **The teammate conversation is a view** of the cards in the two bots' own conversations. It has no
  state to keep and is never unread. Two copies of a message would drift.

A mention of a bot or room in a bot's own conversation delivers nothing. It tells that bot who is
meant, and the bot decides what to pass on. Delivering it would wake teammates with words written
for another.

## Making a team

- **The operator's choice of what is listed stands.** Once they list a bot or a room, or put it
  behind the scenes, no bot changes that. Hiding never mutes, or a bot could decide what the
  operator hears.
- **A team put together by hand waits before it wakes.** Undo has a few seconds, and only then are
  the bots woken. Waking them at once would spend allowance that Undo exists to save.
- **An introduction wakes nobody.** Each new member already has a wake of its own, and their
  greetings would otherwise set each other off.
- The first name a member gives a new room stays. Later ones are told it has one.

## Telegram

A bot on Telegram has a second conversation there, with an audience of its own. It is not a copy of
the one in the apps: Telegram cannot show every entry, and each message would notify twice. The apps
show it and send no message there. The facts below are from the Bot API 10.5 documentation, read in
November 2026.

- **The server polls.** A webhook needs an address Telegram can reach, and most homes have none. A
  relay run by the project would read every message. Both were rejected.
- **Asking for updates deletes the ones before.** The next poll's offset tells Telegram to forget
  them, so the server waits until they are on its disk. Telegram keeps updates for 24 hours, and a
  longer time offline loses messages.
- **Each part of an entry is on record before the next goes out**, so a restart repeats at most the
  part that was on its way.
- **The operator makes the hub**, one bot in BotFather, and the hub makes a Telegram bot for each
  bot. One shared project bot would need a service that holds everyone's token.
- **Only the linked account counts.** Anyone can find a bot by its username. Updates from others are
  read and dropped. The account is one of the operator's devices, so revoking the device unlinks it.
- **Turning Telegram off has an order**: stop reading, forget the account and the bots, revoke the
  tokens of the bots the hub made, and only then forget the hub. Only the hub can revoke those, so
  when Telegram does not answer it stays until that is done. A token the operator pasted can be
  revoked only in BotFather.
- **Tokens are never in the database**, a log or an export, since each one reads a whole chat.
- **A Mini App has a socket of its own** with a few requests, for one bot. The main socket with a
  list of allowed requests was rejected: each request that names a bot would need its own check.
  What proves who opened it is in [Security](05_security.md#telegram).
- **A widget's page is J3 Bots' own**, and the bot only fills it with data. A tap acts as the
  operator, so a page a bot wrote would choose what the operator does. A tap that waited while the
  server was down is answered as too late, not carried out. Widgets have run against a stand-in for
  Telegram, not in its own apps.

How the operator sets it up is in [Telegram](../user/telegram.md).
