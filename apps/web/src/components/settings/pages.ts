// SPDX-License-Identifier: AGPL-3.0-or-later
// Settings' pages and a bot's, which are fetched together once the app is up. A chunk for each
// would split the code every window shares into more pieces, which weigh more in the first load.
export { BotSettings } from "../BotSettings";
export { SettingsPanel } from "./SettingsPanel";
