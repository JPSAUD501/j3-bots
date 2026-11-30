// SPDX-License-Identifier: AGPL-3.0-or-later
import type { IntentResult } from "@j3-bots/client-runtime";
import type {
  TelegramLink,
  TelegramToken,
  TelegramTokenRefusal,
  TelegramTokenSaved,
} from "@j3-bots/contracts";
import type { KeyWith } from "@j3-bots/i18n";
import * as DateTime from "effect/DateTime";
import * as Redacted from "effect/Redacted";
import { ExternalLinkIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";
import { lineField } from "../ui/field";

/** The longest token Telegram's API takes here (`TelegramToken`). */
const MAX_TOKEN_LENGTH = 200;

const refusals: Record<TelegramTokenRefusal, KeyWith> = {
  "not-a-token": "telegram.refusal.notAToken",
  unauthorized: "telegram.refusal.unauthorized",
  unreachable: "telegram.refusal.unreachable",
  "in-use": "telegram.refusal.inUse",
};

/**
 * A link out to Telegram, as a button: Telegram's app where the system hands
 * `t.me` to it, a new tab otherwise. The desktop app sends it to the system.
 */
export function TelegramLinkButton({
  href,
  children,
  variant = "secondary",
  className,
}: {
  readonly href: string;
  readonly children: ReactNode;
  readonly variant?: "primary" | "secondary" | "outline" | "ghost";
  readonly className?: string;
}) {
  return (
    <Button
      size="sm"
      variant={variant}
      className={className}
      render={<a href={href} target="_blank" rel="noreferrer" />}
    >
      <ExternalLinkIcon aria-hidden />
      {children}
    </Button>
  );
}

/** That an action did not go through, where it was taken. */
export function FailedLine({ className }: { readonly className?: string }) {
  const { t } = useI18n();
  return (
    <p role="alert" className={cn("text-xs text-blocked", className)}>
      {t("telegram.failed")}
    </p>
  );
}

/**
 * One action on Telegram the person takes at a time: whether it is under
 * way, and whether the last one failed. `run` does nothing while one is.
 */
export function useTelegramAction() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = <A,>(action: () => Promise<IntentResult<A>>, onDone?: (value: A) => void) => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    void action().then((result) => {
      setBusy(false);
      if (result._tag === "failed") setFailed(true);
      else onDone?.(result.value);
    });
  };
  return { busy, failed, run };
}

/**
 * A link that opens Telegram at a step only the person can take there, held
 * until it expires (`TelegramLink`), when it is gone and a new one is asked for.
 */
export function useHeldLink() {
  const [link, setLink] = useState<TelegramLink | null>(null);
  useEffect(() => {
    if (link === null) return;
    const left = DateTime.toEpochMillis(link.expiresAt) - Date.now();
    const timer = window.setTimeout(() => setLink(null), Math.max(0, left));
    return () => window.clearTimeout(timer);
  }, [link]);
  return [link, setLink] as const;
}

/**
 * Where the person pastes a bot token from BotFather. It is a password field,
 * so the token is never on screen, and it empties once Telegram took the
 * token: a saved token is never shown again. Telegram's refusal says why in
 * place.
 */
export function TokenField({
  onSave,
  onSaved,
}: {
  readonly onSave: (token: TelegramToken) => Promise<IntentResult<TelegramTokenSaved>>;
  readonly onSaved?: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const whyId = useId();
  const [text, setText] = useState("");
  const [refused, setRefused] = useState<TelegramTokenRefusal | null>(null);
  const { busy, failed, run } = useTelegramAction();
  const token = text.trim();
  const save = () => {
    if (token === "") return;
    run(
      () => onSave(Redacted.make(token)),
      (saved) => {
        if (saved._tag === "refused") {
          setRefused(saved.reason);
          return;
        }
        setText("");
        setRefused(null);
        onSaved?.();
      },
    );
  };
  return (
    <form
      className="flex w-full flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <label htmlFor={id} className="text-xs text-muted-foreground">
        {t("telegram.token.label")}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={MAX_TOKEN_LENGTH}
          value={text}
          readOnly={busy}
          placeholder={t("telegram.token.placeholder")}
          aria-invalid={refused !== null}
          aria-describedby={refused !== null ? whyId : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setRefused(null);
          }}
          className={cn(lineField, "min-w-0 flex-1 font-mono")}
        />
        <Button
          type="submit"
          size="sm"
          className="self-center"
          aria-disabled={busy || token === ""}
        >
          {busy ? t("telegram.token.saving") : t("telegram.token.save")}
        </Button>
      </div>
      {refused !== null && (
        <p id={whyId} role="alert" className="text-xs text-blocked">
          {t(refusals[refused])}
        </p>
      )}
      {failed && <FailedLine />}
    </form>
  );
}
