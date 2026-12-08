// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserSite } from "@j3-bots/contracts";
import type {
  ChromeLinkBrowser,
  ChromeLinkKind,
  ChromeLinkUnlinked,
} from "@j3-bots/desktop-bridge/chromeLink";
import { useState } from "react";
import { useI18n } from "../../app/context";
import {
  type DesktopChromeLink,
  desktopChromeLink,
  useChromeLink,
} from "../../live/desktopChromeLink";
import { CommandLine } from "../CommandLine";
import { Section, SwitchRow } from "../SettingsSection";
import { Button } from "../ui/button";
import { SkeletonRows } from "../ui/skeleton";

/** Each browser by the name it goes by, which no language translates. */
const BROWSER_NAMES: Record<ChromeLinkKind, string> = {
  chrome: "Chrome",
  edge: "Edge",
  brave: "Brave",
  chromium: "Chromium",
};

/** A linked browser by its name and, when the person named its profile, the profile's: "Chrome · Work". */
const linkedName = (browser: ChromeLinkBrowser) =>
  browser.name === ""
    ? BROWSER_NAMES[browser.browser]
    : `${BROWSER_NAMES[browser.browser]} · ${browser.name}`;

/**
 * In the desktop app, J3 Link for Chrome (decision 0141): the person's own
 * Chrome, Edge or Brave, signed in to the sites they share there as J3 Bots
 * is. Until it is set up, what it does and the button that sets it up; then
 * the steps to load it, which stay at hand under the browsers once one is
 * linked. Each linked browser shows its sites, whether its bookmarks and
 * history are kept in step (decision 0171), and can be unlinked here. A
 * browser unlinked asks the person, once, whether J3 Bots keeps its sites'
 * sign-ins.
 */
export function ChromeLinkSection(props: {
  readonly connected: boolean;
  readonly onSignOutSite: (site: BrowserSite) => Promise<boolean>;
}) {
  return desktopChromeLink === null ? null : (
    <LinkedBrowsers bridge={desktopChromeLink} {...props} />
  );
}

function LinkedBrowsers({
  bridge,
  connected,
  onSignOutSite,
}: {
  readonly bridge: DesktopChromeLink;
  readonly connected: boolean;
  readonly onSignOutSite: (site: BrowserSite) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const state = useChromeLink(bridge);
  const [settingUp, setSettingUp] = useState(false);
  const setUp = () => {
    if (settingUp) return;
    setSettingUp(true);
    void bridge.ask({ _tag: "setUp" }).finally(() => setSettingUp(false));
  };
  const title = t("desktopBrowser.chromeLink.title");
  if (state === null)
    return (
      <Section title={title}>
        <SkeletonRows count={1} />
      </Section>
    );
  if (state.bundled === null) return null;
  return (
    <Section title={title}>
      {state.unlinked.map((unlinked) => (
        <UnlinkedCard
          key={unlinked.id}
          unlinked={unlinked}
          connected={connected}
          onSignOutSite={onSignOutSite}
          settle={() => void bridge.ask({ _tag: "settled", id: unlinked.id })}
        />
      ))}
      {!state.setUp ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm">{t("desktopBrowser.chromeLink.lead")}</p>
          <p className="text-2xs text-muted-foreground">{t("desktopBrowser.chromeLink.bots")}</p>
          <Button size="sm" aria-disabled={settingUp} onClick={setUp}>
            {t("desktopBrowser.chromeLink.setUp")}
          </Button>
        </div>
      ) : (
        <>
          {state.browsers.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {state.browsers.map((browser) => (
                <LinkedRow
                  key={browser.id}
                  browser={browser}
                  revoke={() => void bridge.ask({ _tag: "revoke", id: browser.id })}
                  update={setUp}
                  setSync={(change) =>
                    void bridge.ask({ _tag: "setSync", id: browser.id, ...change })
                  }
                />
              ))}
            </ul>
          )}
          {state.browsers.length === 0 ? (
            <Steps openFolder={setUp} />
          ) : (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                {t("desktopBrowser.chromeLink.another")}
              </summary>
              <div className="pt-3">
                <Steps openFolder={setUp} />
              </div>
            </details>
          )}
        </>
      )}
    </Section>
  );
}

/** How to load J3 Link in a browser, in the order the person does it. */
function Steps({ openFolder }: { openFolder: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm">
        <li className="flex flex-col gap-1.5">
          <span>{t("desktopBrowser.chromeLink.step.extensions")}</span>
          <CommandLine
            command="chrome://extensions"
            copyLabel={t("desktopBrowser.chromeLink.copyAddress")}
          />
        </li>
        <li>{t("desktopBrowser.chromeLink.step.developerMode")}</li>
        <li className="flex flex-col items-start gap-1.5">
          <span>{t("desktopBrowser.chromeLink.step.loadUnpacked")}</span>
          <Button size="sm" onClick={openFolder}>
            {t("desktopBrowser.chromeLink.openFolder")}
          </Button>
        </li>
        <li>{t("desktopBrowser.chromeLink.step.share")}</li>
      </ol>
      <p className="text-2xs text-muted-foreground">{t("desktopBrowser.chromeLink.bots")}</p>
      <p className="text-2xs text-muted-foreground">{t("desktopBrowser.chromeLink.google")}</p>
    </div>
  );
}

/**
 * A linked browser: its name, whether it is connected now, its sites,
 * Unlink, and whether its bookmarks and history are kept in step, which the
 * person changes while it is connected.
 */
function LinkedRow({
  browser,
  revoke,
  update,
  setSync,
}: {
  browser: ChromeLinkBrowser;
  revoke: () => void;
  update: () => void;
  setSync: (change: { readonly bookmarks: boolean } | { readonly history: boolean }) => void;
}) {
  const { t } = useI18n();
  const name = linkedName(browser);
  const fixed = !browser.connected || !browser.syncable;
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border px-3 py-2">
      <div className="flex items-center gap-3">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm">{name}</span>
          <span className="text-2xs text-muted-foreground">
            {t(
              browser.connected
                ? "desktopBrowser.chromeLink.connected"
                : "desktopBrowser.chromeLink.notConnected",
            )}
          </span>
        </span>
        <Button
          size="sm"
          aria-label={t("desktopBrowser.chromeLink.unlink.label", { browser: name })}
          onClick={revoke}
        >
          {t("desktopBrowser.chromeLink.unlink")}
        </Button>
      </div>
      <p className="text-2xs text-muted-foreground">
        {browser.sites.length === 0
          ? t("desktopBrowser.chromeLink.noSites", { browser: name })
          : browser.sites.join(", ")}
      </p>
      {browser.outdated && (
        <div className="flex flex-col items-start gap-1.5">
          <p className="text-2xs">{t("desktopBrowser.chromeLink.outdated", { browser: name })}</p>
          <Button size="sm" onClick={update}>
            {t("desktopBrowser.chromeLink.openFolder")}
          </Button>
        </div>
      )}
      <div className="flex flex-col gap-3 border-t border-border pt-2">
        <SwitchRow
          label={t("desktopBrowser.chromeLink.bookmarks")}
          hint={t("desktopBrowser.chromeLink.bookmarks.hint", { browser: name })}
          checked={browser.bookmarks}
          readOnly={fixed}
          onChange={(bookmarks) => setSync({ bookmarks })}
        />
        <SwitchRow
          label={t("desktopBrowser.chromeLink.history")}
          hint={t("desktopBrowser.chromeLink.history.hint", { browser: name })}
          checked={browser.history}
          readOnly={fixed}
          onChange={(history) => setSync({ history })}
        />
      </div>
    </li>
  );
}

/** A browser unlinked: whether J3 Bots keeps the sign-ins of the sites it shared. */
function UnlinkedCard({
  unlinked,
  connected,
  onSignOutSite,
  settle,
}: {
  unlinked: ChromeLinkUnlinked;
  connected: boolean;
  onSignOutSite: (site: BrowserSite) => Promise<boolean>;
  settle: () => void;
}) {
  const { t } = useI18n();
  const [signingOut, setSigningOut] = useState<"idle" | "pending" | "failed">("idle");
  const name = BROWSER_NAMES[unlinked.browser];
  const signOut = () => {
    if (!connected || signingOut === "pending") return;
    setSigningOut("pending");
    void Promise.all(unlinked.sites.map(onSignOutSite)).then((done) => {
      if (done.every(Boolean)) settle();
      else setSigningOut("failed");
    });
  };
  return (
    <div role="group" className="flex flex-col gap-2 rounded-md border border-border px-3 py-2">
      <p className="text-sm">{t("desktopBrowser.chromeLink.unlinked", { browser: name })}</p>
      <p className="text-2xs text-muted-foreground">{unlinked.sites.join(", ")}</p>
      <span role="alert" className="text-2xs text-blocked empty:hidden">
        {signingOut === "failed" && t("desktopBrowser.chromeLink.signOutFailed")}
      </span>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={settle}>
          {t("desktopBrowser.chromeLink.keep")}
        </Button>
        <Button
          size="sm"
          variant="destructive-outline"
          aria-disabled={!connected || signingOut === "pending"}
          onClick={signOut}
        >
          {t("desktopBrowser.chromeLink.signOut")}
        </Button>
      </div>
    </div>
  );
}
