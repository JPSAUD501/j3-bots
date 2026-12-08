// SPDX-License-Identifier: AGPL-3.0-or-later

// The channels between an extension's pages and service worker, through the
// runtime's preload (`extensionApi.preload.ts`), and the main process
// (`router.ts`), which answers the `chrome.*` calls Electron leaves out
// (decision 0178). Shared by both sides, and nothing more: the main process
// decodes every value it is sent with a schema of its own.

/**
 * A call: `invoke(name, args, gesture)`, answered with an `Answer`.
 * `gesture`: made in a user gesture, as the extension's world saw it.
 */
export const EXTENSION_CALL = "j3-extension:call";
/** The first listener of an event in a context, or its last one gone: `send(name, listening)`. */
export const EXTENSION_LISTEN = "j3-extension:listen";
/**
 * An event for the context's listeners, from the main process: `(name,
 * args, gesture)`, `gesture` when the person's act raised it.
 */
export const EXTENSION_EVENT = "j3-extension:event";
/** To a native messaging host, through its port: `send(port, message)`, a message as JSON text, or `null` to disconnect. */
export const NATIVE_POST = "j3-extension:native-post";
/** From a native messaging host, to its port: `(port, message)`, a message as JSON text, or `null` once it is gone, with the reason. */
export const NATIVE_EVENT = "j3-extension:native-event";

/** What a call answers: its value, or Chrome's message for why it failed. */
export type Answer =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: string };
