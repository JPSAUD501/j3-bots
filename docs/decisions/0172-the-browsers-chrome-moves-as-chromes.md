# 0172: The browser's chrome moves as Chrome's

**Status:** Accepted for 0.26. Amends the motion of [0052](0052-motion-follows-palco.md) for the browser's chrome alone: the desktop browser's windows, the browser over the web's window and the live view. The rest of the app keeps its springs.

## Context

[Decision 0052](0052-motion-follows-palco.md) gave the whole app one motion, quick and springy, and the browser took it as everything else did: its menus and bubbles popped in from smaller and overshot, a round button sank to 0.88 under a press and sprang back, the background of the tab in front slid from tab to tab, a thin bar crept along the address while a page loaded, and a tab's preview rose in after half a second. In the app this is character. In a browser it is not what the hands expect: people use Chrome all day, and its chrome only fades. The owner asked for J3 Browser's chrome to move as desktop Chrome's does.

## Decision

**The browser's chrome moves as desktop Chrome's: Chrome's times on Chrome's curves, and nothing that scales, bounces or overshoots.** The [design language](../design/design-language.md#the-browsers-chrome) describes it, and its numbers are `browserMotion.ts` in the design tokens, each **Read** in Chromium at `ed8c3938660e`:

- **Curves.** `browser-out`, `cubic-bezier(1/3, 2/3, 2/3, 1)`, is Chromium's `EASE_OUT` (`1 - (1 - t)²`), `browser-in` its `EASE_IN`, and `browser-standard` its `FAST_OUT_SLOW_IN` (`ui/gfx/animation/tween.cc`).
- **Press and hover** are Chromium's ink drop (`ui/views/animation/ink_drop_impl.cc`, `flood_fill_ink_drop_ripple.cc`): the hover fill fades in and out over 250 ms, a press shows at once and fades over 300 ms once let go. The web draws it as the utility `ink`: the fill on `background-color`, the press as a veil of the foreground over it, on a registered custom property so it fades. Android's live view takes the system's own ripple.
- **Menus, lists and bubbles** open and close at once, as Chrome's do on Linux and Windows. The app's shared `Menu` and `Button` read a motion profile from React context (`MotionProfileContext`, `"browser"` under the browser's root), so a menu or a button inside the browser is a browser's and the same component elsewhere keeps its springs; the browser's own controls and popups share their looks in `controls.ts`.
- **Tabs** move as Chromium's tab container animates them (`TabContainer::AnimateViewTo`, `views::BoundsAnimator`): 200 ms on `EASE_OUT` to a new place or width, a new target setting off from where the tab is drawn. A tab opens from nothing and closes to nothing in width alone. A tab's hover fades in over 200 ms on `EASE_OUT` and out on `EASE_IN` (`GlowHoverController`). The tab in front's background is drawn under it: it never slides. A dragged tab casts no shadow.
- **A tab's icon** carries Chromium's throbber (`ui/gfx/paint_throbber.cc`, `TabIcon`): one accent arc, 2 px, turning once every 1568 ms while its sweep runs between 5° and 270° every 667 ms. While the site has not answered, the arc is alone; the desktop reads that from Electron's `isWaitingForResponse` (`waiting` on `DesktopBrowserTab`). Once it has, the site's own icon shows inside it, smaller and clipped to a circle, and grows back to its size over 250 ms on `EASE_IN` as the load ends. The address loses its loading bar: the tab says it.
- **The hover card** times itself as Chrome's (`TabHoverCardController`): the first waits from 300 ms with the tabs at their narrowest to 800 ms at their widest, and 500 ms more at their full width, fades in over 200 ms and out over 150 ms, comes at once within 300 ms of the last going, and slides from tab to tab in 200 ms.
- **Reduced motion** puts every tab, the card and the icon where they go at once and stands the arc still; hover and press fills still change, without fading.
- **The bots' presence stays the app's.** A bot's pointer and its face on a tab's icon are the bots on the page, not the browser's chrome, and keep 0052's motion.

## Costs

- **Two motions to keep.** A primitive shared by the app and the browser has to honour the profile, and a new one has to be told. The profile defaults to the app's, so a component that forgets it moves as the app does inside the browser, which a review catches by eye and no test does.
- **Chrome's numbers move.** They are read at one Chromium commit. Chrome changed its throbber in 2024 (the separate grey waiting animation was removed in `4fab122602`), and will change again; the tokens name where each number came from, to read again.
- **The throbber is drawn by script.** Its sweep is not a CSS animation, so each loading tab costs a path written each frame on the page's one frame loop, which stops when nothing loads.

## Rejected

**Softening the springs in the browser.** Less overshoot still reads as an app: what the owner asked for is the browser people already know, and its motion is not a spring.

**Keeping the loading bar beside the throbber.** Two marks for one load, and Chrome has none in its address.

**A grey arc turning the other way while the site has not answered,** as Chrome drew until 2024. Chrome has dropped it for the one arc alone, and J3 Browser follows the Chrome people have now.

**Hiding a tab's × until the pointer is on it.** Chrome shows it on every tab wide enough for it, the tab in front or not.
