// SPDX-License-Identifier: AGPL-3.0-or-later
export {
  type CdpRelayConnection,
  type CdpRelayTarget,
  createCdpRelayConnection,
  RELAY_PAGE_ONLY,
} from "./cdpRelay.ts";
export { addressOf } from "./driver/address.ts";
export {
  type DriverPage,
  type LeavingCheck,
  makeDriverPage,
  opensNewTab,
  type PointerDrawing,
  type PointerReporter,
} from "./driver/DriverPage.ts";
export { hostErrorOf } from "./driver/errors.ts";
export {
  type PageCommand,
  type PageListener,
  type PageReach,
  sessionReach,
} from "./driver/pageReach.ts";
export { type HelloEvents, helloEvents } from "./helloEvents.ts";
export { withoutBoxes, withoutFrameBoxes } from "./driver/frameBoxes.ts";
export {
  asksForPassword,
  fillNewPassword,
  fillSignIn,
  newPasswordLength,
  watchSignIns,
} from "./driver/pageScripts.ts";
export { formFillResultOf, pageValues } from "./driver/formFill.ts";
export {
  type AddressPart,
  addressPartOf,
  cardFrameDeclaration,
  type CardPart,
  cardPartOf,
  fillCardFrameDeclaration,
  fillFormDeclaration,
  type PageAddress,
  type PageCard,
  watchFormsSource,
} from "./driver/formScripts.ts";
export { withoutDataPayload } from "./driver/redact.ts";
export type { OwnViewport } from "./driver/emulation.ts";
export { fetchIconFile, type IconFetch, type IconNetwork, makeIconFetch } from "./iconFetch.ts";
export {
  drawIconScript,
  ICON_TIMEOUT_MS,
  type IconFile,
  iconOrigin,
  makeSiteIcons,
  MAX_ICON_FILE_BYTES,
  pageIconsOf,
  pageIconsScript,
  type SiteIcons,
} from "./icons.ts";
export { type DatabaseDump, readDatabases, replaceDatabases } from "./indexedDb.ts";
export {
  type BrowserHostRpc,
  DRIVER_CAPABILITIES,
  driverTabCalls,
  type PageHost,
  type PageHostClient,
  type PageHostPayload,
  type PageHostTabCalls,
  pageHostHandlers,
  remotePageHost,
} from "./PageHost.ts";
export {
  type LinkHost,
  type LinkHostClient,
  linkHostHandlers,
  remoteLinkHost,
} from "./LinkHost.ts";
export { type CdpCookieParam, cdpParamOf, cdpRemovalOf, cookieOfCdp } from "./cookies.ts";
export { type ProfileSignIns, ProfileUnreadable, readProfileSignIns } from "./profile.ts";
export {
  HOST_SOCKET_PING,
  HOST_SOCKET_SILENCE,
  type HostSocketEnd,
  linkHostOnSocket,
  pageHostOnSocket,
  serveHostOnSocket,
  serveLinkOnSocket,
} from "./hostSocket.ts";
export { inPrivateNetwork, securedAddress } from "./secured.ts";
export { registrableSiteOf, siteOfHost } from "./sites.ts";
export { UnzipFailed, unzip } from "./unzip.ts";
