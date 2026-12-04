// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import type { ReceivedUpdateStatus } from "@j3-bots/contracts";
import type { Feature, ReleaseNotes, ReleaseNumber } from "@j3-bots/i18n/release-notes";
import { Cell } from "../Store.ts";
import type { ServerUpdateView } from "../update/ServerUpdate.ts";
import { makeWhatsNew, releaseName, type WhatsNewSeen, whatsNewStore } from "./WhatsNew.ts";

const words = { en: "Sample", "pt-BR": "Exemplo" };
const feature: Feature = { title: words, body: [words] };
const release = (version: ReleaseNumber): ReleaseNotes => ({
  version,
  summary: words,
  highlights: [{ text: words, feature }],
  areas: [{ title: words, features: [feature] }],
  updating: [{ text: words }],
  limits: [{ text: words }],
});
const catalog = [release("0.14.0"), release("0.16.0"), release("0.15.0")];
const versions = catalog.map(({ version }) => version);

const running = (version: string): ServerUpdateView => {
  const status: ReceivedUpdateStatus = {
    api: 1,
    current: { version, channel: "stable" },
    channel: "stable",
    available: null,
    waitingForStable: false,
    refused: null,
    lastCheck: null,
    automatic: false,
    canUpdate: { _tag: "able" },
    state: { _tag: "idle" },
    run: null,
    lastResult: null,
  };
  return { _tag: "status", status };
};

/** What's new over a server's updates and a device's storage, both fakes. */
const harness = (
  kept: string | null = null,
  load: () => Promise<ReadonlyArray<ReleaseNotes>> = () => Promise.resolve(catalog),
) => {
  const server = new Cell<ServerUpdateView>({ _tag: "unread" });
  const quiet = new Cell(false);
  const storage = { value: kept };
  const whatsNew = makeWhatsNew({
    server,
    versions,
    load,
    quiet,
    store: whatsNewStore({
      get: () => storage.value,
      set: (value) => {
        storage.value = value;
      },
    }),
  });
  const shown = () => whatsNew.view.get().versions;
  const notes = () => whatsNew.view.get().notes;
  const view = () => whatsNew.view.get();
  return { server, quiet, storage, whatsNew, shown, notes, view, mark: () => view().mark };
};

const seen = (value: WhatsNewSeen) => JSON.stringify(value);
/** A device that used J3 Bots before, with the server it saw and the release it opened. */
const before = (server: string, opened: ReleaseNumber | null) =>
  seen({ server, opened, openAfterUpdate: true });

describe("What's new", () => {
  it("shows the releases up to the server's, newest first, and marks those after the one opened", () => {
    const { server, shown, mark } = harness(before("0.14.0", "0.14.0"));
    assert.deepStrictEqual(shown(), ["0.14.0"]);
    assert.isNull(mark());
    server.set(running("0.15.0"));
    assert.deepStrictEqual(shown(), ["0.15.0", "0.14.0"]);
    assert.strictEqual(mark(), "0.15.0");
  });

  it("opens by itself once after an update, on every release skipped, and not again", () => {
    const { server, whatsNew, view } = harness(before("0.14.0", "0.14.0"));
    server.set(running("0.16.0"));
    assert.isTrue(view().opensItself);
    whatsNew.open();
    assert.deepStrictEqual(view().fresh, ["0.16.0", "0.15.0"]);
    assert.isFalse(view().opensItself);
    assert.isNull(view().mark);
    // A patch with nothing new of its own leaves it opened.
    server.set(running("0.16.1"));
    assert.isFalse(view().opensItself);
  });

  it("leaves the update that came by itself to its quiet mark, and opens once updates ask again", () => {
    const { server, quiet, view } = harness(before("0.14.0", "0.14.0"));
    quiet.set(true);
    server.set(running("0.16.0"));
    assert.isFalse(view().opensItself);
    assert.strictEqual(view().mark, "0.16.0");
    quiet.set(false);
    assert.isTrue(view().opensItself);
  });

  it("opens on the newest release alone when nothing is new", () => {
    const { server, whatsNew, view } = harness(before("0.16.0", "0.16.0"));
    server.set(running("0.16.0"));
    whatsNew.open();
    assert.deepStrictEqual(view().fresh, ["0.16.0"]);
  });

  it("keeps the mark but doesn't open by itself once the person turned that off", () => {
    const { server, whatsNew, view, storage } = harness(before("0.14.0", "0.14.0"));
    whatsNew.setOpenAfterUpdate(false);
    server.set(running("0.15.0"));
    assert.strictEqual(view().mark, "0.15.0");
    assert.isFalse(view().opensItself);
    assert.isFalse(harness(storage.value).view().openAfterUpdate);
  });

  it("takes what the server runs as seen on a device that kept nothing", () => {
    const { server, view, storage } = harness();
    server.set(running("0.16.0"));
    assert.deepStrictEqual(view().versions, ["0.16.0", "0.15.0", "0.14.0"]);
    assert.isNull(view().mark);
    assert.isFalse(view().opensItself);
    // Its next update is news to it.
    const again = harness(storage.value);
    again.server.set(running("0.17.0"));
    assert.deepStrictEqual(again.shown(), ["0.16.0", "0.15.0", "0.14.0"]);
    assert.isNull(again.mark());
  });

  it("opens on a device from before this setting, which never opened it, with every release", () => {
    const { server, whatsNew, view } = harness(JSON.stringify({ server: "0.14.0", opened: null }));
    server.set(running("0.15.0"));
    assert.isTrue(view().opensItself);
    whatsNew.open();
    assert.deepStrictEqual(view().fresh, ["0.15.0", "0.14.0"]);
  });

  it("opens again on every skipped release, as a screen that opens it twice does", () => {
    const { server, whatsNew, view } = harness(before("0.14.0", "0.14.0"));
    server.set(running("0.16.0"));
    whatsNew.open();
    whatsNew.open();
    assert.deepStrictEqual(view().fresh, ["0.16.0", "0.15.0"]);
  });

  it("keeps what another window wrote since, such as turning the opening off", () => {
    const { server, storage, whatsNew, view } = harness(before("0.14.0", "0.14.0"));
    server.set(running("0.14.0"));
    storage.value = seen({ server: "0.14.0", opened: "0.14.0", openAfterUpdate: false });
    server.set(running("0.15.0"));
    assert.isFalse(view().opensItself);
    whatsNew.open();
    assert.isFalse(view().openAfterUpdate);
  });

  it("loads the notes once something is new, in the order it shows them", async () => {
    const { server, notes } = harness(before("0.14.0", "0.14.0"));
    assert.deepStrictEqual(notes(), { _tag: "waiting" });
    server.set(running("0.15.0"));
    await Promise.resolve();
    const now = notes();
    assert.deepStrictEqual(now._tag === "read" ? now.releases.map(({ version }) => version) : now, [
      "0.15.0",
      "0.14.0",
    ]);
  });

  it("loads them on opening when nothing is new, and tries again on opening after a failure", async () => {
    let fail = true;
    let loads = 0;
    const { server, whatsNew, notes } = harness(before("0.14.0", "0.14.0"), () => {
      loads += 1;
      return fail ? Promise.reject(new Error("offline")) : Promise.resolve(catalog);
    });
    server.set(running("0.14.0"));
    await Promise.resolve();
    assert.strictEqual(loads, 0);
    whatsNew.open();
    await Promise.resolve();
    assert.deepStrictEqual(notes(), { _tag: "unread" });
    fail = false;
    whatsNew.open();
    await Promise.resolve();
    assert.strictEqual(loads, 2);
    assert.strictEqual(notes()._tag, "read");
  });

  it("reads a release candidate or a nightly as the release it leads to", () => {
    const { server, shown, mark } = harness(before("0.14.0", "0.14.0"));
    server.set(running("0.16.0-rc.1"));
    assert.deepStrictEqual(shown(), ["0.16.0", "0.15.0", "0.14.0"]);
    assert.strictEqual(mark(), "0.16.0");
    server.set(running("0.15.1-nightly.20261127.3"));
    assert.deepStrictEqual(shown(), ["0.15.0", "0.14.0"]);
  });

  it("shows nothing for a server older than every release with notes", () => {
    const { server, shown, mark } = harness(before("0.13.0", null));
    server.set(running("0.13.0"));
    assert.deepStrictEqual(shown(), []);
    assert.isNull(mark());
  });

  it("keeps the server it last saw and what was opened across launches", () => {
    const first = harness(before("0.14.0", "0.14.0"));
    first.server.set(running("0.15.0"));
    first.whatsNew.open();
    const again = harness(first.storage.value);
    // Before this launch has read the server, it shows what it saw last.
    assert.deepStrictEqual(again.shown(), ["0.15.0", "0.14.0"]);
    assert.isNull(again.mark());
    // The server updated while the app was closed.
    again.server.set(running("0.16.0"));
    assert.strictEqual(again.mark(), "0.16.0");
  });

  it("reads what the device kept that it cannot decode as a new device", () => {
    const { server, shown, mark } = harness("not json");
    assert.deepStrictEqual(shown(), []);
    server.set(running("0.15.0"));
    assert.isNull(mark());
  });

  it("names a release by its minor version unless it is a patch", () => {
    assert.strictEqual(releaseName("0.14.0"), "0.14");
    assert.strictEqual(releaseName("0.14.1"), "0.14.1");
    assert.strictEqual(releaseName("1.0.0"), "1.0");
  });
});
