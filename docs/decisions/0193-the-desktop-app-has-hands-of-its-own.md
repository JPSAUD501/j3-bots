# 0193: The desktop app has hands of its own on each system, and an overlay process on Wayland

**Status:** Accepted for 0.30. What they are for is [0192](0192-a-bot-on-the-operators-screen-runs-beside-the-engine.md).

## Context

A bot on the operator's screen needs four things of the system: pictures of the screen, the mouse and the keyboard, to be told at once when the operator uses their own, and a bar and marks that stand over every other window without taking its clicks. Electron gives pictures and windows on Windows, macOS and X11, and input on none.

Input libraries for Node are native modules, and none does all of this. They type by key and get characters the layout lacks wrong, do not tell the operator's input from their own, and do nothing under GNOME's Wayland. A helper of J3 Bots' own in Rust would be another toolchain, with binaries to build and sign for every system.

Wayland is a case of its own. An app there sees no screen and plays no input but through the desktop's portal, which asks the person, and it may not say where its window goes nor keep it above the others.

## Decision

**The app uses the mouse and the keyboard through what each system already has to run a program with, behind one interface (`Hands`, `apps/desktop/src/screen/hands`), and ships no native module for it. On GNOME under Wayland one program holds the desktop portal's session for pictures and input, and the bar and the marks are windows of a second process of the app's, on X11.**

| System | Pictures | Hands | The operator's own input |
| --- | --- | --- | --- |
| Windows | The bar's page, from a stream of the screen | A program in Windows PowerShell, with C# it compiles as it opens: `SendInput` | Raw Input |
| Linux on X11 | The same | The app itself, on the display's socket: XTEST | XInput 2 raw events, told apart by device |
| macOS | The same | A program run by `osascript`: Core Graphics events | A second one, from the hardware's event counts |
| GNOME on Wayland | A program run by `gjs`: the portal's PipeWire stream | The same program: the portal's input socket (EI) | When the system last had any input |
| Any other Wayland desktop | The stream the portal shares | None: the bot shows and tells, and does nothing | |

- **An act is whole.** Nothing stays pressed after one, and one that is interrupted stops at once and lets go of what it holds. The pointer is the operator's, borrowed for the act ([0194](0194-a-bot-on-the-screen-has-its-own-pointer-and-borrows-the-persons.md)).
- **Text is typed as it is, whatever the layout.** Windows and macOS take characters. X11 lends one a key the keyboard does not have. GNOME takes only keys, so there a text is struck as a person would on that layout, an accent's key and then its letter included. A text with any character no key writes, as an emoji, is pasted whole, and what the clipboard held is put back. A terminal takes no such paste, and the bot is told it failed.
- **On Windows the program is started with its script as it reads**, not with `-EncodedCommand` as the app's other PowerShell scripts are. Windows' antivirus holds the first encoded one that a process starts, inside the call that starts it: 1.2 s from Node and 5 s from the app on a fresh Windows 11, with the whole app stopped meanwhile and what the operator typed lost. As it reads, the call takes about 15 ms (**Verified**).
- **On Windows the bar's window takes the keys before it has anything to show.** Windows lets an app take them only while the operator's last key was for it, so a bar that waited for its page could show a cursor while the keys still went to the window behind it. Until the page has drawn, the window is there at no opacity: Windows shows even a see-through one white before that.
- **Notepad on Windows 11 is handed its text.** While it marks a misspelled word it drops the keys that come, from a real keyboard at 25 a second too, so a sentence typed there lost some letters, and most of them when they came fast. The program knows its control by its class, `RichEditD2DPT`, and gives it the text itself (`EM_REPLACESEL`), with Enter, Tab and Space on their own. No other app tried lost any.
- **On Windows the bar steps down to give the keys back.** Electron's `blur` gives them to the next window in the stack, which for one kept above the others may be the taskbar: what the bot typed then opened the system's search. So the bar leaves that level for the moment, where the next window is the one the operator was in.
- **On GNOME the leave to use the screen is asked for once.** The portal's dialog shows the first time, where the operator has to turn on "Allow Remote Interaction" as well as share, so the bar says that while the dialog is up. The portal's token is kept in the app's settings (`screenGrant`) and opens the next runs with no dialog, until the operator takes the leave back.
- **On GNOME the operator's input is only guessed.** The system says when there was any input, not what. Where it cannot be the bot's own, the app takes it for `stirred`: it waits until the computer is quiet for a second, looks at the place again before it clicks there, and types nothing before the bot has seen the screen again.
- **The overlay process.** An app on X11 may still place a window above the others through XWayland, but Chromium draws every window of a process one way. So the app's own executable is started again with `--ozone-platform=x11`, with a profile of its own, and shows the bar and the marks and nothing else. The two speak Effect RPC over Node's channel between parent and child. It decides nothing, and it ends with the app.
- **What the packages ask for.** The deb recommends GStreamer's base and good plugins, which a GNOME desktop mostly has. Without them, or with a GNOME older than 45, the bot shows and tells, as on other Wayland desktops.

## Costs

- **What each system does not tell.** X11 says neither that a password field has the keys nor that a window has more rights. GNOME says neither, hears no `Esc`, and the operator's input during an act, or within a quarter of a second of one, goes unnoticed. Typing is stopped by the bar's button.
- **On Linux and macOS the bar and the marks are in the pictures**, as no window can be left out of a capture there. The bot is told where the bar is, the bar moves off what it is about to click, and is told which arrow is its own. Windows leaves them out.
- **On GNOME, keys arrive late.** They go one at a time through the desktop's input method, and nothing says when they came. A click, or a letter made with an accent's key, would overtake those before it, so each waits 20 ms and 5 ms more for every key still on its way. That was enough with the processor full, where 3 ms was not. A sentence in Portuguese takes a second or two.
- **On GNOME a paste goes through the operator's clipboard.** It is read whole first, and when any of it cannot be read, or it is over 32 MB, it is left alone and nothing is pasted. An app has three seconds to take the paste: one that hangs for longer gets what the operator had copied instead. What is put back is the app's to give until the run ends, when GNOME keeps the text and nothing else. On a clipboard that was empty, what was pasted stays.
- **Where the system does not say where windows are**, on Wayland, the app cannot leave its own out by place. It minimizes them again as each request starts, and the screen recorder's small control, which stays, is not guarded.
- **A lock on Linux is heard from the desktop**, by `ActiveChanged` on the session's bus, with `dbus-monitor`. A desktop that does not say it, or a computer without that program, does not stop the bot as it locks. Under GNOME's Wayland the portal ends the session then anyway.
- **On X11 input from another program that plays it the same way, as a remote desktop's, is not taken for the operator's.**
- **Opening costs a moment.** The Windows program compiles itself, which took about 2 s on the owner's computer, and the overlay process takes most of a second. So once the operator agreed, the app readies the windows and the Windows program ahead, and the program waits, reading and pressing nothing, until a bot comes.
- **The overlay needs XWayland**, which GNOME runs by default. Without it the bar is a window of the app's on Wayland, and nothing is drawn over the screen.
- **What was checked.** **Verified** on 2026-12-22 on Ubuntu 26.04 with GNOME Shell 50.1, under Wayland, with a real model: clicks, typing with accents and emoji, in a terminal too, questions, stopping, two monitors at different scales, a restart with the kept leave; and on X11 with and without a window manager. On the same day on Windows 11 (build 26200) in a virtual machine, with a real model, at 100 % and at 150 %: the pointer on every row and column of the screen, clicks, drags, the wheel, typing with accents and emoji on six keyboard layouts, password fields, windows and prompts with more rights, the operator's own mouse, `Esc` twice, stopping, questions, and the real lock screen. Opening took 3 to 8 seconds there. macOS was not run at all: its programs were written from Apple's documentation and headers (**Assumed**). Not tried: other versions of GNOME or Windows, input methods (as for Chinese or Japanese), a pen or a touch screen, and the real lock screen on Linux.

## Rejected

- **A helper in Rust.** It would do the same calls. The programs each system runs already do them, and the app's other helpers are made this way.
- **`uiohook-napi`, which the recorder uses**, for the hands. It types by key, and does nothing on Wayland.
- **`ydotool` and `/dev/uinput`.** They need the operator to give the app rights over every input device.
- **The whole app on XWayland.** Every window would lose Wayland's own scaling for the sake of two.
- **A GNOME Shell extension.** The operator would install it apart, and each version of GNOME breaks some.
