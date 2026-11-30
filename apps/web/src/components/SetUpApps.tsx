// SPDX-License-Identifier: AGPL-3.0-or-later
import { type PairingOffer, parseServerAddress } from "@j3-bots/client-runtime";
import { clockTime } from "@j3-bots/client-runtime/presentation";
import { ServerOrigin } from "@j3-bots/contracts";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { type ReactNode, useId, useMemo, useState } from "react";
import { useI18n, usePresentation } from "../app/context";
import {
  androidSetupLink,
  androidSetupPage,
  APP_IDS,
  appDownloads,
  type Download,
  desktopSetupLink,
  releaseFilesPage,
  type SetupSystem,
  setupSystem,
} from "../live/appSetup";
import type { SettingsIntents } from "./SettingsDialog";
import { PairingQr } from "./PairingQr";
import { Section } from "./SettingsSection";
import { Button } from "./ui/button";

/** Whether the apps take `origin`: plain HTTP only at a loopback or private address, as they check it. */
const appsTake = (origin: ServerOrigin) => Result.isSuccess(parseServerAddress(origin));

const decodeOrigin = Schema.decodeUnknownOption(ServerOrigin);

/**
 * The origin an app on this same device connects at: the one this page
 * reached the server at, when the apps take it, else the first one the
 * server offers that they take.
 */
const sameDeviceOrigin = (offer: PairingOffer): ServerOrigin | null => {
  const here = Option.getOrNull(decodeOrigin(window.location.origin));
  return [...(here === null ? [] : [here]), ...offer.origins].find(appsTake) ?? null;
};

type Opening =
  | { readonly _tag: "idle" }
  | { readonly _tag: "opening" }
  | { readonly _tag: "opened" }
  | { readonly _tag: "failed"; readonly reason: "no-code" | "no-address" };

/**
 * Makes a new code each time and opens the app at the link `linkOf` makes of
 * it: a code works once, so the app opened again after it is installed gets
 * one it has not spent.
 */
function useOpenApp(
  onStartPairing: SettingsIntents["startPairing"],
  linkOf: (offer: PairingOffer) => string | null,
) {
  const [state, setState] = useState<Opening>({ _tag: "idle" });
  const open = () => {
    if (state._tag === "opening") return;
    setState({ _tag: "opening" });
    onStartPairing().then((started) => {
      if (started._tag === "failed") return setState({ _tag: "failed", reason: "no-code" });
      const link = linkOf(started);
      if (link === null) return setState({ _tag: "failed", reason: "no-address" });
      // The system asks the app to take it; the page stays where it is.
      window.location.assign(link);
      setState({ _tag: "opened" });
    });
  };
  return { state, open };
}

/**
 * Settings → Devices, Apps: setting up the desktop app on this computer and
 * the Android app on a phone, from a page already paired. Each makes a
 * pairing code and opens the app at a link with it, which the app asks the
 * operator about before it connects; where the app is not installed, the
 * release files of the server's own version install it.
 */
export function SetUpApps({
  connected,
  onStartPairing,
  serverVersion,
  inDesktopApp,
}: {
  readonly connected: boolean;
  readonly onStartPairing: SettingsIntents["startPairing"];
  /** The release the server runs, whose files install the apps; null until known. */
  readonly serverVersion: string | null;
  /** This page is the desktop app's own, which needs no desktop app set up. */
  readonly inDesktopApp: boolean;
}) {
  const { t } = useI18n();
  const system = useMemo(() => setupSystem(navigator.userAgent), []);
  const [shown, setShown] = useState<"desktop" | "android" | null>(null);
  const desktop = !inDesktopApp && (system === "linux" || system === "mac" || system === "windows");
  const desktopApp = useOpenApp(onStartPairing, (offer) => {
    const server = sameDeviceOrigin(offer);
    return server === null ? null : desktopSetupLink(APP_IDS, { server, code: offer.code });
  });
  const androidApp = useOpenApp(onStartPairing, (offer) => {
    const server = sameDeviceOrigin(offer);
    return server === null ? null : androidSetupLink(APP_IDS, { server, code: offer.code });
  });
  const androidQr = useOffer(onStartPairing);
  return (
    <Section title={t("settings.apps")}>
      {desktop && (
        <AppRow
          title={t("settings.apps.desktop")}
          hint={t("settings.apps.desktop.hint")}
          connected={connected}
          shown={shown === "desktop"}
          onShow={() => {
            setShown("desktop");
            // The press that shows how opens the app at once.
            desktopApp.open();
          }}
        >
          <DesktopSetUp app={desktopApp} system={system} serverVersion={serverVersion} />
        </AppRow>
      )}
      <AppRow
        title={t("settings.apps.android")}
        hint={t("settings.apps.android.hint")}
        connected={connected}
        shown={shown === "android"}
        onShow={() => {
          setShown("android");
          // A phone installs the app first; elsewhere, a code for the QR code.
          if (system !== "android") androidQr.next();
        }}
      >
        {system === "android" ? (
          <AndroidSteps
            downloads={serverVersion === null ? [] : appDownloads(serverVersion, "android")}
            opening={androidApp.state._tag === "opening"}
            onOpen={androidApp.open}
            problem={<OpeningProblem state={androidApp.state} />}
          />
        ) : (
          <AndroidQr offer={androidQr.offer} onNext={androidQr.next} />
        )}
      </AppRow>
    </Section>
  );
}

/** An app: what it is, and Set up, which shows how under it. */
function AppRow({
  title,
  hint,
  connected,
  shown,
  onShow,
  children,
}: {
  readonly title: string;
  readonly hint: string;
  readonly connected: boolean;
  readonly shown: boolean;
  readonly onShow: () => void;
  readonly children: ReactNode;
}) {
  const { t } = useI18n();
  const offlineId = useId();
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border px-3 py-2.5">
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm">{title}</span>
          <span className="text-2xs text-muted-foreground">{hint}</span>
        </span>
        {!shown && (
          <Button
            size="sm"
            aria-disabled={!connected}
            aria-describedby={connected ? undefined : offlineId}
            onClick={connected ? onShow : undefined}
          >
            {t("settings.apps.setUp")}
          </Button>
        )}
      </div>
      {!connected && !shown && (
        <p id={offlineId} className="text-xs text-muted-foreground">
          {t("settings.pair.offline")}
        </p>
      )}
      {shown && children}
    </div>
  );
}

/** What an attempt to open an app says when it failed. */
function OpeningProblem({ state }: { readonly state: Opening }) {
  const { t } = useI18n();
  return (
    <p role="alert" className="text-xs text-blocked empty:hidden">
      {state._tag === "failed" &&
        (state.reason === "no-code" ? t("settings.pair.failed") : t("settings.apps.noAddress"))}
    </p>
  );
}

/** The release's files for the system, best first, with the page of every other. */
function Downloads({
  downloads,
  serverVersion,
  unsigned,
}: {
  readonly downloads: ReadonlyArray<Download>;
  readonly serverVersion: string;
  readonly unsigned: boolean;
}) {
  const { t } = useI18n();
  const [first, ...more] = downloads;
  return (
    <div className="flex flex-col items-start gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {first !== undefined && (
          <Button size="sm" render={<a href={first.url} download />}>
            {t(`settings.apps.download.${first.kind}`)}
          </Button>
        )}
        {more.map((download) => (
          <Button
            key={download.url}
            size="sm"
            variant="ghost-muted"
            render={<a href={download.url} download />}
          >
            {t(`settings.apps.download.${download.kind}`)}
          </Button>
        ))}
        <Button
          size="sm"
          variant="ghost-muted"
          render={<a href={releaseFilesPage(serverVersion)} target="_blank" rel="noreferrer" />}
        >
          {t("settings.apps.otherSystems")}
        </Button>
      </div>
      {unsigned && <p className="text-2xs text-muted-foreground">{t("settings.apps.unsigned")}</p>}
    </div>
  );
}

/**
 * The desktop app on this computer, which opened as Set up was pressed,
 * asking to connect: where nothing opened, the files that install it, and
 * Open J3 Bots again.
 */
function DesktopSetUp({
  app,
  system,
  serverVersion,
}: {
  readonly app: ReturnType<typeof useOpenApp>;
  readonly system: SetupSystem;
  readonly serverVersion: string | null;
}) {
  const { t } = useI18n();
  const { state, open } = app;
  return (
    <div className="flex flex-col items-start gap-3">
      <p role="status" className="text-xs text-pretty text-muted-foreground">
        {state._tag === "opening" ? t("settings.apps.opening") : t("settings.apps.desktop.opened")}
      </p>
      {serverVersion !== null && (
        <Downloads
          downloads={appDownloads(serverVersion, system)}
          serverVersion={serverVersion}
          unsigned={system !== "linux"}
        />
      )}
      <Button size="sm" variant="outline" aria-disabled={state._tag === "opening"} onClick={open}>
        {t("settings.apps.open")}
      </Button>
      <OpeningProblem state={state} />
    </div>
  );
}

/**
 * The two steps on a phone: install the APK of the server's release, then
 * open the app at the pairing link. Shared with the page a phone opens from
 * the QR code (`AndroidSetupPage`).
 */
export function AndroidSteps({
  downloads,
  opening,
  onOpen,
  problem,
}: {
  readonly downloads: ReadonlyArray<Download>;
  readonly opening: boolean;
  /** Absent where there is no code to open the app with. */
  readonly onOpen: (() => void) | null;
  readonly problem: ReactNode;
}) {
  const { t } = useI18n();
  const apk = downloads[0];
  return (
    <ol className="flex flex-col gap-4 text-start">
      <li className="flex flex-col items-start gap-1.5">
        <span className="text-sm font-medium">1. {t("settings.apps.android.install")}</span>
        {apk !== undefined && (
          <Button size="sm" render={<a href={apk.url} download />}>
            {t("settings.apps.download.apk")}
          </Button>
        )}
        <span className="text-2xs text-pretty text-muted-foreground">
          {t("settings.apps.android.installHow")}
        </span>
      </li>
      <li className="flex flex-col items-start gap-1.5">
        <span className="text-sm font-medium">2. {t("settings.apps.android.connect")}</span>
        {onOpen !== null && (
          <Button size="sm" variant="outline" aria-disabled={opening} onClick={onOpen}>
            {opening ? t("settings.apps.opening") : t("settings.apps.open")}
          </Button>
        )}
        {problem}
      </li>
    </ol>
  );
}

type Offer =
  | { readonly _tag: "idle" }
  | { readonly _tag: "starting" }
  | ({ readonly _tag: "started" } & PairingOffer)
  | { readonly _tag: "failed" };

/** A code for the QR code, made on `next`. */
function useOffer(onStartPairing: SettingsIntents["startPairing"]) {
  const [offer, setOffer] = useState<Offer>({ _tag: "idle" });
  const next = () => {
    setOffer({ _tag: "starting" });
    onStartPairing().then(setOffer);
  };
  return { offer, next };
}

/**
 * Elsewhere than an Android phone: a QR code of the page that sets the app
 * up, for the phone's camera, at an address a phone reaches and the app
 * takes.
 */
function AndroidQr({ offer, onNext }: { readonly offer: Offer; readonly onNext: () => void }) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  if (offer._tag === "failed") {
    return <p className="text-xs text-blocked">{t("settings.pair.failed")}</p>;
  }
  if (offer._tag !== "started") {
    return <p className="text-xs text-muted-foreground">{t("settings.apps.opening")}</p>;
  }
  const server = offer.origins.find(appsTake) ?? null;
  if (server === null) {
    return <p className="text-xs text-muted-foreground">{t("settings.apps.noAddress")}</p>;
  }
  return (
    <div className="flex flex-wrap items-start gap-4">
      <PairingQr
        text={androidSetupPage({ server, code: offer.code })}
        label={t("settings.apps.android.qr", { address: server })}
      />
      <div className="flex max-w-xs min-w-0 flex-col items-start gap-1.5">
        <p className="text-xs text-pretty">{t("settings.apps.android.scan")}</p>
        <p className="text-2xs text-muted-foreground">
          {t("settings.pair.expires", { time: clockTime(offer.expiresAt, ctx) })}
        </p>
        <p className="text-2xs text-pretty text-muted-foreground">{t("settings.pair.gate")}</p>
        <Button size="sm" variant="ghost-muted" onClick={onNext}>
          {t("settings.pair.again")}
        </Button>
      </div>
    </div>
  );
}
