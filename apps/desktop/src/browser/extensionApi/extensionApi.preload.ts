// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalConsole:off -- the extension's own page, outside any Effect program: its console is where Chrome reports its errors too.
import { contextBridge, ipcRenderer } from "electron";
import {
  EXTENSION_CALL,
  EXTENSION_EVENT,
  EXTENSION_LISTEN,
  NATIVE_EVENT,
  NATIVE_POST,
} from "./wire.ts";
import { installStorageAreas } from "./storage.ts";
import { installExtensionApis, type WorldBridge } from "./world.ts";

// The preload of every frame and service worker of the shared tabs' session
// (decision 0178), registered by `runtime.ts`. In an extension's own page or
// worker it gives the main world the `chrome.*` APIs Electron leaves out
// (`world.ts`), with the bridge to the main process as the function's
// argument, and the storage areas it lacks (`storage.ts`) before them; a
// site's page or worker gets nothing. Who is calling is never
// taken from here: the main process reads it from the sender.

const relay = (channel: string, deliver: (...args: ReadonlyArray<unknown>) => void): void => {
  ipcRenderer.on(channel, (_event, ...args: ReadonlyArray<unknown>) => deliver(...args));
};

const bridge: WorldBridge = {
  call: (name, args, gesture) => ipcRenderer.invoke(EXTENSION_CALL, name, [...args], gesture),
  listen: (name, listening) => ipcRenderer.send(EXTENSION_LISTEN, name, listening),
  onEvent: (deliver) =>
    relay(EXTENSION_EVENT, (name, args, gesture) => {
      if (typeof name === "string" && Array.isArray(args)) deliver(name, args, gesture === true);
    }),
  nativePost: (port, message) => ipcRenderer.send(NATIVE_POST, port, message),
  onNative: (deliver) =>
    relay(NATIVE_EVENT, (port, message, error) => {
      if (typeof port !== "string") return;
      deliver(
        port,
        typeof message === "string" ? message : null,
        typeof error === "string" ? error : null,
      );
    }),
};

// A frame of a site needs none of it; a worker's own address is checked in its main world,
// where the worker's `location` is.
const inFrame = typeof globalThis.document === "object";
if (!inFrame || globalThis.location.protocol === "chrome-extension:") {
  try {
    // First: `world.ts` freezes `chrome` once its APIs are there.
    contextBridge.executeInMainWorld({ func: installStorageAreas });
    contextBridge.executeInMainWorld({ func: installExtensionApis, args: [bridge] });
  } catch (cause) {
    console.error("The extension's APIs could not be added", cause);
  }
}
