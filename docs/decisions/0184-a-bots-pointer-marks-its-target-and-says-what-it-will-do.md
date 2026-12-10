# 0184: A bot's pointer marks its target and says what it will do

**Status:** Accepted for 0.27. Amends [0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md), which said nothing on the page says what a bot is doing.

## Context

A bot's pointer showed where it was going and, on hover, whose it was ([0110](0110-j3-bots-runs-its-own-browsers-and-the-engines-is-off.md), "Shared tabs"). It did not say what the bot was about to do there. A person watching a bot fill a form saw an arrow land on a checkbox and the box change, and learned only from the conversation, later, which box it was and why. 0110 kept the page clean on purpose: no coloured frames, no bands, no banners. Those stay on the page for as long as a bot works, and they read as a product shouting over the site.

The design rounds of [#536](https://github.com/JPSAUD501/j3-bots/issues/536) tried a middle way: mark one element, only for as long as the bot acts on it, and say the action in a few words beside the pointer.

## Decision

**While a bot's pointer goes to an element to act on it, the element gets a mark at each corner in the bot's color, and the pointer a label of what it is to do there: a verb and the element's name ("Check · Direct flights only"). Both fade a beat after the action.**

- **What an action carries.** A click, a hover, typing into a field the pointer goes to, and the start of a drag send, with the point, what the pointer is to do there (`BrowserPointerAim`). It holds the verb (`click`, `check`, `uncheck`, `switchOn`, `switchOff`, `choose`, `type`, `hover`, `drag`), the element's box in the page's CSS pixels, the element's accessible name, and why. A box, a switch and a radio say what the click will do, read from the element before it. The name is the one the bot's snapshot read for the ref, masked there already, as its step names it ([Browser: the driver](../architecture/browser.md#the-driver)). An element the bot named by a selector has its box but no name, and an action at a point has neither.
- **Why, when the bot says.** `browser_act`, and a batch's `act` step, take an optional `reason`, at most 120 characters. The pointer shows it when a mouse rests on it. It is never kept, and the bot never needs it to act.
- **Only the element, only during the gesture.** The marks are four corners, 11 px arms, 2.5 px thick, rounded, 5 px outside the element, in the bot's color over the arrow's white edge and shadow. They come in from slightly larger on the `slide` spring as the pointer sets off. They fade 0.7 s after it arrives, or sooner on the bot's next point or the person taking the tab. Nothing else of the page is drawn on: no fill, no frame, no band. Under reduced motion they only fade.
- **Short text.** The label is at most two lines and 220 px, the tag's own size. A mouse resting on the pointer adds why, or, with no reason, the bot's name, as the pointer always said on hover. A touch screen shows the label but never why.
- **Everywhere the pointer is.** The desktop's own browser draws it in the page ([Presence in the page](../architecture/browser.md#the-desktop-host)). The live view of the server's browser draws it over the pictures, on the web and Android. The desktop's drawing in a page has no words of its own: the app sends it the verbs in its language.
- **Nothing on a tab with no bot.** Only a bot's action sends an aim. A private tab has no bot, and the server never passes an aim on from one.
- **Version skew.** `aim` is optional on the host's `pointer` event, the viewer's `cursor` frame and the desktop's `point` call. An older host or server sends none, and the pointer moves as before. An older client ignores it.

## Costs

- **A box can be stale.** The box is read as the pointer sets off. A page that moves the element in the second before the action leaves the marks where it was. They last only for the gesture, so the miss is brief.
- **A selector's element is marked but not named.** Naming it would mean reading the page's tree again, which renumbers the refs the bot holds ([Browser: the driver](../architecture/browser.md#the-driver)).
- **Reading a box's state before the click** adds a read of at most 250 ms to a click on a box, a switch or a radio.

## Rejected

- **A frame around the element, or a tint over it.** It covers the site's own focus ring and colors, and reads as an overlay of the app on the page.
- **A banner or a band saying what the bot does.** It stays on screen for the whole task. The conversation already keeps what the bot did, step by step.
- **The label on all the time, with the bot's name.** Who the pointer is follows from its color. The name stays on hover, where it was.
