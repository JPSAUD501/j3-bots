# 0190: The app icon is a pair of bots arriving, and J3 Browser's is a window they peek into

**Status:** Accepted for 0.28. Supersedes [0076](0076-the-brand-mark-is-j3-with-a-bots-light.md) and [0126](0126-j3-browsers-icon-is-the-mark-with-a-bots-pointer.md).

## Context

Until now every platform's icon was "j3" as a white lettermark on the chrome's near-black, the dot of the j a bot's status light ([0076](0076-the-brand-mark-is-j3-with-a-bots-light.md)). J3 Browser's was the same mark with a bot's pointer over it ([0126](0126-j3-browsers-icon-is-the-mark-with-a-bots-pointer.md)).

0076 named its cost: the mark has no face. To someone non-technical, two white characters on black say "developer tool", and the icon showed nothing of the bots the app is built around. Since then the bots have grown faces and personality: a smile under the eye, moods, a temperament ([0189](0189-a-bots-face-carries-its-temperament-its-mood-and-its-work.md)). They are what the product is, and the icon left them out. J3 Browser's pointer was hard to tell from the mark below 32 px, and on a taskbar the two icons were two dark squares.

The owner had directions drawn for both icons, in a macOS dock, on light and dark taskbars and at each small size. For J3 Bots they chose **D2, the pair arriving**. For J3 Browser they chose **N1, the window**.

## Decision

**J3 Bots' icon is two bots arriving from the bottom edge of the chrome's near-black plate, which cuts their bodies. Behind and on the left is a mint bean; in front and on the right is a larger iris dome. They look at each other, each with its antenna's light on and a small glad smile under its eye. J3 Browser's icon is a white browser window on the same plate: a tinted bar with an address and a dot in the iris, and the same pair peeking up from the bottom of the page and looking up at it.**

- **Why the pair.** Two bots say "team", which is what J3 Bots gives the person. They are drawn with the avatars' own geometry: the bodies of `avatarShapes`, and the eye, pupil, glint, smile and antenna of `avatarFrame`, in the colors of `botPalette`. So the icon previews the characters the person meets in the app, and it changes when they change. The plate stays the chrome's near-black, and the bots' colors are all the icon's color, as 0076 kept the chrome's color for what a bot is.
- **Why the window.** In a taskbar, J3 Bots reads as a dark square and J3 Browser as a white window. Their outlines and values differ at every size, which a mark with a small extra never managed at 16 px. The pair at the bottom of the page keeps them one family, and says that this is the browser the person's bots use beside them.
- **One drawing per small size, made for its pixels.** `packages/design-tokens/src/appIconArt.ts` and `browserIconArt.ts` hold a drawing for 16, 24, 32, 48, and 64 px and up. Each places both eyes, sizes them and decides what the face keeps:
  - From 64 px up the faces are the avatars' own, with glints and smiles, and each light glows on the plate.
  - At 48 px there is no glow.
  - At 32 and 24 px the eyes are drawn larger and the glints go. At 24 px the smiles go too, which would be two dark px under each eye.
  - At 16 px each eye is a white lens of 4 or 5 px with a 2 px pupil, turned to the other bot on whole px, and each antenna is its light alone, 2 px over the head with a px of plate between them.
  - J3 Browser's 16 px window is the plate less a px all round, with a 4 px bar and a 2 px dot. Its pair are two faces looking up, without antennas.
  - Tests hold each size to what it must show. Both faces stay visible, the plate's bottom edge cuts both bodies, the pair adds nothing past the plate's outline, J3 Browser reads light where J3 Bots reads dark, and nothing of the pair spills out of the window.
- **What the pair keeps in each place.**
  - **The tray.** The pair alone on the system's tray, in its theme. While something waits on the operator, both bots turn to look out at them and both lights take the waiting color, grown and set in a clear band. This keeps 0076's meaning: the light changes, in size and shape as well as color, when the operator is wanted.
  - **Android's adaptive icon.** The faces and lights stay in the 66 dp circle every mask shows. The bodies run to the bottom of the 108 dp layer, so circle, squircle and teardrop masks alike cut them at their bottom edge. The web's maskable icon is drawn the same way.
  - **Silhouettes.** The themed icon, iOS's tinted icon and the notification icon are the pair in white. Their lenses and smiles are cut out, so each face shows as a ring with its pupil, and a clear band parts the two bots.
  - **The splash screen** is the icon on its plate. The plate's edge is what the pair comes in over, so the bots alone would stand on nothing.
- **The rasterizer.** It gained a clip, which keeps only what a shape covers, and the clearing of a stroke. Both are typed and tested. The pair is clipped by the window, and everything is clipped once by the plate's rounded outline, so the edges are drawn as designed rather than flattened.
- **A notification about a bot** still shows that bot's avatar, since it says who wrote. The pair stands in where there is no avatar.

## Costs

- **Busier than a lettermark.** Two bodies, two eyes and two lights take more than two strokes and a dot. At 16 px the faces are a handful of px, and they read by their shape and color more than by detail.
- **No name in it.** The lettermark said "j3"; the pair does not. The app's name stands beside its icon in a dock, a launcher and a tab, and the faces are what the person is meant to remember.
- **The pair is fixed.** The icon shows a mint bean and an iris dome, while a person's bots take any shape and color. The pair stands for bots in general, not for the person's own.
- **A splash on a dark tile.** On the light theme's canvas, Android's splash screen shows a dark plate rather than a mark on the canvas.
- **Not seen on every system.** The icons were checked on rendered sheets: a dock, light and dark taskbars, launcher masks, a themed icon, a status bar, trays and a tab. A real Windows taskbar, a tray on each desktop and an Android device have not shown them yet (**Assumed**).

## Rejected

- **Keeping the lettermark.** It holds up at 16 px, but it hides the product's characters, and it reads as a developer tool to the people J3 Bots is for.
- **D, the pair standing whole.** The same two bots, smaller and on their feet in the middle of the plate. Their faces came out smaller, and at 16 px each eye was a px or two.
- **D3, the pair on a light plate.** It reads as a consumer app and matches the light theme. But it fades into a white window or a light wallpaper without a hairline, and it gives up the chrome's near-black.
- **N2, the bots as pointers.** It is the most distinct from J3 Bots and clear at 16 px, but two arrows with eyes are a new character the app never shows.
- **N3, the pair on an orange plate.** Only the plate's color tells it from J3 Bots: a color alone, the same shapes.
- **N4, the window on a blue plate.** It is the most like a browser, but a second plate color breaks the family for no gain over N1's contrast.
- **Flattening the art to fit the rasterizer.** Drawing the clipped bodies as precut paths, or the glow as rings of flat color, would only approximate what is drawn. A clip in the rasterizer draws it as designed.
