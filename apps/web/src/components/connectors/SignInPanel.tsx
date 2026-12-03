// SPDX-License-Identifier: AGPL-3.0-or-later
import { clockTime } from "@j3-bots/client-runtime/presentation";
import type { ConnectorSignIn } from "@j3-bots/client-runtime/react";
import { signInProblemText } from "@j3-bots/client-runtime/wording";
import { ExternalLinkIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { usePresentation } from "../../app/context";
import { Button } from "../ui/button";
import { LineField } from "./parts";
import { Icon } from "../ui/icon";

/**
 * A connector's sign-in as it goes: the page it opened in the browser, and
 * a way to open it again, since a browser can block it or the operator close
 * it; then, where the browser comes back to no one (`paste`), the address it
 * lands on, pasted here, with a word on the apps that need none. A sign-in
 * that ended badly says why, and starts again from `onRetry`; one stopped
 * because the secrets cannot be used points to them (`onOpenSecrets`).
 */
export function SignInPanel({
  signIn,
  onRetry,
  onOpenSecrets,
}: {
  signIn: ConnectorSignIn;
  onRetry: () => void;
  onOpenSecrets: () => void;
}) {
  const ctx = usePresentation();
  const { t } = ctx.i18n;
  const { phase } = signIn;

  switch (phase._tag) {
    case "idle":
    case "done":
      return null;
    case "starting":
      return (
        <Panel>
          <p role="status" className="text-sm">
            {t("signIn.starting")}
          </p>
        </Panel>
      );
    case "finishing":
      return (
        <Panel>
          <p role="status" className="text-sm">
            {t("signIn.finishing")}
          </p>
        </Panel>
      );
    case "failed": {
      const secrets = phase.problem === "secrets-unavailable";
      return (
        <Panel>
          <p role="alert" className="text-sm text-blocked">
            {signInProblemText(phase.problem, ctx.i18n)}
          </p>
          <div className="flex flex-wrap gap-2">
            {secrets ? (
              <Button size="sm" variant="primary" onClick={onOpenSecrets}>
                {t("connect.openSecrets")}
              </Button>
            ) : (
              phase.problem !== "not-paired" && (
                <Button size="sm" variant="primary" onClick={onRetry}>
                  {t("signIn.retry")}
                </Button>
              )
            )}
            <Button size="sm" variant="ghost-muted" onClick={signIn.cancel}>
              {t("signIn.cancel")}
            </Button>
          </div>
        </Panel>
      );
    }
    case "waiting":
      return (
        <Panel>
          <p role="status" className="text-sm font-medium">
            {phase.route === "relay" ? t("signIn.waiting.relay") : t("signIn.waiting")}
          </p>
          {phase.route === "paste" && (
            <PasteForm refused={phase.pasteRefused} onPaste={signIn.paste} />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={signIn.openAgain}>
              {t("signIn.openAgain")}
              <Icon icon={ExternalLinkIcon} size="sm" />
            </Button>
            <Button size="sm" variant="ghost-muted" onClick={signIn.cancel}>
              {t("signIn.cancel")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("signIn.until", { time: clockTime(phase.expiresAt, ctx) })}
          </p>
        </Panel>
      );
  }
}

/**
 * Where the operator pastes the address the browser landed on, which carries
 * the sign-in's code. The field empties as it is sent, and the form lives only
 * while the sign-in waits for an address, so a new wait, after a refusal, a
 * cancel or another sign-in, starts empty.
 */
function PasteForm({ refused, onPaste }: { refused: boolean; onPaste: (address: string) => void }) {
  const { t } = usePresentation().i18n;
  const [address, setAddress] = useState("");
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setAddress("");
        onPaste(address);
      }}
    >
      <p className="text-sm text-muted-foreground">{t("signIn.paste.steps")}</p>
      <LineField
        label={t("signIn.paste.label")}
        type="url"
        mono
        value={address}
        onChange={setAddress}
        problem={refused ? t("signIn.paste.refused") : null}
      />
      <Button
        type="submit"
        size="sm"
        variant="primary"
        className="self-start"
        aria-disabled={address.trim() === ""}
      >
        {t("signIn.paste.submit")}
      </Button>
      <p className="text-xs text-muted-foreground">{t("signIn.paste.apps")}</p>
    </form>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-3 rounded-lg border border-border p-3">{children}</div>;
}
