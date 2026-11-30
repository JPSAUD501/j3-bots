// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { useI18n } from "../app/context";
import { bigFieldClass, BigButton, FirstScreen, FormProblem } from "../onboarding/parts";
import { Button } from "./ui/button";

interface ConnectFromLinkProps {
  /** The origin of the server the link names, shown as it is, for the operator to check. */
  readonly address: string;
  /** The name the device field starts with. */
  readonly defaultName: string;
  /**
   * Whether the operator already said yes, before the app kept the server:
   * pairing then goes on at once, under `defaultName`, the name they gave.
   */
  readonly confirmed: boolean;
  /**
   * Connects and pairs under `name`. Resolves with what went wrong, said
   * under the button, or null once it went through and the app moves on.
   */
  readonly onConnect: (name: string) => Promise<string | null>;
  /** Leaves the link, for the screen the app would show without it. */
  readonly onCancel: () => void;
}

/**
 * The desktop app's answer to a pairing link (`j3bots://pair`): the server it
 * names, a name for this computer, and nothing connects until the operator
 * presses Connect. A link is only ever a question: any page can ask the
 * system to open one.
 */
export function ConnectFromLink({
  address,
  defaultName,
  confirmed,
  onConnect,
  onCancel,
}: ConnectFromLinkProps) {
  const { t } = useI18n();
  const nameId = useId();
  const errorId = useId();
  const [name, setName] = useState(defaultName);
  const [state, setState] = useState<
    | { readonly _tag: "asking" }
    | { readonly _tag: "connecting" }
    | { readonly _tag: "failed"; readonly problem: string }
  >(confirmed ? { _tag: "connecting" } : { _tag: "asking" });
  const busy = state._tag === "connecting";
  const ready = name.trim() !== "" && !busy;

  const connect = (as: string) => {
    setState({ _tag: "connecting" });
    onConnect(as).then((problem) => {
      if (problem !== null) setState({ _tag: "failed", problem });
    });
  };
  // A yes given before the app kept the server goes on once, as this screen first shows.
  const went = useRef(false);
  const goOn = useEffectEvent(() => {
    if (!confirmed || went.current) return;
    went.current = true;
    connect(defaultName);
  });
  useEffect(() => goOn(), []);

  return (
    <FirstScreen title={t("links.connect.title")} body={t("links.connect.body")}>
      <p className="w-full rounded-lg bg-muted px-4 py-3 font-mono text-lg break-all text-foreground">
        {address}
      </p>
      <form
        className="flex w-full flex-col gap-4 text-start"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) connect(name.trim());
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor={nameId} className="text-sm font-medium">
            {t("pairing.deviceName")}
          </label>
          <input
            id={nameId}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            maxLength={200}
            disabled={busy}
            className={bigFieldClass}
          />
        </div>
        <BigButton
          type="submit"
          disabled={!ready}
          describedBy={state._tag === "failed" ? errorId : undefined}
        >
          {busy ? t("links.connect.connecting") : t("links.connect.submit")}
        </BigButton>
        <FormProblem id={errorId}>{state._tag === "failed" ? state.problem : null}</FormProblem>
      </form>
      <Button variant="ghost-muted" aria-disabled={busy} onClick={busy ? undefined : onCancel}>
        {t("links.connect.cancel")}
      </Button>
    </FirstScreen>
  );
}
