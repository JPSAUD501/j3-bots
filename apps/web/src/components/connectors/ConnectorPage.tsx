// SPDX-License-Identifier: AGPL-3.0-or-later
import { knownCommand, refillValues, withoutSecrets } from "@j3-bots/client-runtime/presentation";
import { useConnectorSignIn } from "@j3-bots/client-runtime/react";
import {
  connectFailureText,
  lastChangeText,
  publisherText,
  serverText,
  signedInText,
} from "@j3-bots/client-runtime/wording";
import type { Bot, Connector, ConnectorId, FieldKey } from "@j3-bots/contracts";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useI18n, usePresentation } from "../../app/context";
import { Button } from "../ui/button";
import { Confirm } from "../ui/confirm";
import { SkeletonRows } from "../ui/skeleton";
import { EditCommand, type EditOutcome } from "./CommandConnector";
import {
  BotsPicker,
  ConnectorTile,
  ListingFields,
  PageSection,
  StatusBlock,
  ServedList,
  skillItems,
  toolItems,
} from "./parts";
import type { ConnectorsIntents } from "./screen";
import { SignInPanel } from "./SignInPanel";

/**
 * What the page last did, which its one message reports: each thing done on it
 * replaces the one before, so an older message never stays above a newer one.
 */
type Outcome =
  | { readonly _tag: "signed-in" }
  | { readonly _tag: "edited"; readonly saved: EditOutcome };

/**
 * A connector the operator or a bot added: whether bots can use it now, and the one
 * thing that fixes it when they cannot; the bots that may use it, changed in place; who it is signed in as and who changed it last, where
 * it is reached, what it lets bots do; and Disconnect.
 */
export function ConnectorPage({
  connector: listed,
  loading,
  stale,
  signInOnOpen,
  bots,
  connected,
  intents,
  onRemoved,
}: {
  /** Null while the list loads (`loading`), or once it is gone. */
  connector: Connector | null;
  loading: boolean;
  /** The connector is as last heard, not as the server has it now. */
  stale: boolean;
  signInOnOpen: boolean;
  bots: ReadonlyArray<Bot>;
  connected: boolean;
  intents: ConnectorsIntents;
  onRemoved: () => void;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  // The connector being disconnected leaves the list before the answer comes: the page keeps it
  // until it is left, so it goes as it was.
  const [removing, setRemoving] = useState<Connector | null>(null);
  const connector = listed ?? removing;
  const signIn = useConnectorSignIn({
    connectors: intents,
    route: intents.signInRoute,
    open: intents.openPage,
    connector,
  });
  const [replacing, setReplacing] = useState(false);
  // A command connector's edit, while open.
  const [editing, setEditing] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const startSignIn = (id: ConnectorId) => {
    setOutcome({ _tag: "signed-in" });
    signIn.start(id);
  };

  // A card's Sign in starts it as the page opens:
  // the browser's sign-in for one that signs in there, its form again for one that takes a key.
  const startedOnOpen = useRef(false);
  const connectorId = connector?.id ?? null;
  const startOnOpen = useEffectEvent(() => {
    if (connector?.signIn === "oauth") startSignIn(connector.id);
    else if (connector?.signIn === "fields") setReplacing(true);
  });
  useEffect(() => {
    if (!signInOnOpen || startedOnOpen.current || connectorId === null) return;
    startedOnOpen.current = true;
    startOnOpen();
  }, [signInOnOpen, connectorId]);

  if (connector === null) {
    return loading ? (
      <SkeletonRows count={3} />
    ) : (
      <p className="text-sm text-muted-foreground">{t("connector.gone")}</p>
    );
  }

  const signingIn = signIn.phase._tag !== "idle" && signIn.phase._tag !== "done";
  const reconnect =
    signingIn || !connected
      ? null
      : connector.signIn === "oauth"
        ? () => startSignIn(connector.id)
        : connector.signIn === "fields"
          ? () => {
              setOutcome(null);
              setReplacing(true);
            }
          : null;
  const account =
    connector.account === null ? null : t("connector.signedInAs", { account: connector.account });
  const command = knownCommand(connector);
  const signedIn = signedInText(connector, ctx);
  const server = serverText(connector, ctx.i18n);
  const changed = lastChangeText(connector.lastChange, bots, ctx);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <ConnectorTile name={connector.name} glyph={connector.glyph} size="lg" />
        <div className="flex min-w-0 flex-col">
          <h2 className="display-type truncate text-xl">{connector.name}</h2>
          <p className="text-sm text-muted-foreground">
            {publisherText(connector.publisher, ctx.i18n)}
          </p>
        </div>
      </div>

      {outcome?._tag === "signed-in" && signIn.phase._tag === "done" && (
        <p role="status" className="text-sm">
          {t("signIn.done")}
        </p>
      )}
      {outcome?._tag === "edited" && (
        <p role="status" className="text-sm">
          {outcome.saved === "command"
            ? t("connector.editCommand.saved")
            : t("connector.editCommand.savedValues")}
        </p>
      )}
      <StatusBlock
        connector={connector}
        onReconnect={reconnect}
        onOpenSecrets={intents.openSecrets}
      />
      <SignInPanel
        signIn={signIn}
        onRetry={() => startSignIn(connector.id)}
        onOpenSecrets={intents.openSecrets}
      />
      {replacing && (
        <ReplaceFields connector={connector} intents={intents} onDone={() => setReplacing(false)} />
      )}

      <PageSection title={t("connector.bots")}>
        <GrantEditor connector={connector} bots={bots} stale={stale} intents={intents} />
      </PageSection>

      {(account !== null || signedIn !== null || changed !== null) && (
        <div className="flex flex-col gap-1 text-sm text-muted-foreground">
          {(account !== null || signedIn !== null) && (
            <p>{[account, signedIn].filter((part) => part !== null).join(" · ")}</p>
          )}
          {changed !== null && (
            <p>
              {t("change.last")}: {changed}
            </p>
          )}
        </div>
      )}

      <PageSection
        title={
          connector.transport._tag === "remote" ? t("connector.address") : t("connector.command")
        }
      >
        {command !== null && editing ? (
          <EditCommand
            connector={connector}
            known={command}
            intents={intents}
            onDone={(saved) => {
              setEditing(false);
              setOutcome(saved === null ? null : { _tag: "edited", saved });
            }}
          />
        ) : (
          <>
            <code className="rounded-md bg-muted px-3 py-2 font-mono text-xs break-all">
              {connector.transport._tag === "remote"
                ? connector.transport.origin
                : connector.transport.program}
            </code>
            {command !== null && (
              <Button
                size="sm"
                className="self-start"
                aria-disabled={!connected}
                onClick={() => {
                  if (!connected) return;
                  setOutcome(null);
                  setEditing(true);
                }}
              >
                {t("connector.editCommand")}
              </Button>
            )}
          </>
        )}
      </PageSection>

      <PageSection title={t("connector.tools")}>
        {connector.tools.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("connector.tools.none")}</p>
        ) : (
          <ServedList items={toolItems(connector.tools)} />
        )}
        {server !== null && <p className="text-xs text-muted-foreground">{server}</p>}
      </PageSection>

      {connector.skills !== undefined && connector.skills.length > 0 && (
        <PageSection title={t("connector.skills")}>
          <ServedList items={skillItems(connector.skills)} />
        </PageSection>
      )}

      <Disconnect
        connector={connector}
        connected={connected}
        pending={removing !== null}
        onPending={(pending) => setRemoving(pending ? connector : null)}
        intents={intents}
        onRemoved={onRemoved}
      />
    </div>
  );
}

/**
 * The bots that may use the connector, changed as soon as the operator
 * changes them. A choice sends the whole grant, so it is made only from the
 * one the server has now.
 */
function GrantEditor({
  connector,
  bots,
  stale,
  intents,
}: {
  connector: Connector;
  bots: ReadonlyArray<Bot>;
  stale: boolean;
  intents: ConnectorsIntents;
}) {
  return (
    <BotsPicker
      bots={bots}
      grant={connector.grant}
      onChange={(grant) => intents.setBots(connector, grant)}
      disabled={stale}
    />
  );
}

/**
 * The connector's fields again, for a new token or key: its secret ones
 * start empty, since none is ever shown again.
 */
function ReplaceFields({
  connector,
  intents,
  onDone,
}: {
  connector: Connector;
  intents: ConnectorsIntents;
  onDone: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const [values, setValues] = useState<ReadonlyMap<FieldKey, string>>(new Map());
  const [missing, setMissing] = useState<ReadonlyArray<FieldKey>>([]);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (submitting) return;
        const typed = refillValues(connector.fields, values);
        if (typed._tag === "invalid") {
          setMissing(typed.missing);
          return;
        }
        setMissing([]);
        setSubmitting(true);
        setFailure(null);
        void intents.update(connector.id, { values: typed.values }).then((result) => {
          setSubmitting(false);
          if (result._tag === "done") {
            // The server keeps them now: none stays in the form.
            setValues(withoutSecrets(connector.fields, values));
            onDone();
          } else {
            setFailure(connectFailureText(result.failure, i18n));
          }
        });
      }}
    >
      <ListingFields
        fields={connector.fields}
        values={values}
        missing={missing}
        readOnly={submitting}
        onChange={(key, value) => setValues(new Map(values).set(key, value))}
      />
      {failure !== null && (
        <p role="alert" className="text-sm text-blocked">
          {failure}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="primary" aria-disabled={submitting}>
          {submitting ? t("connect.submitting") : t("connect.submit")}
        </Button>
        <Button size="sm" variant="ghost-muted" onClick={onDone}>
          {t("signIn.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Removes the connector once the operator confirms; its account at the service stays as it is. */
function Disconnect({
  connector,
  connected,
  pending,
  onPending,
  intents,
  onRemoved,
}: {
  connector: Connector;
  connected: boolean;
  /** It is on its way out: once it has gone, until the page is left. */
  pending: boolean;
  onPending: (pending: boolean) => void;
  intents: ConnectorsIntents;
  onRemoved: () => void;
}) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  return (
    <section className="flex flex-col items-start gap-2 border-t border-border pt-5">
      <Confirm
        trigger={<Button variant="destructive-outline" aria-disabled={pending || !connected} />}
        title={t("connector.disconnect.title", { name: connector.name })}
        body={t(
          connector.transport._tag === "command"
            ? "connector.disconnect.bodyCommand"
            : "connector.disconnect.body",
          { name: connector.name },
        )}
        cancel={t("connector.disconnect.cancel")}
        confirm={t("connector.disconnect")}
        busy={pending || !connected}
        onConfirm={() => {
          onPending(true);
          setFailed(false);
          void intents.remove(connector.id).then((result) => {
            if (result._tag === "done") return onRemoved();
            onPending(false);
            setFailed(true);
          });
        }}
      >
        {pending ? t("connector.disconnect.pending") : t("connector.disconnect")}
      </Confirm>
      {failed && (
        <p role="alert" className="text-sm text-blocked">
          {t("connector.disconnect.failed")}
        </p>
      )}
    </section>
  );
}
