// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import type { ReceivedUpdateStatus, UpdateChannel } from "@j3-bots/contracts";
import { Cell } from "../Store.ts";
import { followCurrentServer, followServerChannel } from "./channel.ts";
import type { ServerUpdateView } from "./ServerUpdate.ts";

const statusOn = (channel: ReceivedUpdateStatus["channel"]): ServerUpdateView => ({
  _tag: "status",
  status: {
    api: 1,
    current: { version: "0.17.0", channel: "stable" },
    channel,
    available: null,
    waitingForStable: false,
    refused: null,
    lastCheck: null,
    automatic: false,
    canUpdate: { _tag: "able" },
    state: { _tag: "idle" },
    run: null,
    lastResult: null,
  },
});

/** An app whose channel holds what it was last set to, and records each request. */
const appOn = (initial: UpdateChannel | null) => {
  const channel = new Cell<UpdateChannel | null>(initial);
  const asked: Array<UpdateChannel> = [];
  return {
    channel,
    asked,
    setChannel: (next: UpdateChannel) => {
      asked.push(next);
      channel.set(next);
    },
  };
};

describe("followServerChannel", () => {
  it("moves an app on another channel to the server's at once", () => {
    const server = new Cell<ServerUpdateView>(statusOn("nightly"));
    const app = appOn("stable");
    followServerChannel(server, app);
    assert.deepStrictEqual(app.asked, ["nightly"]);
  });

  it("follows the server's channel as it changes, and asks nothing while they match", () => {
    const server = new Cell<ServerUpdateView>(statusOn("stable"));
    const app = appOn("stable");
    followServerChannel(server, app);
    assert.deepStrictEqual(app.asked, []);
    server.set(statusOn("nightly"));
    server.set(statusOn("nightly"));
    assert.deepStrictEqual(app.asked, ["nightly"]);
  });

  it("waits while the app cannot change its channel, then moves it", () => {
    const server = new Cell<ServerUpdateView>(statusOn("nightly"));
    const app = appOn(null);
    followServerChannel(server, app);
    assert.deepStrictEqual(app.asked, []);
    app.channel.set("stable");
    assert.deepStrictEqual(app.asked, ["nightly"]);
  });

  it("asks an app that did not take the move again only once its channel reads otherwise", () => {
    const server = new Cell<ServerUpdateView>(statusOn("nightly"));
    const channel = new Cell<UpdateChannel | null>("stable");
    const asked: Array<UpdateChannel> = [];
    // It answers without moving, as an app does that cannot change its channel now.
    const app = { channel, setChannel: (next: UpdateChannel) => void asked.push(next) };
    followServerChannel(server, app);
    server.set(statusOn("nightly"));
    assert.deepStrictEqual(asked, ["nightly"]);
    channel.set(null);
    channel.set("stable");
    assert.deepStrictEqual(asked, ["nightly", "nightly"]);
  });

  it("leaves the app's channel while the server has said none", () => {
    const server = new Cell<ServerUpdateView>({ _tag: "unread" });
    const app = appOn("nightly");
    followServerChannel(server, app);
    server.set({ _tag: "unreachable", last: null });
    server.set(statusOn("unknown"));
    assert.deepStrictEqual(app.asked, []);
  });

  it("stops following once stopped", () => {
    const server = new Cell<ServerUpdateView>(statusOn("stable"));
    const app = appOn("stable");
    const stop = followServerChannel(server, app);
    stop();
    server.set(statusOn("nightly"));
    assert.deepStrictEqual(app.asked, []);
  });
});

describe("followCurrentServer", () => {
  it("follows only the server the app speaks with now, never one it left", () => {
    const left = new Cell<ServerUpdateView>(statusOn("stable"));
    const next = new Cell<ServerUpdateView>(statusOn("nightly"));
    const current = new Cell<Cell<ServerUpdateView> | null>(left);
    const app = appOn("stable");
    followCurrentServer(current, app);
    current.set(next);
    // The server left still says stable: the app stays on the new one's.
    assert.deepStrictEqual(app.asked, ["nightly"]);
    assert.strictEqual(app.channel.get(), "nightly");
    left.set(statusOn("stable"));
    next.set(statusOn("stable"));
    assert.deepStrictEqual(app.asked, ["nightly", "stable"]);
  });

  it("follows none while the app speaks with no server", () => {
    const server = new Cell<ServerUpdateView>(statusOn("stable"));
    const current = new Cell<Cell<ServerUpdateView> | null>(server);
    const app = appOn("stable");
    followCurrentServer(current, app);
    current.set(null);
    server.set(statusOn("nightly"));
    assert.deepStrictEqual(app.asked, []);
  });
});
