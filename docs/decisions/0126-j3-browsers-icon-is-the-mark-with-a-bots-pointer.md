# 0126: J3 Browser's icon is the mark with a bot's pointer over it

**Status:** Accepted for 0.19. Builds on [0076](0076-the-brand-mark-is-j3-with-a-bots-light.md), whose mark it keeps.

## Context

Since 0.18, the desktop app's browser can be started from the system in its own window, as J3 Browser: a Start menu entry, a jump list task and a taskbar place of its own on Windows, and an action of the deb's desktop entry on Linux. It used J3 Bots' icon everywhere, so with both pinned the taskbar showed two identical buttons. J3 Browser needed an icon of its own that is plainly a sibling of J3 Bots' and plainly the browser at a glance.

Four directions were drawn with the repository's own rasterizer and shown at 16, 24, 32, 48 and 256 px, on a light and a dark Windows taskbar, in a Start menu, a macOS dock and a Linux app grid:

- **A:** the plate drawn as a window with two tabs;
- **B:** the mark with a bot's pointer over it;
- **C:** a round plate that becomes a globe from 48 px;
- **D:** the mark in the light theme's colors.

The page recommended C, and found that B, as first drawn, failed at 16 px: the arrow cut into the 3, and the letters were squeezed. The owner chose **B**, on condition that its small drawings be made right.

## Decision

**J3 Browser's icon is J3 Bots' mark on the same plate with a bot's pointer over it. The pointer is the rounded arrow every bot drives a page with, in the light's iris, standing in the plate's lower right. A cut in the plate's paint keeps it apart from the letters. It is the icon of every place the system shows J3 Browser: Windows' Start menu entry, taskbar pin, jump list and window, and on Linux the deb's desktop action and the window.**

- **Why this mark.** The pointer is J3's own: what the operator sees on a page while a bot browses. So the icon says what J3 Browser is, the browser the operator's bots use beside them, without borrowing a globe or a window that any browser could use. The plate, the letters, the light and the glow are J3 Bots', so the two read as one family.
- **One drawing per small size, made for its pixels.** `browserIconArt` in `appIconArt.ts` has a drawing for 16, 24, 32, 48 and 64 px and up, as the mark has.
  - Each drawing places the arrow as far into the corner as it goes with its edge inside the plate. The cut takes away only the letters under it, never the plate. The letters move up and to the left only as far as the arrow needs, at the largest size that keeps them clear of its cut.
  - At 16 px the letters are 0.86 of J3 Bots' 16 px drawing. The arrow is one of its own, in whole pixels, 4 wide and 5 tall, with no white edge, which at that size would leave almost no color. The rounded arrow drawn that small blurred into a triangle that read as a play button.
  - At 24 px the letters are J3 Bots' own size, with no white edge.
  - From 32 px up, the letters are J3 Bots' size and the arrow has its white edge.
  - A test holds every drawing to this: no letter loses a pixel to the arrow or its cut, and nothing is drawn past the plate's edge.
- **The mark's art grows two things, as data.** A drawing can move the letters sideways as well as down (`across`), and can carry a pointer: its tip, its size, its white edge, its cut, and for 16 px an outline of its own. J3 Bots' own drawings carry no pointer and move nothing sideways, so its icons are byte for byte what they were.
- **Files, not code, for Windows.** Windows reads a Start menu entry's, a pin's and a jump list task's icon by path, from outside the app. So `generate` writes `browser.ico` with each size Windows draws, and electron-builder puts it among the app's resources. The deb gets `browser.png` among its resources for its action's `Icon`. On Linux the window draws its icon as J3 Bots' does.

## Costs

- **The smallest drawing is the busiest.** At 16 px the letters give up a seventh of their size to the arrow, and the arrow is twenty-odd pixels of iris. It reads as a pointer by its shape, not by its detail. J3 Bots' 16 px drawing stays the clearer of the two.
- **No icon where the system has no place for one.** On a Mac, J3 Browser is an item of J3 Bots' dock menu. On Linux, whether an action's icon shows depends on the desktop's menu. An AppImage has no desktop entry at all.
- **Not seen on Windows yet.** That the Start menu, the taskbar's pin and the jump list show the icon file they are given is assumed, not tried here.

## Rejected

- **C, a round plate that becomes a globe.** The page's recommendation. Its outline tells the two apart at every size without shrinking the letters, but a globe could be any browser's, and below 48 px it says only "the round one".
- **A, a window with two tabs.** It reads as a browser from 32 px up. At 16 px the tabs are a band of a few pixels, and the letters lose a fifth of their size to the strip.
- **D, the mark in light colors.** The clearest contrast on a dark taskbar. But it says nothing about browsing, and it gives up the near-black chrome decision 0076 made the mark. On a light taskbar it also needs a hairline to keep its edge.
- **B as first drawn.** One placement scaled across every size. At 16 px the arrow cut through the 3.
