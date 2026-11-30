// SPDX-License-Identifier: AGPL-3.0-or-later
export * as FakeBotApi from "./FakeBotApi.ts";
export type { FakeCall, FakeMessage, FakeQueryPlace, FakeRefusal, FakeUser } from "./FakeBotApi.ts";
export { makeWebAppSigner, type WebAppSigner } from "./webApp.ts";
