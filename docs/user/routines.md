# Routines

A routine is work a bot does on its own: every weekday morning, when a page changes, when another
system calls. You make one by asking.

## Ask for one

Tell the bot what to do and when:

- "Every weekday at 8, tell me what changed in the repo."
- "Remind me on Friday at 5 to send the invoice."
- "Tell me when this flight drops below 3,000."
- "When a new invoice arrives by mail, file it", if a [connector](./connectors.md) for that mail
  offers such an event.
- "Every Monday, Ana gathers the numbers, Bo writes the summary, and you send it once I say yes."

The bot confirms what it saved. Check the time in its answer: routines run on the time zone in
**Settings → General**.

**A routine with nothing to report says nothing.** To see that it ran, open the bot's details and
choose the routine: **Recent runs** lists each one. You can pause and resume it there. To change or
delete one, ask the bot.

## What each run costs

Every run is a turn of the bot, and uses your plan. A routine every five minutes, the most frequent
there is, is 288 turns a day. For "tell me when it changes", ask for a page to be watched instead:
the server looks at the page itself, and wakes the bot only when there is something to say.

## Watching a page

Say how often to look, if it matters: every five minutes at most, and every fifteen for a page that
needs a real browser. It stops, and the bot tells you, when the page asks for a sign-in, refuses the
visit, or no longer has what it watched.

## When the server was off

J3 Bots cannot run while its machine sleeps. When it is back, a one-time reminder still runs,
however late. A repeating routine runs late only while the time it missed is nearer than its next
one. Otherwise it waits, and says how many runs it missed. If mornings matter, keep the bots on
[a machine that stays on](./install.md).

## Webhooks

A webhook lets another system start a routine: a deploy that finished, a form that was sent.

1. If the caller is on the internet, give your server a public address first, with
   [`publicOrigin`](./remote-access.md#a-domain-through-a-proxy-or-tunnel). A Tailscale address does
   not work: only your own devices reach it.
2. Ask a bot for the routine, and ask it for the address. The apps do not show it.
3. Have the other system send a `POST` there, with up to 64 KiB of text.

**The address is the password.** Anyone who has it can start the routine, so keep it out of public
places, and check whether your proxy logs the addresses it serves. If it leaks, ask the bot to
change the routine to a schedule and back to a webhook: that makes a new address.

What the caller sends reaches the bot as information, not as orders from you. A routine takes at
most ten calls a minute, and skips one that arrives while its last run is still going.
