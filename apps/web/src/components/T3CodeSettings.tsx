// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- a React component, which waits on the platform's timers, outside any Effect program.
import { type ConnectorSignIn, useConnectorSignIn } from "@j3-bots/client-runtime/react";
import { connectFailureText, timeInSentence } from "@j3-bots/client-runtime/wording";
import {
  type Connector,
  type ConnectorOrigin,
  isLoopbackHost,
  MIN_T3_CODE_VERSION,
  T3CodeAddress,
  type T3CodeHere,
  type T3CodeThere,
} from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { useI18n, usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import { PageLink } from "./AiConnect";
import { T3_CODE_GLYPH, T3_CODE_NAME } from "./connectors/ConnectorsHome";
import { placeKey } from "./settings/place";
import { ConnectorTile, LineField, StatusBlock } from "./connectors/parts";
import type { ConnectorsIntents } from "./connectors/screen";
import { SignInPanel } from "./connectors/SignInPanel";
import { Section } from "./SettingsSection";
import { Button } from "./ui/button";
import { Confirm } from "./ui/confirm";

// Settings → Connectors and skills → T3 Code: whether the person's own T3 Code was
// found, one Connect, its approval in T3 Code's own page, then the
// connector's status, its 30-day approval, and Disconnect. It is an ordinary
// connector once added: its own page chooses its bots.

/** What looking for T3 Code on the bots' computer has come to. */
export type T3CodeFinding =
  | { readonly _tag: "looking" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "answered"; readonly here: T3CodeHere };

/** What answers at the address the person is pasting, as they paste it. */
export type T3CodeAddressCheck =
  | { readonly _tag: "empty" }
  /** Being typed: checked once it rests. */
  | { readonly _tag: "typing" }
  | { readonly _tag: "invalid" }
  | { readonly _tag: "checking" }
  | { readonly _tag: "failed" }
  | { readonly _tag: "answered"; readonly address: T3CodeAddress; readonly there: T3CodeThere };

const decodeAddress = Schema.decodeUnknownOption(T3CodeAddress);

/** How long the address rests unchanged before it is checked. */
const CHECK_AFTER_MS = 400;

/**
 * The page, live: it looks for T3 Code as it opens and at Look again,
 * checks a pasted address as it settles, connects at the person's press and
 * starts T3 Code's approval in their browser at once. `onBotsComputer`: this
 * window is on the computer the bots run on, where an approval page at a
 * loopback address opens; elsewhere only an address connects.
 */
export function T3CodeSection({
  connectors,
  connected,
  onBotsComputer,
  intents,
  onChooseBots,
}: {
  connectors: ReadonlyArray<Connector> | null;
  connected: boolean;
  onBotsComputer: boolean;
  intents: ConnectorsIntents;
  onChooseBots: (connector: Connector) => void;
}) {
  const ctx = usePresentation();
  const ours = connectors?.find((connector) => connector.t3Code === true) ?? null;
  const [finding, setFinding] = useState<T3CodeFinding>({ _tag: "looking" });
  const [text, setText] = useState("");
  const [check, setCheck] = useState<T3CodeAddressCheck>({ _tag: "empty" });
  const [connecting, setConnecting] = useState<"here" | "there" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [justConnected, setJustConnected] = useState(false);
  const signIn = useConnectorSignIn({
    connectors: intents,
    route: intents.signInRoute,
    open: intents.openPage,
    connector: ours,
  });

  // Each look replaces the one before: only the latest answer is shown.
  const looks = useRef(0);
  const ask = () => {
    const at = ++looks.current;
    void intents.t3Code.find().then((result) => {
      if (at !== looks.current) return;
      setFinding(
        result._tag === "done" ? { _tag: "answered", here: result.value } : { _tag: "failed" },
      );
    });
  };
  const askOnOpen = useEffectEvent(ask);
  // As the page opens, and as the server is reached again.
  useEffect(() => {
    if (connected) askOnOpen();
  }, [connected]);
  const look = () => {
    setFinding({ _tag: "looking" });
    ask();
  };

  // The address is checked once it rests, and only the latest check is shown.
  const checks = useRef(0);
  const checkAddress = useEffectEvent((typed: string) => {
    const at = ++checks.current;
    const address = decodeAddress(typed.trim());
    if (typed.trim() === "") {
      setCheck({ _tag: "empty" });
      return;
    }
    if (Option.isNone(address)) {
      setCheck({ _tag: "invalid" });
      return;
    }
    setCheck({ _tag: "checking" });
    void intents.t3Code.check(address.value).then((result) => {
      if (at !== checks.current) return;
      setCheck(
        result._tag === "done"
          ? { _tag: "answered", address: address.value, there: result.value }
          : { _tag: "failed" },
      );
    });
  });
  useEffect(() => {
    const timer = setTimeout(() => checkAddress(text), CHECK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [text]);
  // A new address drops what was found at the one before, and any answer on its way for it.
  const changeText = (typed: string) => {
    checks.current += 1;
    setText(typed);
    setCheck(typed.trim() === "" ? { _tag: "empty" } : { _tag: "typing" });
  };

  const connect = (target: "here" | "there") => {
    const address = check._tag === "answered" ? check.address : null;
    if (connecting !== null || (target === "there" && address === null)) return;
    setConnecting(target);
    setProblem(null);
    setJustConnected(false);
    void intents.t3Code
      .connect(
        target === "there" && address !== null ? { _tag: "there", address } : { _tag: "here" },
      )
      .then((result) => {
        setConnecting(null);
        if (result._tag === "failed") {
          setProblem(
            result.failure._tag === "unexpected"
              ? ctx.i18n.t("settings.t3code.connectFailed")
              : connectFailureText(result.failure, ctx.i18n),
          );
          return;
        }
        const outcome = result.value;
        if (outcome._tag === "not-connected") {
          // T3 Code changed since it was found: show it as it is now.
          if (target === "here") setFinding({ _tag: "answered", here: outcome.found });
          setProblem(ctx.i18n.t("settings.t3code.gone"));
          return;
        }
        setJustConnected(true);
        if (outcome.connector.signIn === "oauth" && outcome.connector.status._tag !== "connected") {
          signIn.start(outcome.connector.id);
        }
      });
  };

  return (
    <T3CodeView
      connector={ours}
      loading={connectors === null}
      connected={connected}
      onBotsComputer={onBotsComputer}
      finding={finding}
      address={{ text, check, onChange: changeText }}
      connecting={connecting}
      problem={problem}
      justConnected={justConnected && ours?.status._tag === "connected"}
      signIn={signIn}
      onLookAgain={look}
      onConnect={connect}
      onReconnect={(connector) => {
        setJustConnected(true);
        signIn.start(connector.id);
      }}
      onChooseBots={onChooseBots}
      onDisconnect={(connector) => intents.remove(connector.id).then((r) => r._tag === "done")}
      onOpenSecrets={intents.openSecrets}
    />
  );
}

/** What the page shows, from what the live page holds: drawn as it is in the gallery too. */
export function T3CodeView({
  connector,
  loading,
  connected,
  onBotsComputer,
  finding,
  address,
  connecting,
  problem,
  justConnected,
  signIn,
  onLookAgain,
  onConnect,
  onReconnect,
  onChooseBots,
  onDisconnect,
  onOpenSecrets,
}: {
  /** The T3 Code connected, if one is. */
  connector: Connector | null;
  /** The connectors are still loading. */
  loading: boolean;
  connected: boolean;
  onBotsComputer: boolean;
  finding: T3CodeFinding;
  address: {
    readonly text: string;
    readonly check: T3CodeAddressCheck;
    readonly onChange: (text: string) => void;
  };
  connecting: "here" | "there" | null;
  problem: string | null;
  justConnected: boolean;
  signIn: ConnectorSignIn;
  onLookAgain: () => void;
  onConnect: (target: "here" | "there") => void;
  onReconnect: (connector: Connector) => void;
  onChooseBots: (connector: Connector) => void;
  /** Resolves with whether it was disconnected. */
  onDisconnect: (connector: Connector) => Promise<boolean>;
  onOpenSecrets: () => void;
}) {
  const { t } = useI18n();
  const approving = signIn.phase._tag !== "idle" && signIn.phase._tag !== "done";

  if (approving) {
    return (
      <Section>
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">{t("settings.t3code.approve.title")}</h3>
          <p className="text-sm text-muted-foreground">{t("settings.t3code.approve.level")}</p>
        </div>
        <SignInPanel
          signIn={signIn}
          onRetry={() => connector !== null && signIn.start(connector.id)}
          onOpenSecrets={onOpenSecrets}
        />
        <p className="text-xs text-muted-foreground">{t("settings.t3code.approve.code")}</p>
      </Section>
    );
  }

  if (loading) {
    return (
      <Section>
        <Looking />
      </Section>
    );
  }

  if (connector !== null) {
    return (
      <ConnectedT3Code
        connector={connector}
        connected={connected}
        onBotsComputer={onBotsComputer}
        justConnected={justConnected}
        onReconnect={() => onReconnect(connector)}
        onChooseBots={() => onChooseBots(connector)}
        onDisconnect={() => onDisconnect(connector)}
        onOpenSecrets={onOpenSecrets}
      />
    );
  }

  const here = finding._tag === "answered" ? finding.here : null;
  const offered = here?._tag === "found";
  return (
    <>
      <Section>
        <FoundHere
          finding={finding}
          connected={connected}
          onBotsComputer={onBotsComputer}
          connecting={connecting === "here"}
          busy={connecting !== null}
          onLookAgain={onLookAgain}
          onConnect={() => onConnect("here")}
        />
        {problem !== null && connecting === null && (
          <p role="alert" className="text-xs text-blocked">
            {problem}
          </p>
        )}
      </Section>
      <Elsewhere
        open={(here !== null && !offered) || !onBotsComputer || address.text !== ""}
        address={address}
        connected={connected}
        connecting={connecting === "there"}
        busy={connecting !== null}
        onConnect={() => onConnect("there")}
      />
    </>
  );
}

function Looking() {
  const { t } = useI18n();
  return (
    <p role="status" className="flex items-center gap-3 text-sm text-muted-foreground">
      <ConnectorTile name={T3_CODE_NAME} glyph={T3_CODE_GLYPH} />
      <span className="animate-pulse">{t("settings.t3code.looking")}</span>
    </p>
  );
}

/** A T3 Code's tile, its name and where it is, beside what can be done with it. */
function T3CodeRow({
  title,
  where,
  light,
  action,
}: {
  title: string;
  where?: string;
  light: "success" | "waiting" | "blocked" | null;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <ConnectorTile name={T3_CODE_NAME} glyph={T3_CODE_GLYPH} />
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="text-sm font-medium break-words">{title}</p>
        {where !== undefined && (
          <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {light !== null && (
              <span
                aria-hidden
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  light === "success"
                    ? "bg-success"
                    : light === "waiting"
                      ? "bg-waiting"
                      : "bg-blocked",
                )}
              />
            )}
            <span className="truncate">{where}</span>
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

/** T3 Code on the bots' computer: found, too old, not there, or not asked. */
function FoundHere({
  finding,
  connected,
  onBotsComputer,
  connecting,
  busy,
  onLookAgain,
  onConnect,
}: {
  finding: T3CodeFinding;
  connected: boolean;
  onBotsComputer: boolean;
  connecting: boolean;
  busy: boolean;
  onLookAgain: () => void;
  onConnect: () => void;
}) {
  const { t } = useI18n();
  const where = t(onBotsComputer ? "settings.t3code.where.here" : "settings.t3code.where.bots");
  const lookAgain = (
    <Button size="sm" onClick={onLookAgain} aria-disabled={!connected}>
      {t("settings.t3code.lookAgain")}
    </Button>
  );
  switch (finding._tag) {
    case "looking":
      return <Looking />;
    case "failed":
      return (
        <T3CodeRow
          title={t("settings.t3code.findFailed")}
          where={where}
          light={null}
          action={
            <Button size="sm" onClick={onLookAgain} aria-disabled={!connected}>
              {t("settings.t3code.tryAgain")}
            </Button>
          }
        />
      );
  }
  const here = finding.here;
  switch (here._tag) {
    case "found":
      return (
        <div className="flex flex-col gap-3 rounded-md border border-border px-3 py-2">
          <T3CodeRow
            title={`${t("settings.t3code.version", { version: here.version })} · ${here.label}`}
            where={where}
            light="success"
            action={
              onBotsComputer ? (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={onConnect}
                  aria-disabled={busy || !connected}
                >
                  {connecting ? t("settings.t3code.connecting") : t("settings.t3code.connect")}
                </Button>
              ) : undefined
            }
          />
          <p className="text-sm">{t("settings.t3code.gives")}</p>
          <p className="text-xs text-muted-foreground">
            {t(onBotsComputer ? "settings.t3code.approveNext" : "settings.t3code.elsewhereOnly")}
          </p>
        </div>
      );
    case "too-old":
      return (
        <div className="flex flex-col gap-3">
          <T3CodeRow
            title={t("settings.t3code.version", { version: here.version })}
            where={where}
            light="waiting"
            action={lookAgain}
          />
          <p className="text-sm">
            {t("settings.t3code.tooOld", { version: here.version, minimum: MIN_T3_CODE_VERSION })}
          </p>
        </div>
      );
    case "not-found":
      return (
        <div className="flex flex-col gap-3">
          <T3CodeRow
            title={t(
              onBotsComputer ? "settings.t3code.notFound.here" : "settings.t3code.notFound.bots",
            )}
            light={null}
            action={lookAgain}
          />
          <p className="text-sm text-muted-foreground">{t("settings.t3code.notFound.next")}</p>
        </div>
      );
  }
}

/** A T3 Code on another computer, by the address T3 Code shows for it, checked as it is pasted. */
function Elsewhere({
  open: startOpen,
  address,
  connected,
  connecting,
  busy,
  onConnect,
}: {
  open: boolean;
  address: {
    readonly text: string;
    readonly check: T3CodeAddressCheck;
    readonly onChange: (text: string) => void;
  };
  connected: boolean;
  connecting: boolean;
  busy: boolean;
  onConnect: () => void;
}) {
  const { t } = useI18n();
  const [shown, setShown] = useState(false);
  if (!startOpen && !shown) {
    return (
      <Button
        variant="ghost-muted"
        size="sm"
        className="-ms-3 self-start"
        onClick={() => setShown(true)}
      >
        {t("settings.t3code.another.show")}
      </Button>
    );
  }
  const { check } = address;
  const found =
    check._tag === "answered" && check.there._tag === "found"
      ? { ...check.there, host: hostOf(check.address) }
      : null;
  return (
    <Section title={t("settings.t3code.another.title")}>
      <LineField
        label={t("settings.t3code.address.label")}
        hint={t("settings.t3code.address.hint")}
        problem={check._tag === "invalid" ? t("settings.t3code.address.invalid") : null}
        type="url"
        mono
        placeholder="https://"
        value={address.text}
        onChange={address.onChange}
        autoFocus={!startOpen}
      />
      <CheckLine check={check} />
      {found !== null && (
        <div className="flex flex-col gap-3 rounded-md border border-border px-3 py-2">
          <T3CodeRow
            title={`${t("settings.t3code.version", { version: found.version })} · ${found.label}`}
            where={t(
              found.route === "internet"
                ? "settings.t3code.route.internet"
                : "settings.t3code.route.ownNetwork",
              { host: found.host },
            )}
            light="success"
            action={
              <Button
                size="sm"
                variant="primary"
                onClick={onConnect}
                aria-disabled={busy || !connected}
              >
                {connecting ? t("settings.t3code.connecting") : t("settings.t3code.connect")}
              </Button>
            }
          />
          <p className="text-sm">{t("settings.t3code.gives")}</p>
          <p className="text-xs text-muted-foreground">{t("settings.t3code.approveNext")}</p>
        </div>
      )}
    </Section>
  );
}

/** What answers at the pasted address, in a line under the field. */
function CheckLine({ check }: { check: T3CodeAddressCheck }) {
  const { t } = useI18n();
  switch (check._tag) {
    case "empty":
    case "typing":
    case "invalid":
      return null;
    case "checking":
      return (
        <p role="status" className="animate-pulse text-sm text-muted-foreground">
          {t("settings.t3code.address.checking")}
        </p>
      );
    case "failed":
      return (
        <p role="status" className="text-xs text-blocked">
          {t("settings.t3code.address.unreachable")}
        </p>
      );
  }
  const there = check.there;
  // A T3 Code found shows as its card, under the field.
  if (there._tag === "found") return null;
  return (
    <p role="status" className="text-sm text-waiting">
      {there._tag === "too-old"
        ? t("settings.t3code.address.tooOld", {
            version: there.version,
            minimum: MIN_T3_CODE_VERSION,
          })
        : there._tag === "not-t3-code"
          ? t("settings.t3code.address.notT3Code")
          : t("settings.t3code.address.unreachable")}
    </p>
  );
}

/** T3 Code's Settings → Sharing & access, by its path in T3 Code's own app. */
const T3_CODE_ACCESS_PAGE = "/settings/access";

/** Where a checked address or a connector's origin points, as a person reads it. */
const hostOf = (address: T3CodeAddress | ConnectorOrigin): string => new URL(address).host;

/** The T3 Code connected: its status and the one thing that fixes it, its approval, its bots, Disconnect. */
function ConnectedT3Code({
  connector,
  connected,
  onBotsComputer,
  justConnected,
  onReconnect,
  onChooseBots,
  onDisconnect,
  onOpenSecrets,
}: {
  connector: Connector;
  connected: boolean;
  onBotsComputer: boolean;
  justConnected: boolean;
  onReconnect: () => void;
  onChooseBots: () => void;
  onDisconnect: () => Promise<boolean>;
  onOpenSecrets: () => void;
}) {
  const ctx = usePresentation();
  const { t, plural } = ctx.i18n;
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const origin = connector.transport._tag === "remote" ? connector.transport.origin : null;
  const onLoopback = origin === null || isLoopbackHost(new URL(origin));
  const where = onLoopback
    ? t(onBotsComputer ? "settings.t3code.where.here" : "settings.t3code.where.bots")
    : hostOf(origin);
  // T3 Code's approval page on the bots' computer opens only there.
  const canApprove = connected && (onBotsComputer || !onLoopback);
  // T3 Code serves its own app at the address it serves MCP from, Sharing &
  // access among its pages (**Read** at `64fe9a6`, `/settings/access`), and
  // opens it where its approval page opens.
  const accessPage =
    origin !== null && (onBotsComputer || !onLoopback)
      ? new URL(T3_CODE_ACCESS_PAGE, origin).href
      : null;
  const working = connector.status._tag === "connected";
  // Signed out: T3 Code's 30-day approval ended, or it was never given.
  const approval =
    connector.status._tag === "needs-sign-in"
      ? connector.status.reason === "not-signed-in"
        ? {
            title: t("settings.t3code.unapproved"),
            detail: t("settings.t3code.unapproved.detail"),
            action: t("settings.t3code.approve"),
          }
        : {
            title: t("settings.t3code.ended"),
            detail: t("settings.t3code.ended.detail"),
            action: t("settings.t3code.reconnect"),
          }
      : null;
  const details = [
    ...(working && connector.tools.length > 0
      ? [plural("settings.t3code.tools", connector.tools.length)]
      : []),
    ...(connector.signedInAt === null
      ? []
      : [t("settings.t3code.approved", { when: timeInSentence(connector.signedInAt, ctx) })]),
  ];
  return (
    <>
      <Section>
        {justConnected && (
          <p role="status" className="text-sm font-medium">
            {t("settings.t3code.connected")}
          </p>
        )}
        <div className="flex flex-col gap-3 rounded-md border border-border px-3 py-2">
          <T3CodeRow
            title={T3_CODE_NAME}
            where={where}
            light={working ? "success" : null}
            action={
              // Focus comes back to it from the connector's page.
              <Button
                size="sm"
                data-place={placeKey({
                  page: "connectors",
                  sub: { _tag: "connector", connectorId: connector.id, signIn: false },
                })}
                onClick={onChooseBots}
              >
                {t("settings.t3code.bots")}
              </Button>
            }
          />
          {approval !== null ? (
            <div className="flex flex-col gap-2 rounded-lg bg-waiting-surface px-3 py-2.5">
              <p className="flex items-center gap-2 text-sm font-medium text-waiting">
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-waiting" />
                {approval.title}
              </p>
              <p className="text-sm">{approval.detail}</p>
              {onBotsComputer || !onLoopback ? (
                <Button
                  size="sm"
                  variant="primary"
                  className="self-start"
                  onClick={onReconnect}
                  aria-disabled={!connected}
                >
                  {approval.action}
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t("settings.t3code.approveThereOnly")}
                </p>
              )}
            </div>
          ) : (
            <>
              <StatusBlock
                connector={connector}
                onReconnect={canApprove ? onReconnect : null}
                onOpenSecrets={onOpenSecrets}
              />
              {details.length > 0 && <p className="text-sm">{details.join(" · ")}</p>}
              <p className="text-xs text-muted-foreground">{t("settings.t3code.days")}</p>
            </>
          )}
        </div>
      </Section>
      <Section apart>
        <div className="flex flex-col items-start gap-2">
          <Confirm
            trigger={<Button variant="destructive-outline" aria-disabled={pending || !connected} />}
            title={t("connector.disconnect.title", { name: T3_CODE_NAME })}
            body={t("settings.t3code.disconnect.body")}
            cancel={t("connector.disconnect.cancel")}
            confirm={t("connector.disconnect")}
            busy={pending || !connected}
            onConfirm={() => {
              setPending(true);
              setFailed(false);
              void onDisconnect().then((done) => {
                setPending(false);
                setFailed(!done);
              });
            }}
          >
            {pending ? t("connector.disconnect.pending") : t("connector.disconnect")}
          </Confirm>
          {failed && (
            <p role="alert" className="text-xs text-blocked">
              {t("connector.disconnect.failed")}
            </p>
          )}
          {accessPage !== null && (
            <PageLink href={accessPage}>{t("settings.t3code.openAccess")}</PageLink>
          )}
        </div>
      </Section>
    </>
  );
}
