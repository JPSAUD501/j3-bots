# 0194: A bot on the screen has its own pointer, and borrows the person's for each act

**Status:** Accepted for 0.30. Builds on [0192](0192-a-bot-on-the-operators-screen-runs-beside-the-engine.md) and [0193](0193-the-desktop-app-has-hands-of-its-own.md).

## Context

A bot on the operator's screen first used their pointer as its own: it travelled to each click and stayed there. The operator could not tell the bot's moves from theirs, and after each act had to find their pointer again. The owner asked for a pointer of the bot's that is not the person's.

No system gives a program a second pointer that other apps listen to. So the bot's is only drawn, and the one real pointer is still what acts.

## Decision

**The bot's pointer is a drawing: the arrow of [0184](0184-a-bots-pointer-marks-its-target-and-says-what-it-will-do.md), in the bot's color, that travels to where the bot acts and rests there. The real pointer is borrowed only for the act itself: it jumps to the place, acts, and goes back to where the operator had it. On Windows it does so out of sight.**

- **The loan.** The hands keep where the pointer was, put it on the place from two pixels beside it, so that the app there sees it move, and check that it got there, which GNOME does not say. Then they press, give the app a moment to take it up, and move the pointer back by as much as they moved it. What the operator moved it meanwhile stays.
- **When it stays longer.** After `move`, whose use is what shows under the pointer. And where the window under the pointer has the keys (focus that follows the mouse), as going back would take the keys along and the bot would type into the operator's window. It then goes home with the next act that ends its loan, as the operator moves it, or as the request ends. When they press a button or a key, or turn the wheel, it stays where it is, as that is where they are using it. So does any input of theirs where the system does not tell a move from a press (GNOME), and where the window under the pointer has the keys, which a move back would take along.
- **When it does not go back.** With the operator's button down, it would drag what they pressed. And where the system did not say where it was.
- **On Windows the jump is not seen.** The hands draw a still copy of the operator's pointer where it is, wait until it shows, hide the real one (`MagShowSystemCursor`), and only then move it. Given back, the real one shows again and the copy goes. The copy moves along if they move the mouse meanwhile, lets every click through, and is in no picture. Hiding belongs to the program that asked for it, so Windows shows the pointer again when that program ends, however it ends (**Verified** on Windows 11 build 26200: killed while it hid it, the pointer was back at its next move). Where the copy cannot be drawn, nothing is hidden.
- **The drawn pointer goes first**, as a hand would: along a path that bows a little, quick to leave and soft to land, leaning into its way ([0111](0111-the-bots-pointer-moves-on-a-model-taken-from-cursor-motion.md)'s path, with a time of its own, `glideBetween`). It sets off as soon as the model has written where to, the place is checked while it is on its way, and the hands act once it is there. That is at most half a second, in which the operator sees where the bot goes, before anything is pressed. It stays on the screen from one request to the next, so the next one sets off from there, and leaves when the operator goes on by themselves or stops the bot. On GNOME that is heard only before the first act after a picture: what they do within 250 ms of the hands' own input cannot be told from it, and the next act has mostly begun by then. The bar's button stops the rest. Where a picture shows the bot's pointer, the place is compared with the last one before it sets off.
- **They take turns.** After a press, the wheel or a key of the operator's the bot waits for a second without any, and for as long as they hold a button or a key like Shift, and then looks again. A mouse they only move says nothing against what the bot planned, and people move it while they talk: it holds the act off until it has rested for 0.4 s, which is more than a hand rests before it presses, and then the act goes on as planned, its place compared again. It was a reason to stop at first, and each stop cost a look, some 3.5 s. It still is for a drag and a `move`, which are where the pointer is, and where the place cannot be compared again, as the arrow is in the pictures. What stops the bot is a press, a key, the wheel, `Esc` twice, the bar's button, or a word. While they use the computer its pointer waits, faded. Between acts the mouse is theirs.
- **A drag** has the real pointer for all of its way. The page and the hands follow one path (`travelBetween` in `packages/desktop-bridge`). One that is stopped goes back and lets go where it began.
- **The model is told which pointer is which**, where the picture shows the bot's: "Your own pointer, the tangerine arrow, is at 640,360. Your user's pointer is at …". While an act keeps the operator's, it is told no place for it, and otherwise nothing of the loan.

How each system tells what the loan needs:

| System | Where the pointer is | What the operator holds | Focus that follows the mouse |
| --- | --- | --- | --- |
| Windows | `GetCursorPos` | `GetAsyncKeyState` | `SPI_GETACTIVEWINDOWTRACKING` |
| X11 | `QueryPointer` | The same answer's mask | The focus is the pointer's root, or it changed to the window the pointer went back to. The hands look before each key, and type nothing until the next click if it did |
| macOS | The event source's state | The same | No such setting |
| GNOME on Wayland | The stream of the screen, which gives it apart from the picture from PipeWire 1.6 on, with GStreamer's `GstVideo` typelib (`gir1.2-gst-plugins-base-1.0`, which the deb recommends) | Not told | The `focus-mode` setting |

On GNOME a pointer that moves alone sends no picture, so its place is believed only when a picture was captured after the last input. The bot's arrow on its way there makes such pictures.

## Costs

- **Off Windows the real pointer is seen to jump**: about 0.1 s for a click on X11 and GNOME. X11 and macOS have a way to hide it that was not tried, and GNOME gives an app none.
- **There is one pointer and one keyboard.** The operator and the bot do not work side by side. A button they press within a loan lands where the bot is acting, and then the act stops.
- **On X11, macOS and GNOME the arrow is in the pictures**, and covers a little of what is under it. Windows leaves it out.
- **A menu that closes when the pointer leaves it** may be gone before the next picture. The bot has `move` for that.
- **On GNOME without PipeWire 1.6 or the typelib**, the pointer stays where the bot acted, as before.
- **On X11, a window manager that changes the focus in the middle of a text** can still send some letters to the operator's window.
- **What was checked.** **Verified** on 2026-12-23, on private displays: X11 with several window managers and toolkits, every click taken and the pointer back in its place, and the whole app with a scripted model; GNOME Shell 50.1 without a real monitor, 20 of 20 clicks and 20 of 20 returns, also at scale 2 and with focus that follows the mouse. And on Windows 11 in a virtual machine, with the packaged app and a real model: every click taken, and the pointer back in its place in every picture the bot took. Not run yet, so **Assumed**: the loan on macOS, and on GNOME with a graphics card that draws the pointer by itself.

## Rejected

- **Holding the pointer for a whole request.** The operator's first press, Stop included, would land where the bot is, unless a hook on every input of the system caught it. A hook stands between the operator and every app, and a crash would leave their pointer away or hidden. Lent for one act, there is little to put right.
- **Acting without the pointer**, through accessibility or messages to windows. It reaches only what an app chose to describe, and the bot sees a picture, not that description.
- **A touch on GNOME**, which has a place of its own. Chromium moves a touch to the nearest thing it thinks was meant, up to 32 px away, and some apps take none.
- **A straight line for the arrow**, there in 0.3 s at most. It was so at first, and on a real screen it read as a jump. Setting off while the model still writes gives back the time the path takes.
