# Helping Hand

A bot comes onto your screen, sees it, and uses your mouse and keyboard to do what you ask, or shows
you where to click. You stay there and watch.

You need the desktop app, a Claude or ChatGPT account signed in, and, if your bots live on a server,
an [`https` address](./remote-access.md) for it.

## Ask for one

Press `Ctrl+Shift+Y` (`⌘⇧Y` on a Mac). Your primary bot comes out of the top edge of the screen. For
another bot, press the pointing hand in its message box.

Then say what you want, or type it: "open the orders and find Marta's", "show me where to change the
font". You can correct it while it works. Say "that's all, thanks", or close it, when you are done.

## Before you agree

The first time, it says what it needs and waits for **Let … start**:

- **It sees your whole screen.** The pictures go to your AI account, and J3 Bots keeps none. Close
  what should not be seen.
- **The microphone starts on**, and while it is on, pictures go before you ask too. What it hears
  goes to your ChatGPT account or your dictation service. Its button turns it off for this time.
- **It can do whatever you can** on this computer.

## Stay in charge

- **Use the mouse or type**, and it waits for you.
- **To stop it at once**, press the square button, or `Esc` twice. `Esc` does not work under
  Wayland.
- **It asks first** before it spends, sends something to someone, deletes, installs or changes an
  account, unless you typed exactly that. Said aloud, it still asks, since it may have misheard.
  Answer **Yes** or **Not now**.
- **Type passwords yourself.**

It is an AI reading a screen, and it can misread one. Stay near while it works.

## What works where

| System | What to know |
| --- | --- |
| Windows | It does nothing in a window that runs as administrator. |
| macOS | Allow J3 Bots under **Screen Recording** and **Accessibility** when it asks. Not checked on a Mac yet. |
| Linux on X11 | It cannot tell when a password field has the cursor, so do not ask it to type there. |
| GNOME 45 or later on Wayland | In the window GNOME opens, turn on **Allow Remote Interaction**, then press **Share**. |
| Other Wayland desktops | It sees and points, and you do the clicking. |

On GNOME it also needs a few packages. On Debian and Ubuntu:

```sh
sudo apt install gjs gstreamer1.0-pipewire gstreamer1.0-plugins-base gstreamer1.0-plugins-good
```

## If it does not hear you, or cannot start

- **It hears you** through a ChatGPT account, whichever bot you use. Without one, it uses the
  [dictation service](./desktop.md#dictate) you set up. With neither, type.
- **It turned the microphone off.** It does that after five minutes of silence, and when the screen
  locks. Press **Turn on**.
- **A private window of J3 Bots' browser is in sight.** Close it: a bot never sees those.
- **The account reached its limit.** Choose another in **Settings → AI accounts → Helping Hand**.
