// SPDX-License-Identifier: AGPL-3.0-or-later

// What the Mini App shows besides its panel, loaded together when first
// wanted. They draw the app's own cards, visuals, connector apps and browser,
// and each import of its own would split the chunks the other windows start
// from around it: one import grows their first load by 2 KiB less.
export { MiniAppBrowser } from "./MiniAppBrowser";
export { MiniAppShown } from "./MiniAppShown";
export { WaitingCard } from "./WaitingCard";
