// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Path from "effect/Path";

/**
 * What the home holds, by name (see `docs/architecture/server.md#data`):
 * everything the server and the engine write there, and nothing else.
 * Everything but `web` is private.
 */
export const HOME_ENTRIES = {
  config: "config.json",
  database: "j3.sqlite",
  /** SQLite's write-ahead log and its index, beside the database in WAL mode. */
  databaseLog: "j3.sqlite-wal",
  databaseLogIndex: "j3.sqlite-shm",
  engine: "engine",
  /** One home per AI account, a Claude Code or Codex instance of the engine, `providers/<provider>`. */
  providers: "providers",
  /** J3 Bots' own copy of Claude Code and of Codex, `harnesses/<provider>`, when it installed one. */
  harnesses: "harnesses",
  /** One workspace per bot, `bots/<bot>`. */
  bots: "bots",
  /** Memory and skills every bot reads. */
  shared: "shared",
  /** What the server keeps for itself outside the database. */
  state: "state",
  /** The server's own copy of its log, `logs/server.log` and the files moved aside from it. */
  logs: "logs",
  attachments: "attachments",
  /** What `j3-bots update` copied before it changed release, one folder per update. */
  backups: "backups",
  /**
   * The secrets' own database and their key file, which no update copies or
   * rolls back. Named for the vault it held before 0.9.0.
   */
  secrets: "vault",
  /**
   * J3 Bots' own browser: the shared sign-ins (`browser/signins.sqlite`),
   * sealed under a key of the secrets', and the server's browser binary.
   * In no snapshot and no export.
   */
  browser: "browser",
  /**
   * The channels' tokens (`channels/tokens.sqlite`): those of Telegram's
   * bots, sealed under a key of the secrets'. In no snapshot and no export.
   */
  channels: "channels",
  adminSocket: "admin.sock",
  /** Held by the one server running for the home. */
  lock: "server.lock",
  /** The one place in the home a web client may be put: the server keeps nothing there. */
  web: "web",
} as const;

/**
 * The harnesses whose accounts keep a home in `providers`, and the first
 * account of each, whose provider id is the harness's.
 */
export const PROVIDER_HOMES = ["claude-code", "codex"] as const;

/**
 * The folders in `home` where the harnesses keep their sign-ins, which must
 * be as private as the home: `providers`, then each provider's home in it. A
 * rule on a folder reaches it whatever the folders it is in allow, as Windows
 * lets every user pass through a folder to what is inside, and a provider's
 * home made later takes the rules `providers` passes on.
 */
export const providerFolders = (path: Path.Path, home: string): ReadonlyArray<string> => [
  path.join(home, HOME_ENTRIES.providers),
  ...PROVIDER_HOMES.map((provider) => path.join(home, HOME_ENTRIES.providers, provider)),
];

/** What a bot's workspace holds, by name. */
export const WORKSPACE_ENTRIES = {
  /** Generated: `system.md`. */
  generated: ".j3",
  /** Generated, for harnesses that read one (Codex). */
  instructions: "AGENTS.md",
  memory: "memory",
  /** The bot's own, which the server creates once and never writes. */
  skills: "skills",
  /** The bot's own, which the server creates once and never writes. */
  files: "files",
} as const;

/** The relative path of a bot's generated system prompt file, inside its workspace. */
export const SYSTEM_PROMPT_FILE = `${WORKSPACE_ENTRIES.generated}/system.md`;

/**
 * Where the home's private state is, for a home at `home`:
 *
 * ```
 * bots/<bot>/            a bot's workspace, the folder of its engine project
 *   .j3/system.md        generated
 *   AGENTS.md            generated
 *   memory/              profile.md and log/<yyyy-mm>.md
 *   skills/  files/
 * shared/memory/         user.md and log/<yyyy-mm>.md, every bot's to read
 * shared/skills/
 * state/shipped-skills.json  which texts in shared/skills the server installed
 * state/runtime.json     the release whose data this home holds, and a transition under way
 * state/release-feed.json  the newer releases the server last found, and whether they verified
 * state/running.json     there while the server runs: one left behind says the last run ended badly
 * state/crash.json       what the last run died of, for usage data, until the next start (`telemetry/CrashNotes.ts`)
 * state/screen/          what each open conversation of a bot on a screen is started with; emptied at start
 * state/npm-project/package.json  empty: the project a command connector's npm launcher runs in
 * logs/server.log        the server's log, one JSON object per line, and server.log.1 to .4 before it
 * attachments/           file bytes, by digest
 * backups/<snapshot>/    the databases and settings an update copied first
 * vault/vault.sqlite     the sealed secrets and connector secrets; in no snapshot
 * vault/key              the key they are sealed under; in no snapshot
 * browser/signins.sqlite the browser's shared sign-ins, sealed; in no snapshot or export
 * channels/tokens.sqlite the channels' tokens, sealed; in no snapshot or export
 * providers/<provider>/  the configuration folder of an engine provider instance
 * harnesses/<provider>/  J3 Bots' own copy of the provider's harness (`harnesses/layout.ts`)
 * web/                   where the operator may put a built web client; public
 * ```
 */
export const homeLayout = (path: Path.Path, home: string) => {
  const workspace = (bot: string) => path.join(home, HOME_ENTRIES.bots, bot);
  const sharedMemory = path.join(home, HOME_ENTRIES.shared, "memory");
  const sharedSkills = path.join(home, HOME_ENTRIES.shared, "skills");
  return {
    workspace,
    botMemory: (bot: string) => path.join(workspace(bot), WORKSPACE_ENTRIES.memory),
    sharedMemory,
    sharedSkills,
    attachments: path.join(home, HOME_ENTRIES.attachments),
    shippedSkills: path.join(home, HOME_ENTRIES.state, "shipped-skills.json"),
    releaseFeed: path.join(home, HOME_ENTRIES.state, "release-feed.json"),
    crashNote: path.join(home, HOME_ENTRIES.state, "crash.json"),
    runningMark: path.join(home, HOME_ENTRIES.state, "running.json"),
    launcherFolder: path.join(home, HOME_ENTRIES.state, "npm-project"),
    /** Where the bots on people's screens keep their open conversations (`screen/ScreenModels.ts`). */
    screenFolder: path.join(home, HOME_ENTRIES.state, "screen"),
    /** The home of the AI account `provider`, by its provider id (`providers/Accounts.ts`). */
    providerHome: (provider: string) => path.join(home, HOME_ENTRIES.providers, provider),
    harnessCopy: (provider: (typeof PROVIDER_HOMES)[number]) =>
      path.join(home, HOME_ENTRIES.harnesses, provider),
    browser: path.join(home, HOME_ENTRIES.browser),
    channels: path.join(home, HOME_ENTRIES.channels),
    /**
     * Every location the server writes, for a home whose bots are `bots`:
     * each entry of the home but `web`, the shared folders, the provider
     * homes, and each bot's workspace with what the server writes in it: not
     * `skills` and `files`, which are the bot's, links included.
     */
    written: (bots: ReadonlyArray<string>) => {
      const {
        config,
        database,
        databaseLog,
        databaseLogIndex,
        engine,
        providers,
        harnesses,
        shared,
        state,
        logs,
        attachments,
        backups,
        secrets,
        browser,
        channels,
        adminSocket,
        lock,
      } = HOME_ENTRIES;
      const { generated, instructions, memory } = WORKSPACE_ENTRIES;
      return [
        ...[
          config,
          database,
          databaseLog,
          databaseLogIndex,
          engine,
          providers,
          harnesses,
          HOME_ENTRIES.bots,
          shared,
          state,
          logs,
          attachments,
          backups,
          secrets,
          browser,
          channels,
          adminSocket,
          lock,
        ].map((entry) => path.join(home, entry)),
        sharedMemory,
        sharedSkills,
        ...PROVIDER_HOMES.map((provider) => path.join(home, providers, provider)),
        ...bots.flatMap((bot) => [
          workspace(bot),
          ...[generated, instructions, memory].map((entry) => path.join(workspace(bot), entry)),
        ]),
      ];
    },
  };
};
