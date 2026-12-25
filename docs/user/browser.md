# The browser

Your bots browse the web in a browser that belongs to J3 Bots. You can watch, take over for a step
only you can do, and, in the desktop app, use it as your own browser.

## What your bots share

**Every bot that may browse is signed in wherever you are.** Sign in to a site in J3 Bots' browser,
on any computer or for a bot, and every bot with the browser can act there as you. It starts signed
in nowhere.

- Sign in only where you want all of those bots to go.
- For a bot that should not have that, turn off **Can browse the web** in its settings.
- Use a private window in the desktop app for what no bot should see. That includes a link that
  signs you in or resets a password.

To sign out of a site everywhere, for you and every bot, open **Settings → Browser**, then, in the
desktop app, **Privacy and security**, and press **Clear data** beside the site. **Clear data of all
sites** does it for all of them.

## Watch, and take over

The globe near **Settings** opens the browser. A dot on it means a bot is on a page.

Click, tap or type on the page and it is yours: the bots on it wait, and go on ten seconds after you
stop. **Wait for me** holds them until you press **Continue**. Reading and scrolling do not make
them wait.

**A bot can still read the page while you use it**, and may read what you type there. Give it a
password on the [card it asks with](./secrets.md), not in the browser.

On the web and on your phone, you cannot paste into the page, upload to it or download from it.

## When a bot needs you there

A bot does not try to get around a check for a person, a second factor or a sign-in it has no login
for. It shows a card and stops:

1. Press **Open browser**. No bot works on that page meanwhile.
2. Do the one step.
3. Press **Done**, or **I can't**.

A passkey works only in the desktop app. On Linux and macOS it must be on a physical security key
that asks for no PIN: one saved on your phone or computer does not work.

Google and Microsoft may refuse a sign-in in this browser. For your mail, files or calendar there,
use a [connector](./connectors.md) instead.

## Where the pages open

While the desktop app is open on a computer, bots browse in it, over that computer's connection.
Otherwise the server opens its own browser, which it downloads the first time, about 210 MB.

On a Linux server, that browser needs a few things from the system. Until it has them, bots browse
only while the desktop app is open somewhere. Run `j3-bots doctor`: under **Browser** it says what
is missing and prints the commands that fix it. Run it once more after a bot first opened a page
there, since some of it shows only then.

## Use it as your browser

In the desktop app, **Settings → Browser** has:

- **Bring in from another browser**: bookmarks, history and sign-ins from Chrome, Chromium, Edge,
  Brave or Firefox on that computer, and addresses and cards from all but Firefox. The sign-ins you
  bring in are your bots' too.
- **Default browser**: make J3 Bots the default, and links from other programs open here, in tabs
  your bots can see. Change it back in the system's settings. **Open links from conversations here**
  is there too, off at first.

When you bring things in from Chrome, Chromium, Edge or Brave:

- **On a Mac**, answer the system's question with **Allow**, never **Always Allow**, which would let
  any program read that browser's key from then on.
- **On Linux**, sign-ins and cards need `secret-tool`: `sudo apt install libsecret-tools` on Debian
  and Ubuntu, `sudo dnf install libsecret` on Fedora.
- **On Windows**, sign-ins and cards cannot be read. Sign in again here, and bring the passwords in
  [from a file](./secrets.md#bring-your-passwords-in).

On Windows and macOS, streaming services that ask for extra protection refuse to play here, and the
browser offers to open the page in Chrome. On Linux they play.

Extensions come from the Chrome Web Store. They also run on the pages your bots open, and an ad
blocker, uBlock Origin Lite, is there from the start.
