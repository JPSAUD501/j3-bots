// SPDX-License-Identifier: AGPL-3.0-or-later

interface ImportMetaEnv {
  /**
   * Development only: the origin of a J3 Bots server. The dev server then
   * proxies the API, the socket and attachments to it, and the app runs on it
   * instead of the sample team.
   */
  readonly VITE_J3_SERVER?: string;
  /** The release this build is of (vite.config.ts). */
  readonly J3_VERSION: string;
}

/** One window's sentences in one language (i18n/plugin.ts): `virtual:j3-bots/messages/<window>/<language>`. */
declare module "virtual:j3-bots/messages/*" {
  const messages: import("@j3-bots/i18n").Messages;
  export default messages;
  /** The sentences only the code the window loads later can show. */
  export const later: () => Promise<{ readonly default: import("@j3-bots/i18n").Messages }>;
}
