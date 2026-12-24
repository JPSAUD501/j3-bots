// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  type AttachmentId,
  type BotId,
  BrowserTabRef,
  Conflict,
  type Entry,
  type FormValues,
  Invalid,
  J3Rpcs,
  MESSAGE_SEARCH_PAGE,
  NotFound,
  type ProviderId,
  type SecretId,
  type TelemetryClient,
  USAGE_PERIOD,
} from "@j3-bots/contracts";
import { Engine } from "@j3-bots/engine-t3";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Attachments } from "../attachments/Attachments.ts";
import { CommandReceipts } from "../commands/CommandReceipts.ts";
import { CurrentDevice, DeviceAuth } from "../auth/DeviceAuth.ts";
import { ConnectorAuth } from "../connectors/oauth/ConnectorAuth.ts";
import { toCommandError } from "../connectors/oauth/errors.ts";
import { BotStore } from "../bots/BotStore.ts";
import { Telegram } from "../channels/telegram/Telegram.ts";
import { BrowserHelp } from "../browser/BrowserHelp.ts";
import { Browser } from "../browser/Browser.ts";
import { Ids } from "../Ids.ts";
import { ServerBrowser, withBrowser } from "../browser/server/ServerBrowser.ts";
import { Bots } from "../bots/Bots.ts";
import { Templates } from "../bots/Templates.ts";
import { Devices } from "../devices/Devices.ts";
import { Entries, type EntryFrame } from "../entries/Entries.ts";
import { ServerConfig } from "../config.ts";
import { ConnectorSources } from "../connectors/sources/Sources.ts";
import { Listener } from "../listener.ts";
import { Memory } from "../memory/Memory.ts";
import { Pairs } from "../pairs/Pairs.ts";
import { Rooms } from "../rooms/Rooms.ts";
import { Routines } from "../routines/Routines.ts";
import { Roster } from "../roster/Roster.ts";
import { Sections } from "../sections/Sections.ts";
import { SettingsService } from "../settings/SettingsService.ts";
import { Presence } from "../presence/Presence.ts";
import { connectProviders } from "../providers/connect.ts";
import { ProviderAccounts, withAccounts } from "../providers/Accounts.ts";
import { SignIns } from "../providers/SignIns.ts";
import { homeLayout } from "../home/entries.ts";
import { Harnesses, withCopies } from "../harnesses/Harnesses.ts";
import { Network, reachableOrigins } from "../system/Network.ts";
import { Tailscale, withTailnetOrigin } from "../tailscale/Tailscale.ts";
import { Cards } from "../turns/Cards.ts";
import { Reactions } from "../reactions/Reactions.ts";
import { Pipeline } from "../turns/Pipeline.ts";
import { RunningWork } from "../turns/RunningWork.ts";
import { SendPause } from "../turns/SendPause.ts";
import { Stops } from "../turns/Stops.ts";
import { Usage } from "../turns/Usage.ts";
import { LittleOnes } from "../turns/LittleOnes.ts";
import { WorkSteps } from "../turns/WorkSteps.ts";
import { ConnectorApps } from "../connectors/ConnectorApps.ts";
import { Connectors } from "../connectors/Connectors.ts";
import { T3Code } from "../connectors/T3Code.ts";
import { SecretAsks } from "../secrets/SecretAsks.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { PersonForms } from "../secrets/PersonForms.ts";
import { PasswordCheckup } from "../secrets/PasswordCheckup.ts";
import { PersonLogins } from "../secrets/PersonLogins.ts";
import { Voice } from "../voice/Voice.ts";
import { Skills } from "../skills/Skills.ts";
import { Themes } from "../themes/Themes.ts";
import { AppData } from "../apps/AppData.ts";
import { BotApps } from "../apps/BotApps.ts";
import { ExtensionAsks } from "../browser/ExtensionAsks.ts";
import { Bookmarks } from "../bookmarks/Bookmarks.ts";
import { ReadingList } from "../readingList/ReadingList.ts";
import { SavedTabGroups } from "../tabGroups/SavedTabGroups.ts";
import { MessageSearch } from "../search/MessageSearch.ts";
import { Pins } from "../pins/Pins.ts";
import { ConnectorInputs } from "../connectors/ConnectorInputs.ts";
import { Management } from "../tools/Management.ts";
import { TelemetryClients } from "../telemetry/Clients.ts";
import { Telemetry } from "../telemetry/Telemetry.ts";
import { SignIns as BrowserSignIns } from "../browser/signins/SignIns.ts";

const operator = { _tag: "operator" } as const;

/** One socket's handlers, acting as the device the socket belongs to. */
export const handlers = J3Rpcs.toLayer(
  Effect.gen(function* () {
    const device = yield* CurrentDevice;
    const auth = yield* DeviceAuth;
    const engine = yield* Engine;
    const roster = yield* Roster;
    const pairs = yield* Pairs;
    const entries = yield* Entries;
    const store = yield* BotStore;
    const bots = yield* Bots;
    const templates = yield* Templates;
    const attachments = yield* Attachments;
    const rooms = yield* Rooms;
    const sections = yield* Sections;
    const routines = yield* Routines;
    const memory = yield* Memory;
    const settings = yield* SettingsService;
    const devices = yield* Devices;
    const skills = yield* Skills;
    const themes = yield* Themes;
    const bookmarks = yield* Bookmarks;
    const readingList = yield* ReadingList;
    const tabGroups = yield* SavedTabGroups;
    const messageSearch = yield* MessageSearch;
    const botApps = yield* BotApps;
    const extensionAsks = yield* ExtensionAsks;
    const appData = yield* AppData;
    const pins = yield* Pins;
    const pipeline = yield* Pipeline;
    const reactions = yield* Reactions;
    const cards = yield* Cards;
    const browserHelp = yield* BrowserHelp;
    const stops = yield* Stops;
    const workSteps = yield* WorkSteps;
    const littleOnes = yield* LittleOnes;
    const usage = yield* Usage;
    const viewer = yield* (yield* Presence).connect(device.id);
    const listener = yield* Listener;
    const network = yield* Network;
    const { publicOrigin } = yield* ServerConfig;
    const signIns = yield* SignIns;
    const browserSignIns = yield* BrowserSignIns;
    const harnesses = yield* Harnesses;
    const accounts = yield* ProviderAccounts;
    const { providerHome } = homeLayout(yield* Path.Path, (yield* ServerConfig).home);
    const browser = yield* Browser;
    const receipts = yield* CommandReceipts;
    const ids = yield* Ids;
    const serverBrowser = yield* ServerBrowser;
    /**
     * The engine's status as clients get it: each AI account with what the
     * operator can set up of it, each with its harness's copy, and whether
     * the server's own browser can run here.
     */
    const served = Stream.zipLatestAll(
      engine.status,
      accounts.changes,
      harnesses.copies,
      serverBrowser.hostStatus,
    ).pipe(
      Stream.map(([status, each, copies, browserStatus]) =>
        withBrowser(withCopies(withAccounts(status, each, providerHome), copies), browserStatus),
      ),
    );
    const secrets = yield* Secrets;
    const personLogins = yield* PersonLogins;
    const checkup = yield* PasswordCheckup;
    const personForms = yield* PersonForms;
    /** Keeps each address or card the person's Settings brought in from another browser, for them: how many were new. */
    const keptCount = (
      forms: ReadonlyArray<{ readonly id: SecretId; readonly values: FormValues }>,
    ) =>
      Effect.map(
        Effect.forEach(forms, (imported) => secrets.keepFormForPerson(imported)),
        (kept) => ({
          added: kept.filter((each) => each.outcome === "added").length,
          unchanged: kept.filter((each) => each.outcome === "unchanged").length,
        }),
      );
    const voice = yield* Voice;
    const secretAsks = yield* SecretAsks;
    const connectors = yield* Connectors;
    const t3Code = yield* T3Code;
    const connectorInputs = yield* ConnectorInputs;
    const management = yield* Management;
    const connectorApps = yield* ConnectorApps;
    const connectorAuth = yield* ConnectorAuth;
    const connectorSources = yield* ConnectorSources;
    const connectContext = yield* Effect.context<Engine | RunningWork | SendPause>();
    const telemetry = yield* Telemetry;
    const telemetryClients = yield* TelemetryClients;
    const tailscale = yield* Tailscale;
    const telegram = yield* Telegram;
    /** What this socket's client said it is, which its usage data carries. */
    const client = yield* Ref.make<TelemetryClient | undefined>(undefined);

    /**
     * A code, and the origins `j3-bots pair` lists, read when asked since
     * interfaces come and go, with where Tailscale serves the bots. A client
     * reached the server through the listener, so it has bound.
     */
    const startPairing = Effect.gen(function* () {
      const grant = yield* devices.startPairing;
      const origins = yield* reachableOrigins(yield* Deferred.await(listener), publicOrigin).pipe(
        Effect.provideService(Network, network),
      );
      return {
        ...grant,
        origins: withTailnetOrigin(origins, publicOrigin, yield* tailscale.servedOrigin),
      };
    });

    /**
     * The engine's check of a provider it reports, run again now. Until the
     * engine is ready it reports none, so the request waits for nothing: the
     * engine cannot take it.
     */
    const recheckProvider = Effect.fn("rpc.recheckProvider")(function* (providerId: ProviderId) {
      const status = yield* Stream.runHead(engine.status);
      if (Option.isNone(status) || status.value.state._tag !== "ready") {
        return yield* new Conflict({ reason: "engine-unavailable" });
      }
      if (!status.value.providers.some((provider) => provider.id === providerId)) {
        return yield* new NotFound({ resource: "provider" });
      }
      yield* engine
        .recheckProvider(providerId)
        .pipe(Effect.mapError(() => new Conflict({ reason: "engine-unavailable" })));
    });

    /**
     * The engine's update of a provider's harness, for one whose version the
     * engine can update: never J3 Bots' own copy, whose status carries no
     * version (`withCopies`). Refused, as `recheckProvider`, until the engine
     * is ready.
     */
    const updateProvider = Effect.fn("rpc.updateProvider")(function* (providerId: ProviderId) {
      const status = yield* Stream.runHead(served);
      if (Option.isNone(status) || status.value.state._tag !== "ready") {
        return yield* new Conflict({ reason: "engine-unavailable" });
      }
      const provider = status.value.providers.find((candidate) => candidate.id === providerId);
      if (provider === undefined) {
        return yield* new NotFound({ resource: "provider" });
      }
      if (provider.version?.canUpdate !== true) {
        return yield* new Conflict({ reason: "provider-not-updatable" });
      }
      yield* engine
        .updateProvider(providerId)
        .pipe(Effect.mapError(() => new Conflict({ reason: "engine-unavailable" })));
    });

    const botFiles = Effect.fn("rpc.botFiles")(function* (input: {
      readonly botId: BotId;
      readonly before: AttachmentId | null;
      readonly limit: number;
    }) {
      if (Option.isNone(yield* store.find(input.botId))) {
        return yield* new NotFound({ resource: "bot" });
      }
      return yield* attachments.botFiles(input);
    });

    return {
      "roster.subscribe": (options) => roster.subscribe(options?.after ?? null),
      "pairs.subscribe": () => pairs.subscribe,
      "pairs.history": ({ botIds, before, limit }) =>
        pairs.history({ botIds, before: before ?? null, limit }),
      "pairs.messages.subscribe": ({ botIds }) => pairs.messages(botIds),
      // Typed to answer only an `Entry`: the contract takes any `ReceivedEntry`,
      // but the server never sends a kind it does not know.
      "entries.subscribe": ({ target, after }): Stream.Stream<EntryFrame, NotFound> =>
        entries.subscribe(target, after),
      "entries.history": (
        input,
      ): Effect.Effect<
        { readonly entries: ReadonlyArray<Entry>; readonly hasOlder: boolean },
        NotFound
      > => entries.history(input),
      "entries.markRead": ({ target, through }) => entries.markRead(target, through),
      "entries.markUnread": (input) => entries.markUnread(input),
      "entries.workSteps": ({ entryId }) => workSteps.follow(entryId),
      "work.littleOne": ({ littleOneId }) => littleOnes.follow(littleOneId),
      // The device is this socket's: a client says only where in the app it sent from.
      "message.send": ({ via, ...input }) =>
        Ref.get(client).pipe(
          Effect.flatMap((each) =>
            pipeline.sendMessage(input, {
              device: device.id,
              ...(via === undefined ? {} : { via }),
              ...(each === undefined ? {} : { client: each }),
            }),
          ),
        ),
      "message.retry": (input) => pipeline.retryMessage(input),
      "message.react": (input) => reactions.react(input),
      "notice.retry": (input) => pipeline.retryNotice(input),
      // Help in the bot's browser is J3 Bots' own card, apart from the engine's requests.
      "card.answer": ({ answer, ...card }) => {
        switch (answer._tag) {
          case "browser-help":
            return browserHelp.answer({ ...card, outcome: answer.outcome });
          // A connector's request goes back to its server only, never to the engine.
          case "connector-input":
            return connectorInputs.answer({ ...card, answer: answer.answer });
          // The operator's yes adds what the bot asked for; their app's
          // secret goes to the server's secrets alone, never to a receipt.
          case "connector-ask":
            return management.answerAsk({ entryId: card.entryId, client: answer.client });
          // The operator's yes to a bot's ask to delete an app deletes it.
          case "bot-app-delete":
            return botApps.confirmDelete(card);
          // The person's yes to a bot's ask to add or remove an extension changes their browsers.
          case "browser-extension":
            return extensionAsks.confirm(card);
          default:
            return cards.answer({ ...card, answer });
        }
      },
      "secret.provide": (input) => cards.provideSecret(input),
      "bot.stop": (input) => stops.stopBot(input),
      "bot.forceStop": (input) => stops.forceStopBot(input),
      "bot.create": ({ commandId, ...draft }) => bots.create({ commandId, draft }),
      "bot.update": ({ commandId, botId, ...changes }) =>
        bots.update({ commandId, botId, changes }),
      "bot.delete": (input) => bots.remove(input),
      "bot.freshStart": (input) => bots.freshStart(input),
      "bot.files": botFiles,
      "bot.template": ({ botId }) => templates.template(botId),
      "bot.createFromTemplate": ({ commandId, ...from }) =>
        bots.createFromTemplate({ commandId, from }),
      "section.create": (input) => sections.create(input),
      "section.update": (input) => sections.update(input),
      "section.delete": (input) => sections.remove(input),
      "room.create": (input) => rooms.create(input),
      "room.update": ({ commandId, roomId, ...changes }) =>
        rooms.update({ commandId, roomId, changes }),
      "room.delete": (input) => rooms.remove(input),
      "room.form": (input) => rooms.form(input),
      "room.join": (input) => rooms.join(input),
      "room.undoJoin": (input) => rooms.undoJoin(input),
      "room.stop": (input) => rooms.stop(input),
      "room.forceStop": (input) => rooms.forceStop(input),
      "routines.subscribe": ({ botId, after, withEvents, triggers }) =>
        routines.subscribe(
          botId,
          after,
          new Set([...(triggers ?? []), ...(withEvents === true ? (["event"] as const) : [])]),
        ),
      "routine.runs": (input) => routines.runs(input),
      "routine.create": ({ commandId, botId, ...draft }) =>
        routines.create({ commandId, botId, draft, author: operator }),
      "routine.update": ({ commandId, routineId, ...changes }) =>
        routines.update({ commandId, routineId, changes, author: operator }),
      "routine.delete": ({ commandId, routineId }) =>
        routines.remove({ commandId, routineId, author: operator }),
      "routine.run": (input) => routines.run(input),
      "routine.answer": (input) => routines.answer(input),
      "routine.retry": (input) => routines.retry(input),
      "routine.stopRun": (input) => routines.stopRun(input),
      "memory.list": ({ scope }) => memory.list(scope),
      "memory.read": ({ scope, path }) => memory.read(scope, path),
      "memory.write": (input) => memory.write(input),
      "engine.subscribe": () => served,
      // Checking again checks nothing more: no receipt.
      "engine.recheckProvider": ({ providerId }) => recheckProvider(providerId),
      "engine.updateProvider": ({ providerId }) => updateProvider(providerId),
      "engine.addProvider": (input) => accounts.add(input),
      "engine.setUpProvider": ({ commandId, providerId, ...changes }) =>
        accounts.setUp({ commandId, providerId, changes }),
      // A sign-in of an account removed stops, its home going with it: one
      // under way, and one started before the removal was seen, which
      // starts no more after it.
      "engine.removeProvider": (input) =>
        Effect.flatMap(accounts.find(input.providerId), (account) => {
          // The account chosen for bots on the screen may have been this one.
          const remove = accounts.remove(input).pipe(Effect.tap(() => settings.applied({})));
          if (Option.isNone(account) || !account.value.added) return remove;
          const stop = signIns.cancel({
            harness: account.value.harness,
            providerId: input.providerId,
          });
          return stop.pipe(Effect.andThen(remove), Effect.andThen(stop));
        }),
      "usage.turns": ({ limit }) => usage.turns({ period: USAGE_PERIOD, limit }),
      "settings.get": () => settings.get,
      "settings.subscribe": () => settings.changes,
      "settings.update": ({ commandId, ...changes }) => settings.update({ commandId, changes }),
      "settings.deviceTimeZone": ({ timeZone }) => settings.deviceTimeZone(timeZone),
      "telemetry.hello": (hello) =>
        Ref.set(client, hello.client).pipe(Effect.andThen(telemetryClients.hello(hello.client))),
      "telemetry.record": ({ event }) =>
        Ref.get(client).pipe(Effect.flatMap((each) => telemetry.record(event, each))),
      "telemetry.sentText": () => telemetry.sentText,
      "telemetry.sent": () => telemetry.sent,
      // Signing out again signs out of nothing more: no receipt.
      "browser.signOut": () => browserSignIns.signOut,
      "browser.signIns": () => browserSignIns.view,
      "browser.signOutSite": ({ site }) => browserSignIns.signOutSite(site),
      "client.view": ({ target }) => viewer.view(target),
      "notifications.subscribe": () => viewer.notifications,
      "devices.list": () => devices.list(device.id),
      "pairing.start": () => startPairing,
      // Revoking is idempotent by nature: a retry revokes nothing more.
      "device.revoke": ({ deviceId }) => auth.revoke(deviceId),
      "provider.harnesses": () => signIns.locations,
      "provider.signIn": ({ start, ...account }) => signIns.follow(account, start),
      "provider.cancelSignIn": (account) => signIns.cancel(account),
      // Installing again while one runs starts nothing more: no receipt.
      "provider.installHarness": ({ harness }) => harnesses.install(harness),
      "provider.cancelHarnessInstall": ({ harness }) => harnesses.cancel(harness),
      // The request carries the key: it is never logged, and has no receipt.
      "provider.connect": (request) =>
        connectProviders(request).pipe(Effect.provideContext(connectContext)),
      "browser.subscribe": ({ botId }) => browser.ofBot(botId, device.id),
      "browser.subscribeAll": () => browser.all,
      // The tab's ref is minted under the receipt, and the tab opened with
      // it after: a retry waits for the open its first attempt started,
      // which goes on after a dropped socket, or finds its tab.
      "browser.open": ({ commandId, url }) =>
        receipts
          .once({
            commandId,
            method: "browser.open",
            payload: { commandId, url },
            result: Schema.Struct({ ref: BrowserTabRef }),
            apply: ids.make("tab").pipe(Effect.map((id) => ({ ref: BrowserTabRef.make(id) }))),
          })
          .pipe(Effect.tap(({ ref }) => browser.openForPerson({ device: device.id, url, ref }))),
      // Closing again closes nothing more: a retry after a lost reply succeeds.
      "browser.close": ({ commandId, ref }) =>
        receipts
          .once({
            commandId,
            method: "browser.close",
            payload: { commandId, ref },
            result: Schema.Void,
            apply: browser.handsOf(ref).pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () => Effect.fail(new NotFound({ resource: "browser-tab" })),
                  onSome: () => Effect.void,
                }),
              ),
            ),
          })
          .pipe(
            Effect.andThen(browser.close(ref).pipe(Effect.catchTag("NotFound", () => Effect.void))),
          ),
      "browser.hold": ({ ref, wait }) => browser.hold({ device: device.id, ref, wait }),
      // The secrets' requests carry or answer values: none is logged, and none has a receipt.
      "secrets.status": () => secrets.status,
      // An address or a card is listed only to a client that asks for its kind: an older one cannot read it.
      "secrets.list": (input) =>
        Effect.map(secrets.list, (all) =>
          all.filter(
            (secret) =>
              (secret.kind._tag !== "address" || input?.withAddresses === true) &&
              (secret.kind._tag !== "card" || input?.withCards === true),
          ),
        ),
      "secrets.reveal": ({ id, field }) => secrets.reveal({ id, field, deviceId: device.id }),
      "secrets.matchLogins": ({ logins }) => secrets.matchLogins(logins),
      "secrets.add": (input) => secretAsks.add(input),
      "secrets.addFromAsk": (input) => secretAsks.addFromAsk(input),
      "secrets.update": (input) => secrets.update(input),
      "secrets.delete": ({ id }) => secrets.remove(id),
      "secrets.setAccess": ({ id, access }) => secrets.setAccess(id, access),
      "secrets.setForYou": ({ id, forYou }) => secrets.setForYou(id, forYou),
      "secrets.matchOffer": ({ tab, offer }) =>
        personLogins.matchOffer({ tab, offer, device: device.id }),
      "secrets.saveFromTab": ({ id, tab, offer }) =>
        personLogins.saveFromTab({ id, tab, offer, device: device.id }),
      "secrets.checkOffer": ({ tab, offer }) =>
        personLogins.checkOffer({ tab, offer, device: device.id }),
      "secrets.checkup": () => checkup.report,
      "secrets.runCheckup": () => checkup.run,
      "secrets.accountsForTab": ({ tab }) =>
        personLogins.accountsForTab({ tab, device: device.id }),
      "secrets.fillTab": ({ id, tab }) => personLogins.fillTab({ id, tab, device: device.id }),
      "secrets.signInTab": ({ id, tab }) => personLogins.signInTab({ id, tab, device: device.id }),
      "secrets.totpPreview": ({ id }) => secrets.totpPreview(id),
      "secrets.revealAddress": ({ id }) =>
        Effect.flatMap(
          secrets.revealForm({ id, kind: "address", deviceId: device.id }),
          (values) =>
            values._tag === "address"
              ? Effect.succeed(values.address)
              : Effect.fail(new NotFound({ resource: "secret" })),
        ),
      "secrets.revealCard": ({ id }) =>
        Effect.flatMap(secrets.revealForm({ id, kind: "card", deviceId: device.id }), (values) =>
          values._tag === "card"
            ? Effect.succeed(values.card)
            : Effect.fail(new NotFound({ resource: "secret" })),
        ),
      "secrets.autofillForTab": ({ tab, kind }) =>
        personForms.entriesForTab({ tab, kind, device: device.id }),
      "secrets.fillFormTab": ({ id, tab }) => personForms.fillTab({ id, tab, device: device.id }),
      "secrets.matchFormOffer": ({ tab, offer }) =>
        personForms.matchOffer({ tab, offer, device: device.id }),
      "secrets.saveFormFromTab": ({ id, tab, offer }) =>
        personForms.saveFromTab({ id, tab, offer, device: device.id }),
      // Values the person's own Settings read from another browser, never logged.
      "secrets.importAddresses": ({ addresses }) =>
        keptCount(
          addresses.map(({ id, address }) => ({ id, values: { _tag: "address", address } })),
        ),
      "secrets.importCards": ({ cards }) =>
        keptCount(cards.map(({ id, card }) => ({ id, values: { _tag: "card", card } }))),
      "voice.subscribe": () => voice.status,
      "voice.models": () => voice.models,
      "voice.cloudKeys": () => voice.cloudKeys,
      "voice.cloudModels": () => voice.cloudModels,
      // It carries a key, redacted: not logged, and with no receipt, since saving it again changes nothing.
      "voice.setCloudKey": ({ provider, key }) => voice.setCloudKey(provider, key),
      // A connector's add and update carry its secrets, redacted: none is logged, and neither has a receipt.
      "connectors.subscribe": (options) =>
        connectors.subscribe({ withLoopback: options?.withLoopback ?? false }),
      // Settings → T3 Code: the person's own press, never a bot's (decision 0116).
      "t3code.find": () => t3Code.find,
      "t3code.check": ({ address }) => t3Code.check(address),
      "t3code.connect": (input) => t3Code.connect(input),
      // Each change is recorded as the operator's (decision 0049).
      "connector.add": (input) => connectors.add({ ...input, by: operator }),
      "connector.update": (input) => connectors.update({ ...input, by: operator }),
      "connector.remove": (input) => connectors.remove(input),
      "connector.setBots": (input) => connectors.setBots({ ...input, by: operator }),
      "connector.prompts": ({ botId }) => connectors.menuPrompts(botId),
      "connector.renderPrompt": (input) => connectors.renderPrompt(input),
      "connectorApp.open": ({ viewId }) => connectorApps.open(viewId),
      "connectorApp.callTool": (input) => connectorApps.callTool(input),
      "connectorApp.readResource": (input) => connectorApps.readResource(input),
      "connectorApp.setContext": (input) => connectorApps.setContext(input),
      // A sign-in's address and the one it returns to carry its code and
      // `state`: neither is logged, and neither request has a receipt.
      "connector.beginSignIn": ({ connectorId, redirect }) =>
        connectorAuth.begin({ connectorId, deviceId: device.id, redirect }).pipe(
          Effect.map(({ authorizationUrl, expiresAt }) => ({
            authorizationUrl: Redacted.make(authorizationUrl),
            expiresAt,
          })),
          Effect.mapError(toCommandError),
        ),
      "connector.completeSignIn": ({ url }) =>
        connectorAuth
          .complete({ _tag: "device", deviceId: device.id, url })
          .pipe(Effect.asVoid, Effect.mapError(toCommandError)),
      "connectors.list": ({ language }) => Effect.succeed(connectorSources.list(language)),
      "connectors.search": (input) => connectorSources.search(input),
      // A change is recorded as the operator's (decision 0049).
      "skills.subscribe": () => skills.subscribe,
      "skill.read": ({ scope, name }) => skills.read(scope, name),
      "skill.save": (input) => skills.save({ ...input, by: operator }),
      "skill.install": (input) =>
        skills.install({ ...input, by: operator }).pipe(
          Effect.catchTags({
            NotASkill: () => Effect.fail(new Invalid({ reason: "skill-repository" })),
            SkillFetchFailed: () => Effect.fail(new Conflict({ reason: "skill-fetch" })),
          }),
        ),
      "skill.remove": (input) => skills.remove(input),
      "themes.subscribe": () => themes.changes,
      "theme.save": (input) => themes.save(input),
      "theme.delete": (input) => themes.remove(input),
      "theme.setDefault": (input) => themes.setDefault(input),
      "theme.pick": (input) => themes.pickTheme(input),
      "theme.setAppearance": (input) => themes.setAppearance(input),
      "apps.subscribe": () => botApps.subscribe,
      "app.open": ({ appId, version }) => botApps.open(appId, version),
      "app.versions": ({ appId }) => botApps.versions(appId),
      "app.data.subscribe": ({ appId, after }) => appData.subscribe(appId, after),
      "app.data.write": (input) => appData.write({ ...input, author: operator }),
      "app.update": (input) => botApps.update(input).pipe(Effect.asVoid),
      "app.delete": (input) => botApps.remove(input),
      "app.restore": (input) => botApps.restore(input),
      "pins.arrange": ({ commandId, pins: strip, version }) =>
        pins.arrange({ commandId, pins: strip, version, by: operator }).pipe(Effect.asVoid),
      "bookmarks.subscribe": () => bookmarks.changes,
      "bookmark.add": (input) => bookmarks.add(input),
      "bookmark.edit": (input) => bookmarks.edit(input),
      "bookmark.move": (input) => bookmarks.move(input),
      "bookmark.delete": (input) => bookmarks.remove(input),
      "readingList.subscribe": () => readingList.changes,
      "readingList.add": (input) => readingList.add(input),
      "readingList.mark": (input) => readingList.mark(input),
      "readingList.delete": (input) => readingList.remove(input),
      "tabGroups.subscribe": () => tabGroups.changes,
      "tabGroup.save": (input) => tabGroups.save(input),
      "tabGroup.update": (input) => tabGroups.update(input),
      "tabGroup.delete": (input) => tabGroups.remove(input),
      "messages.search": ({ query, offset }) =>
        messageSearch.search({
          query,
          scope: { _tag: "person" },
          offset,
          limit: MESSAGE_SEARCH_PAGE,
        }),
      // Any paired device may: it holds the operator's authority, and only the server's own route changes.
      "tailscale.status": () => tailscale.status,
      "tailscale.turnOn": () => tailscale.turnOn,
      "tailscale.turnOff": () => tailscale.turnOff,
      // Settings → Telegram, and a bot's details. A token is checked with
      // Telegram, sealed in the channels' token file (`ChannelTokens`) and
      // never answered back; neither request that carries one has a receipt,
      // since saving it again changes nothing.
      "telegram.subscribe": () => telegram.status,
      "telegram.setHub": ({ token }) => telegram.setHub(token),
      "telegram.disconnect": () => telegram.disconnect,
      "telegram.startLink": () => telegram.startLink,
      "telegram.unlink": () => telegram.unlink,
      "telegram.addBot": ({ botId }) => telegram.addBot(botId),
      "telegram.setBotToken": ({ botId, token }) => telegram.setBotToken(botId, token),
      "telegram.reconnectBot": ({ botId }) => telegram.reconnectBot(botId),
      "telegram.removeBot": ({ botId }) => telegram.removeBot(botId),
      "telegram.retryDelivery": ({ botId, entryId }) => telegram.retryDelivery(botId, entryId),
      // The page names where an own app's sign-ins return, as `begin` would send them.
      "connectors.get": Effect.fn("connectors.get")(function* ({ ref, language }) {
        const details = yield* connectorSources.get(ref, language);
        const issuer = details.setup?.issuer ?? null;
        const redirects = issuer === null ? null : yield* connectorAuth.redirectsFor(issuer);
        return { ...details, redirects };
      }),
    };
  }),
);
