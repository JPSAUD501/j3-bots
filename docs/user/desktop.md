# The desktop app

The app for Linux, macOS and Windows does what the browser does, and more: it can reach a bot from
any program, record your screen, and lend the computer to your bots. On Linux and Windows it can
also [run the bots itself](./install.md#on-your-own-computer).

## A quick word with a bot

Press `Ctrl+Shift+J` (`⌘⇧J` on a Mac) in any program. A small window opens on a bot's conversation.
Write, send, and press `Esc` to go back to what you were doing. The names at the top switch to
another bot, and so do `Alt+↓` and `Alt+↑`.

**Quick access tells the bot which window you were in**: the app and the window's title go with your
message, and show above it. Remove them there before you send, or for good in **Settings → This
computer → Include the window's title**. A picture of the window goes only if you add it.

You can change the shortcut on the same page. If it does nothing, another program may hold it.

- **On a Mac**, the title and the picture need J3 Bots allowed under **System Settings → Privacy &
  Security → Screen Recording**. macOS may need J3 Bots started again after you change that.
- **On Linux with Wayland**, the system decides where the window opens and may cover it, and quick
  access cannot see the program you were in. Starting the app with `--ozone-platform=x11` lets it
  place its window.

## Dictate

The web and desktop apps send your voice to a speech service, with a key of your own. In **Settings
→ Voice**, choose OpenAI, xAI or OpenRouter, add its key, and press **Test**. Then use the
microphone in the message box, or `Ctrl+Shift+Space` (`⇧⌘Space` on a Mac).

One dictation lasts up to five minutes. The service bills you for it, apart from the plan your bots
use. **Words and corrections**, on the same page, teaches it names it gets wrong. In a browser,
dictation needs an [`https` address](./remote-access.md).

## Show a bot your screen

To show how something is done, press **+** in the message box and choose **Record your screen**. It
records every screen, your voice, the keys you press and where you click, until you stop. The
recording then waits in your message, and the bot gets it when you send.

**Passwords.** Pause before you type one. Windows and macOS usually say when a field is a password,
and then only the fact that you typed one is kept. Linux does not say.

- **On a Mac**, allow J3 Bots under **Screen Recording** and **Accessibility** when it asks.
- **On Linux with Wayland**, it records the one screen you share and your voice, without keys or
  clicks.
- With a dictation service set up, that service also gets your voice, to write it down for the bot.

## Lend this computer to your bots

When your bots live on a server, **Settings → This computer → Let bots use this computer** lets
every bot run commands and use files here, **as you, with everything your account can do**.

**It is on from the moment the app connects**, so turn it off there if you do not want it. While it
is on, each bot asks as its permission mode says. It works while the app is running, in the tray
too.

## A bot on your screen

[Helping Hand](./helping-hand.md) puts a bot to work in the programs you have open, with your mouse
and keyboard, while you watch.
