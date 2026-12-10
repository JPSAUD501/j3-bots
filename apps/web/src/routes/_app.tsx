// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  BrowserTabRef,
  EntryId,
  type PairBotIds,
  RoutineId,
  type RosterItem,
  type RosterItemKey,
} from "@j3-bots/contracts";
import {
  Link,
  Outlet,
  createFileRoute,
  useNavigate,
  useMatches,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { BotDetailsPlace } from "@j3-bots/client-runtime/presentation";
import * as Schema from "effect/Schema";
import { lazy } from "react";
import type { AppsPlace } from "../components/apps/access";
import { LiveSourceProvider } from "../live/LiveSource";
import { Shell } from "../shell/Shell";
import { useShellSource } from "../shell/source";

// Development serves a sample team, so every screen can be seen without a
// server, unless VITE_J3_SERVER names a server to run against. Both conditions
// are constant in a build, so a build always runs on its server and carries
// no sample.
const SourceProvider =
  import.meta.env.DEV && import.meta.env.VITE_J3_SERVER === undefined
    ? lazy(() =>
        import("../gallery/sampleSource").then((m) => ({ default: m.SampleSourceProvider })),
      )
    : LiveSourceProvider;

/**
 * What shows over the conversation: its details, at their first page or at a
 * bot's settings or one of its lists in full (decision 0186), and over a bot's details the
 * runs of one of its routines; or instead of the details the bot's browser, on
 * one tab or on the one the bot uses, or its Telegram conversation's history.
 * In the address, so Back closes them and they close when the conversation
 * changes. `at` is the message a search found that the conversation, or its
 * Telegram history, opened at (decision 0153).
 */
const Search = Schema.Struct({
  details: Schema.optionalKey(Schema.Union([Schema.Boolean, BotDetailsPlace])),
  telegram: Schema.optionalKey(Schema.Boolean),
  at: Schema.optionalKey(EntryId),
  routine: Schema.optionalKey(RoutineId),
  // "front" first: a ref is any non-empty string, which would take "front" too.
  browser: Schema.optionalKey(Schema.Union([Schema.Literal("front"), BrowserTabRef])),
});

/** The app: one shell for every conversation, so the roster keeps its place between them. */
export const Route = createFileRoute("/_app")({
  validateSearch: Schema.toStandardSchemaV1(Search),
  component: () => (
    <SourceProvider>
      <AppLayout />
    </SourceProvider>
  ),
});

/** A roster row is a link to its conversation, so it can be opened in a new tab. */
const rowLink = (item: RosterItem) =>
  item._tag === "bot" ? (
    <Link to="/bots/$botId" params={{ botId: item.bot.id }} />
  ) : (
    <Link to="/rooms/$roomId" params={{ roomId: item.room.id }} />
  );

/** A pair's row too: a link to the conversation between the two. */
const pairLink = ([a, b]: PairBotIds) => <Link to="/pairs/$a/$b" params={{ a, b }} />;

/** A way into the Apps screen: a link to the list, or to an app's own screen. */
const appsLink = (place: AppsPlace) =>
  place._tag === "list" ? (
    <Link to="/apps" />
  ) : (
    <Link
      to="/apps/$appId"
      params={{ appId: place.appId }}
      search={place.versions ? { versions: true } : {}}
    />
  );

function AppLayout() {
  const { data, intents, browser: browserSource } = useShellSource();
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const { details, browser, telegram } = Route.useSearch();
  // Where a teammate conversation opens, and whether an app's versions show: each read by its own
  // route only.
  const { at, versions } = useSearch({ strict: false });
  const selected: RosterItemKey | null = params.botId
    ? { _tag: "bot", botId: params.botId }
    : params.roomId
      ? { _tag: "room", roomId: params.roomId }
      : null;
  const pair =
    params.a !== undefined && params.b !== undefined
      ? { botIds: [params.a, params.b] as const, at: at ?? null }
      : null;
  const matches = useMatches();
  const apps: AppsPlace | null =
    params.appId !== undefined
      ? { _tag: "app", appId: params.appId, versions: versions === true }
      : matches.some((match) => match.routeId === "/_app/apps/")
        ? { _tag: "list" }
        : null;
  return (
    <>
      <Shell
        data={data}
        intents={{
          ...intents,
          openConversation: (botId) => navigate({ to: "/bots/$botId", params: { botId } }),
          openBrowserHelp: ({ author, tab }) =>
            navigate({
              to: "/bots/$botId",
              params: { botId: author.botId },
              search: { browser: tab },
            }),
        }}
        browser={browserSource}
        navigation={{
          selected,
          detailsOpen: details !== undefined && details !== false && selected !== null,
          detailsPage: details === undefined || typeof details === "boolean" ? "main" : details,
          select: (key) =>
            key === null
              ? navigate({ to: "/" })
              : key._tag === "bot"
                ? navigate({ to: "/bots/$botId", params: { botId: key.botId } })
                : navigate({ to: "/rooms/$roomId", params: { roomId: key.roomId } }),
          // The details, the browser's viewer and the Telegram history are never open together:
          // opening one closes the others.
          setDetailsOpen: (open) =>
            navigate({
              to: ".",
              search: (prev) =>
                open
                  ? {
                      details: true,
                      ...(prev.routine === undefined ? {} : { routine: prev.routine }),
                    }
                  : {},
            }),
          // A step Back goes through: Back from a page of the details returns to the one before.
          showDetailsPage: (page) =>
            navigate({ to: ".", search: { details: page === "main" ? true : page } }),
          telegramOpen: telegram === true && params.botId !== undefined,
          setTelegramOpen: (open) => navigate({ to: ".", search: open ? { telegram: true } : {} }),
          browser: browser ?? null,
          setBrowser: (target) =>
            navigate({ to: ".", search: target === null ? {} : { browser: target } }),
          keepBrowser: (tab) => navigate({ to: ".", search: { browser: tab }, replace: true }),
          openBrowserOf: (botId, tab) =>
            navigate({ to: "/bots/$botId", params: { botId }, search: { browser: tab } }),
          rowLink,
          at: selected === null ? null : (at ?? null),
          openMessage: (target, entryId) =>
            target._tag === "room"
              ? navigate({
                  to: "/rooms/$roomId",
                  params: { roomId: target.roomId },
                  search: { at: entryId },
                })
              : navigate({
                  to: "/bots/$botId",
                  params: { botId: target.botId },
                  search:
                    target._tag === "telegram" ? { telegram: true, at: entryId } : { at: entryId },
                }),
          pair,
          openPair: ([a, b], entryId) =>
            navigate({
              to: "/pairs/$a/$b",
              params: { a, b },
              search: entryId === null ? {} : { at: entryId },
            }),
          pairLink,
          apps,
          showApps: (place) =>
            place._tag === "list"
              ? navigate({ to: "/apps" })
              : navigate({
                  to: "/apps/$appId",
                  params: { appId: place.appId },
                  search: place.versions ? { versions: true } : {},
                }),
          appsLink,
        }}
      />
      <Outlet />
    </>
  );
}
