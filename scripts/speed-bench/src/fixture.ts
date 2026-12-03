// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics nodeBuiltinImport:off -- a tool run by plain Node, outside any Effect program.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";

// The seeded home the benchmark runs against, kept between runs so that every
// run, before a change and after it, starts from the same data. `seed` makes
// it once; each `run` puts the seeded database back before it starts.

/** The checkout this tool belongs to. */
export const REPOSITORY = NodePath.resolve(import.meta.dirname, "..", "..", "..");

/** Where the fixture lives unless `--fixture` names another folder. */
export const DEFAULT_FIXTURE = NodePath.join(
  process.env["XDG_CACHE_HOME"] ?? NodePath.join(NodeOS.homedir(), ".cache"),
  "j3-bots-speed-bench",
);

export interface FixturePaths {
  readonly root: string;
  /** The server's home, `J3_HOME`. */
  readonly home: string;
  /** `HOME` for the server, so no harness of this machine's is found. */
  readonly user: string;
  /** Stand-ins for Claude Code, Codex and gh that fail, first on the server's PATH. */
  readonly commands: string;
  /** A browser profile paired with the seeded server, copied for every run. */
  readonly profile: string;
  /** The database as the seed left it, put back before every run. */
  readonly database: string;
  /** What the seed made: `Fixture`. */
  readonly description: string;
  readonly results: string;
}

export const fixturePaths = (root: string): FixturePaths => ({
  root,
  home: NodePath.join(root, "home"),
  user: NodePath.join(root, "user"),
  commands: NodePath.join(root, "commands"),
  profile: NodePath.join(root, "profile"),
  database: NodePath.join(root, "seeded.sqlite"),
  description: NodePath.join(root, "fixture.json"),
  results: NodePath.join(root, "results"),
});

/** A conversation or a room the flows open, by its roster row. */
export const Target = Schema.Struct({
  name: Schema.String,
  /** The roster row's `data-roster-row`: `bot:<id>` or `room:<id>`. */
  key: Schema.String,
  /** The entries it holds once seeded. */
  entries: Schema.Int,
});
export type Target = typeof Target.Type;

export const Fixture = Schema.Struct({
  version: Schema.Literal(1),
  /** The commit the fixture was seeded from. */
  commit: Schema.String,
  ports: Schema.Struct({ http: Schema.Int, tool: Schema.Int, engine: Schema.Int }),
  /**
   * The bench's own device token, paired before the database was kept, so it
   * holds in every run. A throwaway home's: it reaches nothing else.
   */
  token: Schema.String,
  bots: Schema.Int,
  rooms: Schema.Int,
  entries: Schema.Int,
  /** The bot with the longest history. */
  big: Target,
  /** A bot with a long history and larger entries. */
  second: Target,
  room: Target,
  /** Bots of every size, opened one after another. */
  switches: Schema.Array(Target),
  /** Every other bot and room, for the server's timings. */
  small: Target,
});
export type Fixture = typeof Fixture.Type;

const decodeFixture = Schema.decodeUnknownSync(Schema.fromJsonString(Fixture));
const encodeFixture = Schema.encodeSync(Schema.fromJsonString(Fixture));

export const readFixture = (paths: FixturePaths): Fixture => {
  if (!NodeFS.existsSync(paths.description))
    throw new Error(
      `No seeded fixture in ${paths.root}. Run \`pnpm speed-bench seed\` first (see docs/operations/performance.md).`,
    );
  return decodeFixture(NodeFS.readFileSync(paths.description, "utf8"));
};

export const writeFixture = (paths: FixturePaths, fixture: Fixture) =>
  NodeFS.writeFileSync(paths.description, `${encodeFixture(fixture)}\n`);

/** The id a roster key names, without its kind. */
export const idOf = (target: Target) => target.key.slice(target.key.indexOf(":") + 1);

/** The RPC target a roster key names. */
export const entryTarget = (target: Target) =>
  target.key.startsWith("room:")
    ? ({ _tag: "room", roomId: idOf(target) } as const)
    : ({ _tag: "conversation", botId: idOf(target) } as const);
