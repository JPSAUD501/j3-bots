// SPDX-License-Identifier: AGPL-3.0-or-later
import { clockTime } from "@j3-bots/client-runtime/presentation";
import {
  type PairingCode,
  PairingLink,
  type ServerOrigin,
  TAILSCALE_MINIMUM_VERSION,
  TAILSCALE_PAGES,
  type TailscaleState,
  type TailscaleStatus,
  type TailscaleSystem,
} from "@j3-bots/contracts";
import * as Schema from "effect/Schema";
import { CheckIcon, ExternalLinkIcon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { KeyWith } from "@j3-bots/i18n";
import { usePresentation } from "../app/context";
import { cn } from "../lib/cn";
import type { ShellIntents, TailscaleIntents } from "../shell/data";
import { CommandLine } from "./CommandLine";
import { PairingQr } from "./PairingQr";
import { SettingAnchor } from "./settings/found";
import { Section } from "./SettingsSection";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

// "Use your bots from anywhere", in Settings → Devices: the steps to reach the
// bots through the operator's own Tailscale (decision 0117), one at a time,
// then the address and a code to pair a phone at it. Each step says one thing
// and has one action; Tailscale is read again when the window comes back,
// and every two seconds only while a command the operator runs is awaited.

const encodeLink = Schema.encodeSync(PairingLink);

/** A code as the operator types it: two groups of five. */
const typedCode = (code: PairingCode) => `${code.slice(0, 5)}-${code.slice(5)}`;

/** How often Tailscale is read while the operator runs a command. */
const POLL_MILLIS = 2_000;

const STEPS = [
  "tailscale.step.get",
  "tailscale.step.signIn",
  "tailscale.step.connect",
  "tailscale.step.pair",
] as const satisfies ReadonlyArray<KeyWith>;

/** The step the operator is on, or none where the steps do not apply. */
const stepOf = (state: TailscaleState): number | null => {
  switch (state._tag) {
    case "not-installed":
    case "outdated":
      return 0;
    case "not-running":
    case "signed-out":
    case "needs-approval":
      return 1;
    case "https-off":
    case "off":
    case "ports-taken":
      return 2;
    case "on":
    case "unsupported":
    case "failed":
      return null;
  }
};

/** A change waited for: the command the operator runs, and the state that says it ran. */
interface Waiting {
  readonly command: string;
  readonly until: "on" | "off";
}

/** Whether Tailscale stands where the awaited command leaves it: serving the bots privately, or not at all. */
const arrived = (state: TailscaleState, until: Waiting["until"]): boolean =>
  until === "on" ? state._tag === "on" && !state.public : state._tag !== "on";

type Busy = "checking" | "turning-on" | "turning-off" | null;

type Pairing =
  | { readonly _tag: "idle" }
  | { readonly _tag: "starting" }
  | Awaited<ReturnType<ShellIntents["startPairing"]>>;

/** Tailscale as the server last read it, kept while Settings is open. */
export interface TailscaleReading {
  /** Null until it is read, and where the server does not answer, as an older one does not. */
  readonly status: TailscaleStatus | null;
  /** Reads it; a read under way is joined. Null without an answer, which keeps what was read. */
  readonly read: () => Promise<TailscaleStatus | null>;
  /** What a change answered. */
  readonly keep: (status: TailscaleStatus) => void;
}

/**
 * Reads Tailscale as Settings opens, and again when the connection comes
 * back: its card is then whole when Devices shows, and the search offers it
 * only where the server has it.
 */
export function useTailscale(
  ask: TailscaleIntents["status"] | undefined,
  connected: boolean,
): TailscaleReading {
  const [status, keep] = useState<TailscaleStatus | null>(null);
  const reading = useRef<Promise<TailscaleStatus | null> | null>(null);
  const read = useCallback(() => {
    if (ask === undefined) return Promise.resolve(null);
    reading.current ??= ask().then((next) => {
      reading.current = null;
      if (next !== null) keep(next);
      return next;
    });
    return reading.current;
  }, [ask]);
  useEffect(() => {
    if (connected) void read();
  }, [connected, read]);
  return { status, read, keep };
}

export function TailscaleReach({
  tailscale,
  reading,
  here,
  connected,
  onStartPairing,
  initial,
}: {
  readonly tailscale: Pick<TailscaleIntents, "turnOn" | "turnOff">;
  readonly reading: TailscaleReading;
  /** The bots run on this computer, in the desktop app. */
  readonly here: boolean;
  readonly connected: boolean;
  readonly onStartPairing: ShellIntents["startPairing"];
  /** What shows at first, for the gallery. */
  readonly initial?: {
    readonly awaited?: Waiting;
    readonly pairing?: Pairing;
  };
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const { status, read: ask, keep } = reading;
  const [busy, setBusy] = useState<Busy>(null);
  const [awaited, setAwaited] = useState<Waiting | null>(initial?.awaited ?? null);
  const [problem, setProblem] = useState<"unreachable" | { readonly detail: string } | null>(null);
  const [pairing, setPairing] = useState<Pairing>(initial?.pairing ?? { _tag: "idle" });

  /** Reads Tailscale again, which settles what was waited for. */
  const read = useCallback(
    () =>
      ask().then((next) => {
        if (next !== null) {
          setProblem(null);
          setAwaited((now) => (now !== null && arrived(next.state, now.until) ? null : now));
        }
        return next;
      }),
    [ask],
  );

  /** Check again: the same read, which says so when it does not get an answer. */
  const check = () => {
    if (busy !== null) return;
    setBusy("checking");
    void read().then((next) => {
      setBusy(null);
      if (next === null) setProblem("unreachable");
    });
  };

  // Read when the card opens, and again when the connection comes back.
  useEffect(() => {
    if (connected) void read();
  }, [connected, read]);

  // Read again when the operator comes back from installing or signing in, elsewhere.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible") void read();
    };
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [read]);

  // Every two seconds, only while a command the operator runs is awaited.
  useEffect(() => {
    if (awaited === null) return;
    const timer = window.setInterval(() => void read(), POLL_MILLIS);
    return () => window.clearInterval(timer);
  }, [awaited, read]);

  const turn = (on: boolean) => {
    if (busy !== null) return;
    setBusy(on ? "turning-on" : "turning-off");
    setProblem(null);
    void (on ? tailscale.turnOn() : tailscale.turnOff()).then((turned) => {
      setBusy(null);
      if (turned === null) return setProblem("unreachable");
      keep(turned.status);
      switch (turned._tag) {
        case "done":
          return;
        case "run-yourself":
          return setAwaited({ command: turned.command, until: on ? "on" : "off" });
        case "failed":
          return setProblem({ detail: turned.detail });
      }
    });
  };

  const pair = () => {
    if (pairing._tag === "starting") return;
    setPairing({ _tag: "starting" });
    void onStartPairing().then(setPairing);
  };

  // Nothing of Tailscale on a server that does not read it.
  if (status === null) return null;
  const { state, system } = status;
  const step = awaited === null ? stepOf(state) : 2;

  return (
    <SettingAnchor setting="tailscale">
      <Section title={t("tailscale.title")}>
        <div className="flex flex-col gap-3 rounded-md border border-border p-4">
          {state._tag !== "on" && (
            <p className="text-xs text-pretty text-muted-foreground">
              {t(here ? "tailscale.what.here" : "tailscale.what.there")}
            </p>
          )}
          {step !== null && <StepRail current={step} />}
          <div
            key={awaited === null ? state._tag : "awaited"}
            className="swap-in flex flex-col gap-3"
          >
            {awaited === null ? (
              <StateBody
                state={state}
                system={system}
                here={here}
                busy={busy}
                pairing={pairing}
                onCheck={check}
                onTurn={turn}
                onPair={pair}
              />
            ) : (
              <AwaitedCommand
                awaited={awaited}
                system={system}
                here={here}
                onCancel={() => setAwaited(null)}
              />
            )}
          </div>
          <div role="status" className="flex flex-col gap-1 empty:hidden">
            {problem === "unreachable" && (
              <p className="text-xs text-blocked">{t("tailscale.unreachable")}</p>
            )}
            {problem !== null && problem !== "unreachable" && (
              <>
                <p className="text-xs text-blocked">{t("tailscale.changeFailed")}</p>
                <p className="font-mono text-2xs break-words text-muted-foreground">
                  {problem.detail}
                </p>
              </>
            )}
          </div>
        </div>
      </Section>
    </SettingAnchor>
  );
}

/** Get Tailscale, Sign in, Connect, Pair: the ones done, and the one the operator is on. */
function StepRail({ current }: { readonly current: number }) {
  const { t } = usePresentation().i18n;
  return (
    <ol aria-label={t("tailscale.steps")} className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {STEPS.map((key, index) => {
        const done = index < current;
        const label = t(key);
        return (
          <li
            key={key}
            aria-current={index === current ? "step" : undefined}
            className={cn(
              "flex items-center gap-1.5 text-2xs",
              index === current ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "flex size-4 items-center justify-center rounded-pill border text-[0.625rem] tabular-nums",
                done
                  ? "border-transparent bg-success text-background"
                  : index === current
                    ? "border-foreground"
                    : "border-border",
              )}
            >
              {done ? <Icon icon={CheckIcon} size="xs" /> : index + 1}
            </span>
            {done ? (
              <>
                <span aria-hidden>{label}</span>
                <span className="sr-only">{t("tailscale.step.done", { step: label })}</span>
              </>
            ) : (
              <span>{label}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** One line of where Tailscale stands, after a dot of its tone. */
function Line({
  tone,
  children,
}: {
  readonly tone: "waiting" | "done" | "blocked" | "quiet";
  readonly children: ReactNode;
}) {
  return (
    <p className="flex items-start gap-2 text-sm text-pretty">
      <span
        aria-hidden
        className={cn(
          "mt-1.5 size-2 shrink-0 rounded-pill",
          tone === "done" && "bg-success",
          tone === "waiting" && "bg-waiting",
          tone === "blocked" && "bg-blocked",
          tone === "quiet" && "bg-muted-foreground/60",
        )}
      />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}

/** A page of Tailscale's, opened outside the app. */
function PageButton({
  href,
  primary = false,
  children,
}: {
  readonly href: string;
  readonly primary?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Button
      size="sm"
      variant={primary ? "primary" : "ghost"}
      render={<a href={href} target="_blank" rel="noreferrer" />}
    >
      {children}
      <Icon icon={ExternalLinkIcon} size="sm" />
    </Button>
  );
}

function Actions({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-2">{children}</div>;
}

function StateBody({
  state,
  system,
  here,
  busy,
  pairing,
  onCheck,
  onTurn,
  onPair,
}: {
  readonly state: TailscaleState;
  readonly system: TailscaleSystem;
  readonly here: boolean;
  readonly busy: Busy;
  readonly pairing: Pairing;
  readonly onCheck: () => void;
  readonly onTurn: (on: boolean) => void;
  readonly onPair: () => void;
}) {
  const { t } = usePresentation().i18n;
  const checking = busy === "checking";
  const check = (
    <Button size="sm" aria-disabled={busy !== null} onClick={() => busy === null && onCheck()}>
      {checking ? t("tailscale.checking") : t("tailscale.check")}
    </Button>
  );
  const command = (line: string) => (
    <CommandLine command={line} copyLabel={t("tailscale.command.copy")} />
  );
  const linux = system === "linux";
  switch (state._tag) {
    case "unsupported":
      return (
        <Line tone="quiet">
          {t(
            state.reason === "serves-https"
              ? "tailscale.unsupported.https"
              : "tailscale.unsupported.address",
          )}
        </Line>
      );
    case "not-installed":
      return (
        <>
          <Line tone="quiet">{t(here ? "tailscale.missing.here" : "tailscale.missing.there")}</Line>
          <Actions>
            <PageButton primary href={TAILSCALE_PAGES.download[system]}>
              {t("tailscale.get")}
            </PageButton>
            {check}
          </Actions>
          <p className="text-2xs text-muted-foreground">{t("tailscale.comeBack")}</p>
        </>
      );
    case "not-running":
      return (
        <>
          {linux && !state.daemon ? (
            <>
              <Line tone="waiting">{t("tailscale.noService")}</Line>
              {command("sudo systemctl enable --now tailscaled")}
            </>
          ) : linux ? (
            <>
              <Line tone="waiting">{t("tailscale.off.linux")}</Line>
              {command("sudo tailscale up")}
            </>
          ) : (
            <Line tone="waiting">{t(here ? "tailscale.off.here" : "tailscale.off.there")}</Line>
          )}
          <Actions>{check}</Actions>
        </>
      );
    case "signed-out":
      return (
        <>
          <Line tone="waiting">
            {t(here ? "tailscale.signedOut.here" : "tailscale.signedOut.there")}
          </Line>
          {state.signInUrl === null && linux && (
            <>
              <p className="text-2xs text-muted-foreground">{t("tailscale.signIn.command")}</p>
              {command("sudo tailscale up")}
            </>
          )}
          <Actions>
            {state.signInUrl !== null && (
              <PageButton primary href={state.signInUrl}>
                {t("tailscale.signIn")}
              </PageButton>
            )}
            {check}
          </Actions>
        </>
      );
    case "needs-approval":
      return (
        <>
          <Line tone="waiting">{t("tailscale.approval")}</Line>
          <Actions>
            <PageButton primary href={TAILSCALE_PAGES.machines}>
              {t("tailscale.approve")}
            </PageButton>
            {check}
          </Actions>
        </>
      );
    case "outdated":
      return (
        <>
          <div className="flex flex-col gap-1 rounded-md bg-waiting-surface px-3 py-2 text-waiting">
            <p className="text-sm font-medium">{t("tailscale.outdated.title")}</p>
            <p className="text-xs text-pretty">
              {t("tailscale.outdated", {
                version: state.version,
                minimum: TAILSCALE_MINIMUM_VERSION,
              })}
            </p>
          </div>
          {linux && (
            <>
              <p className="text-2xs text-muted-foreground">{t("tailscale.update.command")}</p>
              {command("sudo tailscale update")}
            </>
          )}
          <Actions>
            {!linux && (
              <PageButton primary href={TAILSCALE_PAGES.download[system]}>
                {t("tailscale.update")}
              </PageButton>
            )}
            {check}
          </Actions>
        </>
      );
    case "https-off":
      return (
        <>
          <div className="flex flex-col gap-1 rounded-md bg-waiting-surface px-3 py-2 text-waiting">
            <p className="text-sm font-medium">{t("tailscale.https.title")}</p>
            <p className="text-xs text-pretty">{t("tailscale.https")}</p>
          </div>
          <Actions>
            <PageButton primary href={TAILSCALE_PAGES.dns}>
              {t("tailscale.https.open")}
            </PageButton>
            {check}
          </Actions>
        </>
      );
    case "off": {
      const connecting = busy === "turning-on";
      return (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t("tailscale.ready.machine")}</dt>
            <dd className="min-w-0 truncate">{state.machine}</dd>
            <dt className="text-muted-foreground">{t("tailscale.ready.address")}</dt>
            <dd className="min-w-0 font-mono text-xs leading-5 wrap-anywhere">{state.origin}</dd>
          </dl>
          <p className="text-2xs text-pretty text-muted-foreground">
            {t("tailscale.ready.public")}
          </p>
          <Actions>
            <Button
              size="sm"
              variant="primary"
              aria-disabled={busy !== null}
              onClick={() => busy === null && onTurn(true)}
            >
              {connecting ? t("tailscale.connecting") : t("tailscale.connect")}
            </Button>
            <PageButton href={TAILSCALE_PAGES.machines}>{t("tailscale.rename")}</PageButton>
          </Actions>
        </>
      );
    }
    case "ports-taken":
      return (
        <>
          <Line tone="blocked">{t("tailscale.portsTaken")}</Line>
          <Actions>{check}</Actions>
        </>
      );
    case "failed":
      return (
        <>
          <Line tone="blocked">{t("tailscale.failed")}</Line>
          <p className="font-mono text-2xs break-words text-muted-foreground">{state.detail}</p>
          <Actions>{check}</Actions>
        </>
      );
    case "on":
      return (
        <On
          origin={state.origin}
          isPublic={state.public}
          busy={busy}
          pairing={pairing}
          onTurn={onTurn}
          onPair={onPair}
        />
      );
  }
}

/** The settled card: the address, a phone to pair at it, and turning it off. */
function On({
  origin,
  isPublic,
  busy,
  pairing,
  onTurn,
  onPair,
}: {
  readonly origin: ServerOrigin;
  readonly isPublic: boolean;
  readonly busy: Busy;
  readonly pairing: Pairing;
  readonly onTurn: (on: boolean) => void;
  readonly onPair: () => void;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const shown = pairing._tag === "started" ? pairing : null;
  return (
    <>
      <Line tone={isPublic ? "blocked" : "done"}>{t("tailscale.on", { address: origin })}</Line>
      {isPublic ? (
        <p className="text-xs text-pretty text-blocked">{t("tailscale.public")}</p>
      ) : (
        <p className="text-2xs text-pretty text-muted-foreground">{t("tailscale.on.who")}</p>
      )}
      {shown !== null && (
        <div className="swap-in flex flex-col gap-3 border-t border-border pt-3">
          <p className="text-xs text-pretty text-muted-foreground">{t("tailscale.pair.steps")}</p>
          <div className="flex flex-wrap items-start gap-4">
            <PairingQr
              text={encodeLink({ server: origin, code: shown.code })}
              label={t("settings.pair.qr", { address: origin })}
            />
            <dl className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
              <dt className="text-2xs text-muted-foreground">{t("tailscale.pair.address")}</dt>
              <dd className="font-mono text-xs wrap-anywhere">{origin}</dd>
              <dt className="pt-1 text-2xs text-muted-foreground">{t("tailscale.pair.code")}</dt>
              <dd className="font-mono text-lg tracking-wider">{typedCode(shown.code)}</dd>
              <dd className="pt-1 text-2xs text-muted-foreground">
                {t("settings.pair.expires", { time: clockTime(shown.expiresAt, ctx) })}
              </dd>
            </dl>
          </div>
        </div>
      )}
      {pairing._tag === "failed" && (
        <p role="alert" className="text-xs text-blocked">
          {t("settings.pair.failed")}
        </p>
      )}
      <Actions>
        {isPublic ? (
          <Button
            size="sm"
            variant="primary"
            aria-disabled={busy !== null}
            onClick={() => busy === null && onTurn(true)}
          >
            {busy === "turning-on" ? t("tailscale.connecting") : t("tailscale.private")}
          </Button>
        ) : (
          <Button
            size="sm"
            variant={shown === null ? "primary" : "secondary"}
            aria-disabled={pairing._tag === "starting"}
            onClick={onPair}
          >
            {shown === null ? t("tailscale.pair") : t("tailscale.pair.again")}
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-disabled={busy !== null}
          onClick={() => busy === null && onTurn(false)}
        >
          {busy === "turning-off" ? t("tailscale.turningOff") : t("tailscale.turnOff")}
        </Button>
      </Actions>
    </>
  );
}

/** The one command only an administrator may run, while J3 Bots waits for Tailscale to take it. */
function AwaitedCommand({
  awaited,
  system,
  here,
  onCancel,
}: {
  readonly awaited: Waiting;
  readonly system: TailscaleSystem;
  readonly here: boolean;
  readonly onCancel: () => void;
}) {
  const { t } = usePresentation().i18n;
  const lead: KeyWith =
    system === "windows"
      ? "tailscale.command.windows"
      : here
        ? "tailscale.command.here"
        : "tailscale.command.there";
  return (
    <>
      <p className="text-sm text-pretty">{t(lead)}</p>
      <CommandLine command={awaited.command} copyLabel={t("tailscale.command.copy")} />
      <Line tone="waiting">
        <span className="text-muted-foreground">{t("tailscale.command.waiting")}</span>
      </Line>
      <Actions>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {t("tailscale.cancel")}
        </Button>
      </Actions>
      <p className="text-2xs text-pretty text-muted-foreground">{t("tailscale.command.why")}</p>
    </>
  );
}
