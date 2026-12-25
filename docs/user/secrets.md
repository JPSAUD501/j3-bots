# Passwords and secrets

Save a login, a key, an address or a card once, and choose which bots may use it. A bot uses it by
name and is never shown the value.

## When a bot asks for one

A bot that needs a login or a key shows a card in its conversation. Check that the site on the card
is the one you mean, type the values there and press **Save**, or press **Decline**.

Only the bot that asked can use what you save, unless you tick **Let every bot use it**. Never type
a password into the conversation itself: the bot reads everything there.

## Add one yourself

**Settings → Passwords and secrets → Add a secret**:

- **Login**: a user name and password for a site, with its one-time code key if the site uses one.
  It works only at the exact addresses you list: `https://example.com` does not cover
  `https://accounts.example.com`.
- **Value**: one key or code, such as an API key.
- **Address** and **Card**: for filling forms, by you in the desktop app's browser or by a bot you
  allow.

No bot may use it until you choose which, under **Bots that may use it**.

## What a bot can do with a login

A bot allowed a login signs in with it whenever its work needs that, without asking you each time.
J3 Bots types it into the page itself, and only at the login's own addresses. What the bot did shows
in its conversation.

**This keeps the password out of the bot's sight, not out of its reach.** A bot works in the page,
so one that means to, or that a page tricks, could read back what was filled. Allow a login only to
the bots that need it.

## Bring your passwords in

Export them from your other browser to a CSV file. On a computer, choose that file under **Passwords
from a file** in **Settings → Passwords and secrets**. No bot may use them until you allow it.

Delete the CSV file afterwards: your passwords are in it in plain text.

## Addresses and cards

The desktop app's browser offers to save an address or a card as you fill a form, and to fill it the
next time. What it saves is for you alone until you allow a bot. It never saves a card's security
code.

It asks you before it fills a card for you. **A bot you allow a card fills it without asking.**

If a bot that may not use the address or card was on the tab in the last half hour, it is not
filled. Open the page in a new tab.

## Password Checkup

At the top of **Settings → Passwords and secrets**, it lists the logins that need a new password:

- **Compromised passwords** were found in a data breach. Change them on their sites now.
- **Reused passwords** are the same on more than one site.
- **Weak passwords** are easy to guess.

To look for breaches, your server asks Have I Been Pwned, sending the first five characters of a
scrambled form of each password, which many passwords share. No password, user name or site leaves
the server. To send nothing, turn off **Warn you if passwords are exposed in a data breach**.

It is not on the phone yet.

## Keep them safe

Secrets are locked with a key in a file on the server, `~/.j3-bots/vault/key`. Any program running
as the same user can read that file, a bot's commands included. On a machine that matters, give J3
Bots [a user of its own](./install.md#choose-who-the-bots-run-as).

A backup without that key cannot bring your secrets back: see
[Back up](./backup-and-moving.md#back-up).
