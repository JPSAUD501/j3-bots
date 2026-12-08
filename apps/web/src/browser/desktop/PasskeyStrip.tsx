// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopBrowserCommand, DesktopBrowserTab } from "@j3-bots/desktop-bridge";
import type { KeyWith } from "@j3-bots/i18n";
import { KeyRoundIcon } from "lucide-react";
import { useI18n } from "../../app/context";
import { Button } from "../../components/ui/button";
import { PageStrip } from "./PageStrip";
import { Icon } from "../../components/ui/icon";

// The page in front waits for a passkey or a security key, and Chromium's own
// dialog for one never shows in the app (decision 0145). The strip says, in
// one line, who asks and that only a security key works here, and the
// person cancels it, as they would that dialog: the page is told no and
// offers its other ways in.

/** The site that asks, drawn apart from the words around it. */
interface Site {
  readonly name: string;
}

export function PasskeyStrip({
  tab,
  passkey,
  command,
}: {
  readonly tab: DesktopBrowserTab;
  readonly passkey: NonNullable<DesktopBrowserTab["passkey"]>;
  readonly command: (command: DesktopBrowserCommand) => void;
}) {
  const { t, parts } = useI18n();
  const cancel = () => command({ _tag: "endPasskey", tab: tab.ref });
  const site: Site = {
    name: passkey.site === "" ? t("desktopBrowser.passkey.thisSite") : passkey.site,
  };
  const key: KeyWith<"site"> =
    passkey.use === "sign-in" ? "desktopBrowser.passkey.signIn" : "desktopBrowser.passkey.register";
  return (
    <PageStrip
      icon={<Icon icon={KeyRoundIcon} />}
      label={t("desktopBrowser.passkey.label")}
      onDismiss={cancel}
      live
      actions={
        <Button size="sm" onClick={cancel}>
          {t("desktopBrowser.passkey.cancel")}
        </Button>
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
      <span className="ms-1.5 text-muted-foreground">{t("desktopBrowser.passkey.how")}</span>
    </PageStrip>
  );
}
