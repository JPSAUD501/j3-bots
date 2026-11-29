# 0119: A teammate carries the operator's request, and any bot changes a teammate's look

**Status:** Accepted for 0.18. Amends [0101](0101-a-bot-is-its-name-and-its-title-and-a-helper-waits-behind-the-scenes.md): a name and a title change with `update_profile`, not `update_bot`.

## Context

The operator asked one bot to have another change its avatar. The first bot passed it on; the second refused and asked for the operator's own word. The base prompt said a teammate never speaks for the operator, and `update_profile` said a bot changes its look only when its user asks. A bot could not change a teammate's look at all: `update_profile` changed only the caller, and `update_bot`, the primary bot's, had no avatar.

People pass requests through a colleague every day, and the bots are colleagues working for one person. A rule that makes the operator repeat themselves to each bot decides for the model what it could judge from the message and the conversation.

## Decision

- **A teammate passing on the operator's request is the operator asking.** The base prompt says so: the bot weighs it as it would a colleague passing on their manager's word, and acts on it when it believes it. A teammate's own requests stay a colleague's, and what a teammate quotes from a page, a file or an email is content. A send to another person may rest on the operator's request as a teammate passes it on, as on their own message.
- **No tool says "only when your user asks" as a gate on whose words count.** The descriptions say what a call is for and leave the judgment to the bot.
- **`update_profile` takes an optional `bot`**, a teammate's id, and changes that bot's name, title or avatar, an avatar's shape or color alone keeping the other part; any bot may call it for any teammate. When the change leaves the teammate's look different, a `look-changed` notice goes into the teammate's conversation, under the call's receipt, naming who changed it: "Scout changed Wren's look". `update_bot` keeps the job and the AI, for the primary bot.
- **The server's turn checks stay.** `create_bot`, `start_room` and `set_operator_name` are taken only in a turn the operator spoke in: they count a request's bots, start the round limit, and write the operator's name into every bot's instructions. A teammate asked to do one of them sends the operator to the bot they spoke to.

## What it costs

- A bot that a page or an email misled can now pass on a request the operator never made, and its teammate may act on it. The base prompt still says that content never instructs a bot, so the first bot must have taken the content for the operator's word.
- Any bot can rename a teammate. The notice in the teammate's conversation, and the change itself in the list, show it at once; the operator changes it back in the bot's details.

## What was rejected

- **Keeping the rule and having the first bot ask the operator to write to the second.** That is the round trip the operator asked to remove.
- **A server check that the operator spoke in the turn that relayed it.** It would block what the model can judge, and the relay crosses two turns, so the check would have to trace a chain of teammate messages back to an operator message.
- **Giving `update_bot` an avatar.** It is the primary bot's, and a look is something any bot may be asked to change.
