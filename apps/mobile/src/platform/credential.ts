// SPDX-License-Identifier: AGPL-3.0-or-later
import * as SecureStore from "expo-secure-store";
import type { SecureValue } from "./storage.ts";

const CREDENTIAL_KEY = "device-credential";

/**
 * Readable after the device is first unlocked, so a notification can be
 * handled in the background, and never restored to another device from a
 * backup: a device token is this device's alone.
 */
const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/** The device credential in the keychain (iOS) or the keystore (Android). */
export const secureCredential: SecureValue = {
  get: () => SecureStore.getItemAsync(CREDENTIAL_KEY, SECURE_OPTIONS),
  set: (value) => SecureStore.setItemAsync(CREDENTIAL_KEY, value, SECURE_OPTIONS),
  remove: () => SecureStore.deleteItemAsync(CREDENTIAL_KEY, SECURE_OPTIONS),
};
