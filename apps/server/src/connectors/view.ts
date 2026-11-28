// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type CatalogTool,
  type Failing,
  type Prompt,
  type Resource,
  type SecretNeed,
  type ServedSkill,
  type ServerInfo,
  type SignInNeed,
  statusOf,
} from "@j3-bots/connectors";
import {
  type SecretName,
  type Connector,
  type ConnectorServer,
  ConnectorToolName,
  type ConnectorTool,
  type ConnectorStatus,
} from "@j3-bots/contracts";
import * as Option from "effect/Option";
import type { SignInState } from "./auth.ts";
import type { StoredConnector } from "./ConnectorStore.ts";

/**
 * A connector as the operator and its bots see it, from what is stored and
 * what this server saw of it since it started.
 */

/** What this server saw of a connector since it started. */
export interface Seen {
  /** What its server listed last; none until a session listed its tools. */
  readonly listed: Option.Option<ReadonlyArray<CatalogTool>>;
  /** What its server said of itself, and the resources, prompts and skills it listed last. */
  readonly served: Option.Option<Served>;
  readonly failing: Option.Option<Failing>;
  /** Its server refused the credentials it was sent, and nothing has worked since. */
  readonly refused: boolean;
  /**
   * The service refused the credentials it signs in as a service with, kept
   * in this secret, and none were given since.
   */
  readonly refusedSecret: Option.Option<SecretName>;
  /**
   * How many times what signs its requests changed since this server started:
   * its sessions closed for it. An outcome says something of the connector
   * only while what signed its request still signs them.
   */
  readonly signing: number;
}

interface Served {
  readonly info: ServerInfo;
  readonly resources: ReadonlyArray<Resource>;
  readonly prompts: ReadonlyArray<Prompt>;
  readonly skills: ServedSkills;
}

/**
 * The skills a connector's server listed last (MCP's Skills extension,
 * decision 0089), and how long that listing holds: until `until`, as its
 * server's `ttlMs` says, and only while what signed it still signs the
 * connector's requests, since a listing may be the account's own
 * (`cacheScope: "private"`).
 */
export interface ServedSkills {
  readonly skills: ReadonlyArray<ServedSkill>;
  /** When it is listed again, at the next session that opens, in milliseconds since the epoch. */
  readonly until: number;
  /** `Seen.signing` when it was listed. */
  readonly signing: number;
}

/** No skills: a server that serves none, or one not listed yet. */
export const NO_SKILLS: ServedSkills = { skills: [], until: 0, signing: -1 };

/** The skills its server listed under what signs the connector's requests now: none since it changed. */
export const skillsListed = (seen: Seen): ReadonlyArray<ServedSkill> =>
  Option.match(seen.served, {
    onNone: () => [],
    onSome: (served) => (served.skills.signing === seen.signing ? served.skills.skills : []),
  });

/** The skills of a connector's a bot may load: those its server listed, but one J3 Bots declines. */
export const skillsOffered = (seen: Seen): ReadonlyArray<ServedSkill> =>
  skillsListed(seen).filter((skill) => !skill.tooLarge);

/** The skill at `uri` its server listed, while that listing holds at `now`. */
export const listedSkill = (seen: Seen, uri: string, now: number): ServedSkill | undefined =>
  Option.exists(seen.served, (served) => served.skills.until > now)
    ? skillsListed(seen).find((skill) => skill.uri === uri)
    : undefined;

/**
 * Whether what a connector's server serves is still to be listed: not since
 * this server started, or its skills not since what signs its requests
 * changed.
 */
export const servedUnlisted = (seen: Seen): boolean =>
  Option.match(seen.served, {
    onNone: () => true,
    onSome: (served) => served.info.offers.skills && served.skills.signing !== seen.signing,
  });

export const NOTHING_SEEN: Seen = {
  listed: Option.none(),
  served: Option.none(),
  failing: Option.none(),
  refused: false,
  refusedSecret: Option.none(),
  signing: 0,
};

/**
 * The tools bots get: what its server listed last. Until it lists them again
 * after a restart, those it listed before; a call opens a session, which
 * lists them, before it goes out.
 */
export const offeredOf = (connector: StoredConnector, seen: Seen): ReadonlyArray<CatalogTool> =>
  Option.getOrElse(seen.listed, () => connector.tools ?? []);

const toolOf = (tool: CatalogTool): ConnectorTool => ({
  name: ConnectorToolName.make(tool.name),
  title: tool.title,
  description: tool.description,
});

/** What the operator sees of the connector's server. Its name and version are cleaned titles already. */
const serverOf = (connector: StoredConnector, seen: Seen): ConnectorServer | null =>
  Option.match(seen.served, {
    onNone: () => null,
    onSome: ({ info, resources, prompts }) => ({
      protocolVersion: info.protocolVersion.slice(0, 32),
      name: info.name,
      version: info.version,
      tools: offeredOf(connector, seen).length,
      resources: resources.length,
      prompts: prompts.length,
    }),
  });

const signInNeedOf = (
  connector: StoredConnector,
  seen: Seen,
  signIn: Option.Option<SignInState>,
): Option.Option<SignInNeed> => {
  if (seen.refused) return Option.some("rejected");
  switch (connector.signIn) {
    case "none":
      return Option.none();
    case "fields":
      return connector.signedInAt === null ? Option.some("not-signed-in") : Option.none();
    case "oauth":
      return Option.match(signIn, {
        onNone: () => Option.some("not-signed-in"),
        onSome: (state) =>
          state._tag === "needs-sign-in" ? Option.some(state.reason) : Option.none(),
      });
  }
};

/** What this server knows of a connector besides its record. */
export interface ConnectorState {
  readonly seen: Seen;
  readonly secretsUnavailable: boolean;
  /** A secret its settings name and cannot use, if one. */
  readonly secretNeed: Option.Option<SecretNeed>;
  readonly signIn: Option.Option<SignInState>;
}

/** The connector's status, as the operator sees it: a bot is offered its tools only while it is connected. */
export const statusOfConnector = (
  connector: StoredConnector,
  state: ConnectorState,
): ConnectorStatus =>
  statusOf({
    secretsUnavailable:
      state.secretsUnavailable ||
      Option.exists(state.signIn, (signIn) => signIn._tag === "secrets-unavailable"),
    secretNeed: Option.orElse(state.secretNeed, () =>
      Option.map(state.seen.refusedSecret, (secret) => ({ secret, reason: "refused" as const })),
    ),
    signIn: signInNeedOf(connector, state.seen, state.signIn),
    failing: state.seen.failing,
  });

export const connectorOf = (connector: StoredConnector, state: ConnectorState): Connector => {
  const { seen, signIn } = state;
  const signedIn = Option.filter(signIn, (current) => current._tag === "signed-in");
  return {
    id: connector.id,
    name: connector.name,
    glyph: connector.glyph,
    publisher: connector.publisher,
    listing: connector.listing,
    transport: connector.transport,
    signIn: connector.signIn,
    fields: connector.fields,
    status: statusOfConnector(connector, state),
    grant: connector.grant,
    account: Option.match(signedIn, {
      onNone: () => null,
      onSome: (current) => (current._tag === "signed-in" ? current.account : null),
    }),
    signedInAt:
      connector.signIn === "oauth"
        ? Option.match(signedIn, {
            onNone: () => null,
            onSome: (current) => (current._tag === "signed-in" ? current.signedInAt : null),
          })
        : connector.signedInAt,
    tools: offeredOf(connector, seen).map(toolOf),
    server: serverOf(connector, seen),
    ...Option.match(seen.served, {
      onNone: () => ({}),
      onSome: (served) =>
        served.info.offers.skills
          ? {
              skills: skillsOffered(seen).map(({ uri, name, description }) => ({
                uri,
                name,
                description,
              })),
            }
          : {},
    }),
    createdAt: connector.createdAt,
    lastChange: connector.lastChange,
    ...(connector.t3CodeEnvironment === null ? {} : { t3Code: true as const }),
  };
};
