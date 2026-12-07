// SPDX-License-Identifier: AGPL-3.0-or-later
import { loginMayGoTo, type Secret, type SecretId, siteOriginOf } from "@j3-bots/contracts";
import type {
  DesktopBrowserCommand,
  DesktopBrowserTab,
  DesktopSiteSignIn,
} from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import * as Option from "effect/Option";
import { KeyRoundIcon, UserRoundIcon } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useI18n } from "../../app/context";
import { useSecretsFailureText } from "../../components/secrets/parts";
import { Button } from "../../components/ui/button";
import { lineField } from "../../components/ui/field";
import { Icon } from "../../components/ui/icon";
import { cn } from "../../lib/cn";
import { hostOf } from "./loading";
import type { BrowserLogins } from "./logins";
import { PageStrip } from "./PageStrip";

// A site, or the proxy, asks for a user name and password over HTTP, as
// Chrome asks in its "Sign in" dialog (decision 0162). The strip names the
// site, says so when the connection to it is not private, and takes a login:
// one the person types, or one of theirs saved for the site, which the server
// has the app answer with, so its password never comes to this page. Cancel
// leaves the site to show its refusal.

/** This computer's own names: a plain `http:` site there is private, as Chromium counts it. */
const LOOPBACK = /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/** The site that asks, drawn apart from the words around it. */
interface Site {
  readonly name: string;
}

/** The person's logins saved for the site that asks: a proxy's are never offered. */
const savedFor = (
  logins: BrowserLogins | undefined,
  tab: DesktopBrowserTab,
  signIn: DesktopSiteSignIn,
): ReadonlyArray<Secret> => {
  if (logins === undefined || logins.signIn === null || tab.private || signIn._tag !== "site")
    return [];
  const parsed = URL.parse(signIn.origin);
  const origin = Option.getOrNull(siteOriginOf(signIn.origin));
  if (parsed === null || origin === null || !loginMayGoTo(parsed)) return [];
  return logins.saved
    .filter((secret) => secret.kind._tag === "login" && secret.kind.origins.includes(origin))
    .toSorted((a, b) => a.name.localeCompare(b.name));
};

export function SiteSignInStrip({
  tab,
  signIn,
  logins,
  command,
}: {
  readonly tab: DesktopBrowserTab;
  readonly signIn: DesktopSiteSignIn;
  /** The person's logins, which the site is offered when the server signs in with them. */
  readonly logins: BrowserLogins | undefined;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t, parts } = useI18n();
  const failureText = useSecretsFailureText();
  const id = useId();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [sending, setSending] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const saved = savedFor(logins, tab, signIn);
  const site: Site = {
    name: signIn._tag === "site" ? hostOf(signIn.origin) : signIn.host,
  };
  const key: KeyWith<"site"> =
    signIn._tag === "site" ? "desktopBrowser.signIn.site" : "desktopBrowser.signIn.proxy";
  const parsed = signIn._tag === "site" ? URL.parse(signIn.origin) : null;
  const notPrivate =
    parsed !== null && parsed.protocol === "http:" && !LOOPBACK.test(parsed.hostname);

  const cancel = () => command({ _tag: "cancelSignIn", tab: tab.ref, signIn: signIn.id });
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    command({ _tag: "answerSignIn", tab: tab.ref, signIn: signIn.id, username, password });
  };
  const signInWith = (secret: SecretId) => {
    const signInTab = logins?.signIn ?? null;
    if (signInTab === null) return;
    setSending(true);
    setWhy(null);
    void signInTab(tab.ref, secret).then((result) => {
      setSending(false);
      if (result._tag !== "done") return setWhy(failureText(result.failure));
      const outcome = result.value;
      if (outcome._tag === "signedIn" || outcome.reason === "gone") return;
      setWhy(
        outcome.reason === "held"
          ? t("desktopBrowser.logins.refused.held")
          : t("desktopBrowser.signIn.refused"),
      );
    });
  };

  return (
    <PageStrip
      icon={<Icon icon={signIn._tag === "site" ? KeyRoundIcon : UserRoundIcon} />}
      label={t("desktopBrowser.signIn.label")}
      onDismiss={cancel}
      actions={
        <>
          <Button size="sm" onClick={cancel}>
            {t("desktopBrowser.signIn.cancel")}
          </Button>
          <Button size="sm" variant="primary" type="submit" form={id} disabled={sending}>
            {t("desktopBrowser.signIn.submit")}
          </Button>
        </>
      }
      below={
        <div className="flex flex-col gap-2 pt-2 ps-9.5">
          {saved.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {saved.map((secret) => (
                <Button
                  key={secret.id}
                  size="sm"
                  disabled={sending}
                  aria-label={t("desktopBrowser.signIn.with", { name: secret.name })}
                  onClick={() => signInWith(secret.id)}
                >
                  <Icon icon={KeyRoundIcon} />
                  <span className="truncate">{secret.name}</span>
                </Button>
              ))}
            </div>
          )}
          <form id={id} className="flex flex-wrap gap-2" onSubmit={submit}>
            <input
              className={cn(lineField, "h-8 min-w-40 flex-1")}
              aria-label={t("desktopBrowser.signIn.username")}
              placeholder={t("desktopBrowser.signIn.username")}
              autoComplete="off"
              spellCheck={false}
              // The site waits on the person: the strip takes the keys, as Chrome's dialog does.
              autoFocus
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
            <input
              type="password"
              className={cn(lineField, "h-8 min-w-40 flex-1")}
              aria-label={t("desktopBrowser.signIn.password")}
              placeholder={t("desktopBrowser.signIn.password")}
              autoComplete="off"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </form>
          {why !== null && (
            <p role="status" className="text-muted-foreground">
              {why}
            </p>
          )}
        </div>
      }
    >
      {parts<KeyWith<"site">, Site>(key, { site }).map((part) =>
        typeof part === "string" ? (
          part
        ) : (
          <strong key="site" className="font-semibold">
            {part.name}
          </strong>
        ),
      )}
      {notPrivate && (
        <span className="block text-muted-foreground">{t("desktopBrowser.signIn.notPrivate")}</span>
      )}
    </PageStrip>
  );
}
