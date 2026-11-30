// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, describe, it } from "@effect/vitest";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { AppPairingLink } from "./appPairingLink.ts";
import { PairingCode } from "./device.ts";
import { ServerOrigin } from "./link.ts";

const origin = Schema.decodeSync(ServerOrigin);
const code = PairingCode.make("7KQ2M9XH4D");

describe("an app's pairing link", () => {
  const server = origin("http://192.0.2.10:3737");
  const release = AppPairingLink("j3bots");

  it("names the server in its query and carries the code as its fragment, there and back", () => {
    const link = Schema.encodeSync(release)({ server, code });
    assert.strictEqual(link, `j3bots://pair?server=http%3A%2F%2F192.0.2.10%3A3737#${code}`);
    assert.deepStrictEqual(Schema.decodeSync(release)(link), { server, code });
  });

  it("reads a code as it is typed, and a server written with a trailing slash", () => {
    assert.deepStrictEqual(
      Schema.decodeSync(release)("j3bots://pair?server=http://192.0.2.10:3737/#7kq2-m9xh-4d"),
      { server, code },
    );
  });

  it("is read only by the build whose scheme it is in", () => {
    const development = Schema.encodeSync(AppPairingLink("j3bots-dev"))({ server, code });
    assert.isTrue(Exit.isFailure(Schema.decodeExit(release)(development)));
  });

  it("refuses a server that is not an address an app takes", () => {
    for (const named of ["ftp://192.0.2.10", "http://192.0.2.10:3737/api", "192.0.2.10:3737"]) {
      const link = `j3bots://pair?${new URLSearchParams({ server: named })}#${code}`;
      assert.isTrue(Exit.isFailure(Schema.decodeExit(release)(link)), named);
    }
  });
});
