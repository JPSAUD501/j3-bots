// SPDX-License-Identifier: AGPL-3.0-or-later
// Another browser's data and the system's web browser, as the desktop app
// answers them, decoded. Apart from `desktop.ts`, which every window loads,
// so only the main window, whose Settings and conversations use them,
// carries these schemas.
import type { HostedBridge } from "@j3-bots/desktop-bridge";
import {
  DefaultBrowserState,
  ImportPreview,
  type ImportRequest,
  ImportResult,
  ImportSignIns,
  ImportSource,
  type ImportSourceId,
} from "@j3-bots/desktop-bridge/browserImport";
import * as Schema from "effect/Schema";
import { ask, hostedBridge } from "./desktop";

/**
 * Bringing another browser's data into the app's browser, as Settings →
 * Browser asks: each call reads that browser's files only as it is made.
 */
export interface DesktopBrowserImport {
  /** The other browsers' profiles on this computer; none when the app gave no answer the page understands. */
  readonly sources: () => Promise<ReadonlyArray<ImportSource>>;
  /** What `source` holds; `null` when the app gave no answer the page understands. */
  readonly preview: (source: ImportSourceId) => Promise<ImportPreview | null>;
  /** Reads `source`'s sign-ins, which may have the system ask the person first. */
  readonly signIns: (source: ImportSourceId) => Promise<ImportSignIns | null>;
  readonly run: (request: ImportRequest) => Promise<ImportResult | null>;
}

/** The app as the system's web browser, and where conversations' links open. */
export interface DesktopDefaultBrowser {
  readonly state: () => Promise<DefaultBrowserState | null>;
  /** Asks the system to make the app its web browser, or opens where the person does; answers the state after it. */
  readonly make: () => Promise<DefaultBrowserState | null>;
  readonly setOpenLinks: (on: boolean) => Promise<DefaultBrowserState | null>;
}

const decodeSources = Schema.decodeUnknownOption(Schema.Array(ImportSource));
const decodePreview = Schema.decodeUnknownOption(ImportPreview);
const decodeImportSignIns = Schema.decodeUnknownOption(ImportSignIns);
const decodeImportResult = Schema.decodeUnknownOption(ImportResult);
const decodeDefaultBrowser = Schema.decodeUnknownOption(DefaultBrowserState);

const browserImportOf = (bridge: HostedBridge): DesktopBrowserImport => ({
  sources: () => ask(() => bridge.importSources(), decodeSources).then((answer) => answer ?? []),
  preview: (source) => ask(() => bridge.importPreview(source), decodePreview),
  signIns: (source) => ask(() => bridge.importSignIns(source), decodeImportSignIns),
  run: (request) => ask(() => bridge.importRun(request), decodeImportResult),
});

const defaultBrowserOf = (bridge: HostedBridge): DesktopDefaultBrowser => ({
  state: () => ask(() => bridge.defaultBrowser(), decodeDefaultBrowser),
  make: () => ask(() => bridge.makeDefaultBrowser(), decodeDefaultBrowser),
  setOpenLinks: (on) => ask(() => bridge.setOpenLinks(on), decodeDefaultBrowser),
});

/** Bringing another browser's data in, when this page runs in the desktop app. In a browser, `null`. */
export const desktopBrowserImport: DesktopBrowserImport | null =
  hostedBridge === null ? null : browserImportOf(hostedBridge);

/** The app as the system's web browser, when this page runs in it. In a browser, `null`. */
export const desktopDefaultBrowser: DesktopDefaultBrowser | null =
  hostedBridge === null ? null : defaultBrowserOf(hostedBridge);
