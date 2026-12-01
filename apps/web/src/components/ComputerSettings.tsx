// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BotId } from "@j3-bots/contracts";
import type { ComputerLinkState } from "@j3-bots/desktop-bridge/computer";
import { FolderPlusIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useBots, useI18n } from "../app/context";
import type { ComputerIntents } from "../shell/data";
import { BotAvatar } from "./avatar/BotAvatar";
import { Section, SwitchRow } from "./SettingsSection";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";

/** How often the page asks again while the link is on its way up. */
const CONNECTING_CHECK_MS = 2_000;

/**
 * Settings → This computer (decision 0143): one switch that lets bots on the
 * person's server use this computer, with what that means in plain words
 * beside it; once on, whether the link is up, the bots that may use it, and
 * the folders the file tools work in. The app keeps the switch and the
 * folders; the server keeps the bots, the primary one at first.
 */
export function ComputerSettings({ computer }: { readonly computer: ComputerIntents }) {
  const { t } = useI18n();
  const [state, setState] = useState<ComputerLinkState | null>(null);
  const [botIds, setBotIds] = useState<ReadonlyArray<BotId> | null>(null);
  const [changing, setChanging] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let shown = true;
    void computer.state().then((now) => {
      if (shown) setState(now);
    });
    return () => {
      shown = false;
    };
  }, [computer]);

  // Until the link is up, the server may not know this computer yet: asked again until it does.
  const on = state?.on === true;
  const connected = state?.connected === true;
  useEffect(() => {
    if (!on || connected) return;
    const timer = setInterval(() => {
      void computer.state().then((now) => {
        if (now !== null) setState(now);
      });
    }, CONNECTING_CHECK_MS);
    return () => clearInterval(timer);
  }, [computer, on, connected]);
  useEffect(() => {
    if (!on || !connected) return;
    let shown = true;
    void computer.bots().then((ids) => {
      if (shown && ids !== null) setBotIds(ids);
    });
    return () => {
      shown = false;
    };
  }, [computer, on, connected]);

  if (state === null || !state.available) return null;

  const change = (ask: Promise<ComputerLinkState | null>) => {
    setChanging(true);
    setFailed(false);
    void ask.then((now) => {
      setChanging(false);
      if (now === null) return setFailed(true);
      setState(now);
      if (!now.on) setBotIds(null);
    });
  };

  const chooseBots = (next: ReadonlyArray<BotId>) => {
    setChanging(true);
    setFailed(false);
    void computer.setBots(next).then((saved) => {
      setChanging(false);
      if (saved === null) return setFailed(true);
      setBotIds(saved);
    });
  };

  return (
    <>
      <Section>
        <SwitchRow
          label={t("computer.switch")}
          hint={t("computer.warning")}
          checked={state.on}
          readOnly={changing}
          onChange={(next) => change(computer.setOn(next))}
        />
        <div role="status" className="flex flex-col gap-1 empty:hidden">
          {state.on && (
            <p className="text-xs text-muted-foreground">
              {t(state.connected ? "computer.status.connected" : "computer.status.connecting")}
            </p>
          )}
          {failed && <p className="text-xs text-blocked">{t("computer.failed")}</p>}
        </div>
      </Section>
      {state.on && botIds !== null && (
        <ComputerBots botIds={botIds} changing={changing} onChoose={chooseBots} />
      )}
      {state.on && (
        <ComputerFolders
          folders={state.folders}
          changing={changing}
          onAdd={() => change(computer.addFolder())}
          onRemove={(folder) => change(computer.removeFolder(folder))}
        />
      )}
    </>
  );
}

/** The person's bots, each with a box ticked when it may use this computer. */
function ComputerBots({
  botIds,
  changing,
  onChoose,
}: {
  readonly botIds: ReadonlyArray<BotId>;
  readonly changing: boolean;
  readonly onChoose: (botIds: ReadonlyArray<BotId>) => void;
}) {
  const { t } = useI18n();
  const bots = [...useBots().values()];
  return (
    <Section title={t("computer.bots.title")}>
      <p className="text-2xs text-pretty text-muted-foreground">{t("computer.bots.hint")}</p>
      <fieldset className="flex flex-col" disabled={changing}>
        {bots.map((bot) => (
          <label
            key={bot.id}
            className="flex min-h-9 items-center gap-3 text-sm pointer-coarse:min-h-11"
          >
            <Checkbox
              checked={botIds.includes(bot.id)}
              disabled={changing}
              onCheckedChange={(chosen) =>
                onChoose(chosen ? [...botIds, bot.id] : botIds.filter((botId) => botId !== bot.id))
              }
            />
            <BotAvatar avatar={bot.profile.avatar} seed={bot.id} state="idle" size={20} still />
            <span className="min-w-0 flex-1 truncate">{bot.profile.name}</span>
          </label>
        ))}
      </fieldset>
    </Section>
  );
}

/** The folders the file tools work in, each with a way to take it away, and adding another. */
function ComputerFolders({
  folders,
  changing,
  onAdd,
  onRemove,
}: {
  readonly folders: ReadonlyArray<string>;
  readonly changing: boolean;
  readonly onAdd: () => void;
  readonly onRemove: (folder: string) => void;
}) {
  const { t } = useI18n();
  return (
    <Section title={t("computer.folders.title")}>
      <p className="text-2xs text-pretty text-muted-foreground">
        {t(folders.length === 0 ? "computer.folders.none" : "computer.folders.hint")}
      </p>
      {folders.length > 0 && (
        <ul className="flex flex-col">
          {folders.map((folder) => (
            <li key={folder} className="flex min-h-9 items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-xs" title={folder}>
                {folder}
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t("computer.folders.remove", { folder })}
                aria-disabled={changing}
                onClick={() => !changing && onRemove(folder)}
              >
                <XIcon aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div>
        <Button
          size="sm"
          variant="outline"
          aria-disabled={changing}
          onClick={() => !changing && onAdd()}
        >
          <FolderPlusIcon aria-hidden />
          {t("computer.folders.add")}
        </Button>
      </div>
    </Section>
  );
}
