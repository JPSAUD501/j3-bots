// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DesktopExtension, ExtensionCommand } from "@j3-bots/desktop-bridge/extensions";
import {
  parseShortcut,
  recordedShortcut,
  reservedByBrowser,
  type RecordFault,
  type ShortcutPlatform,
  shortcutShown,
  shortcutText,
} from "@j3-bots/desktop-bridge/extensionShortcuts";
import type { KeyWith } from "@j3-bots/i18n";
import { ArrowLeftIcon, PencilIcon, PuzzleIcon, XIcon } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { useI18n } from "../../../app/context";
import { Button } from "../../../components/ui/button";
import { lineField } from "../../../components/ui/field";
import { Icon } from "../../../components/ui/icon";
import { Select } from "../../../components/ui/select";
import { cn } from "../../../lib/cn";
import { onMac } from "../controls";
import type { InternalPageProps } from "../internal/InternalPage";

// The extensions' keyboard shortcuts (decision 0179), as Chrome's
// chrome://extensions/shortcuts has them: each command an extension that
// runs has, with the keys that run it, which the person types anew or takes
// away, and, for one of the extension's own, whether it works only in the
// browser or everywhere on the computer.

const PLATFORM: ShortcutPlatform = onMac
  ? "mac"
  : /Windows/.test(navigator.userAgent)
    ? "windows"
    : "linux";

/** A command's keys as the person reads them, or null for none. */
const shown = (text: string | null): string | null => {
  if (text === null) return null;
  const shortcut = parseShortcut(text, PLATFORM, true);
  return typeof shortcut === "string" ? null : shortcutShown(shortcut, PLATFORM);
};

/** Why the keys typed are not a shortcut, in the person's words. */
const FAULTS: Readonly<Record<RecordFault, KeyWith>> = {
  ctrlAndAlt: "desktopBrowser.extensions.shortcuts.ctrlAndAlt",
  needsModifier: onMac
    ? "desktopBrowser.extensions.shortcuts.needsModifier.mac"
    : "desktopBrowser.extensions.shortcuts.needsModifier",
  needsKey: "desktopBrowser.extensions.shortcuts.needsKey",
};

export function ExtensionShortcuts({
  extensions,
  command,
  onBack,
}: {
  readonly extensions: ReadonlyArray<DesktopExtension>;
  readonly command: InternalPageProps["command"];
  readonly onBack: () => void;
}) {
  const { t } = useI18n();
  const withCommands = extensions.filter(
    (extension) => extension.running && extension.commands.length > 0,
  );
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t("desktopBrowser.extensions.shortcuts.back")}
          onClick={onBack}
        >
          <Icon icon={ArrowLeftIcon} />
        </Button>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h1 className="display-type text-xl">{t("desktopBrowser.extensions.shortcuts")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("desktopBrowser.extensions.shortcuts.description")}
          </p>
        </div>
      </header>
      {withCommands.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("desktopBrowser.extensions.shortcuts.none")}
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {withCommands.map((extension) => (
            <li
              key={extension.id}
              className="flex flex-col gap-2 rounded-lg border border-border p-3 text-sm"
            >
              <div className="flex items-center gap-3">
                {extension.icon === null ? (
                  <Icon icon={PuzzleIcon} size="lg" className="text-muted-foreground" />
                ) : (
                  <img alt="" src={extension.icon} className="size-5 shrink-0" />
                )}
                <h2 className="truncate font-medium">{extension.name}</h2>
              </div>
              {extension.commands.map((each) => (
                <CommandRow
                  key={each.name}
                  extension={extension}
                  shortcut={each}
                  command={command}
                />
              ))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CommandRow({
  extension,
  shortcut,
  command,
}: {
  readonly extension: DesktopExtension;
  readonly shortcut: ExtensionCommand;
  readonly command: InternalPageProps["command"];
}) {
  const { t } = useI18n();
  const id = useId();
  const description = shortcut.action
    ? t("desktopBrowser.extensions.shortcuts.action")
    : shortcut.description;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 ps-8">
      <span id={`${id}-what`} className="min-w-0 flex-1 basis-48">
        {description}
      </span>
      <ShortcutInput
        described={`${id}-what`}
        what={description}
        shortcut={shortcut.shortcut}
        action={shortcut.action}
        command={command}
        onChange={(text) =>
          command({
            _tag: "setExtensionShortcut",
            extension: extension.id,
            command: shortcut.name,
            shortcut: text,
          })
        }
      />
      {!shortcut.action && (
        <Select
          className="w-44"
          aria-label={t("desktopBrowser.extensions.shortcuts.scope", { command: description })}
          value={shortcut.global ? "global" : "browser"}
          onChange={(event) =>
            command({
              _tag: "setExtensionShortcutScope",
              extension: extension.id,
              command: shortcut.name,
              global: event.target.value === "global",
            })
          }
        >
          <option value="browser">{t("desktopBrowser.extensions.shortcuts.inBrowser")}</option>
          <option value="global">{t("desktopBrowser.extensions.shortcuts.global")}</option>
        </Select>
      )}
    </div>
  );
}

/**
 * A command's keys, as Chrome's shortcut field takes them: shown until the
 * person presses its pencil, then the next keys that make a shortcut, with
 * why the ones typed do not; Escape or leaving the field keeps it as it was,
 * and × takes the keys away. While it waits for keys, no extension's
 * shortcut runs.
 */
function ShortcutInput({
  described,
  what,
  shortcut,
  action,
  command,
  onChange,
}: {
  readonly described: string;
  readonly what: string;
  readonly shortcut: string | null;
  readonly action: boolean;
  readonly command: InternalPageProps["command"];
  readonly onChange: (shortcut: string | null) => void;
}) {
  const { t } = useI18n();
  const field = useRef<HTMLInputElement>(null);
  const [typing, setTyping] = useState(false);
  const [fault, setFault] = useState<string | null>(null);
  const now = shown(shortcut);

  useEffect(() => {
    if (!typing) return;
    command({ _tag: "typingExtensionShortcut", typing: true });
    field.current?.focus();
    return () => command({ _tag: "typingExtensionShortcut", typing: false });
  }, [typing, command]);

  const end = () => {
    setTyping(false);
    setFault(null);
  };

  const pressed = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!typing || event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      end();
      return;
    }
    const keys = recordedShortcut(
      {
        key: event.key,
        code: event.code,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        shift: event.shiftKey,
        alt: event.altKey,
      },
      PLATFORM,
    );
    if (typeof keys === "string") {
      setFault(t(FAULTS[keys]));
      return;
    }
    // A media key is for an extension's own command alone.
    const valid = parseShortcut(shortcutText(keys), PLATFORM, !action);
    if (typeof valid === "string") {
      setFault(t(FAULTS.needsModifier));
      return;
    }
    if (reservedByBrowser(valid, PLATFORM)) {
      setFault(
        t("desktopBrowser.extensions.shortcuts.reserved", {
          shortcut: shortcutShown(valid, PLATFORM),
        }),
      );
      return;
    }
    onChange(shortcutText(valid));
    end();
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <input
          ref={field}
          readOnly
          aria-describedby={fault === null ? undefined : `${described}-fault`}
          aria-labelledby={described}
          aria-invalid={fault !== null || undefined}
          className={cn(lineField, "w-48", typing && "outline-2 outline-accent")}
          value={typing ? "" : (now ?? "")}
          placeholder={t(
            typing
              ? "desktopBrowser.extensions.shortcuts.typing"
              : "desktopBrowser.extensions.shortcuts.notSet",
          )}
          onKeyDown={pressed}
          onBlur={end}
        />
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={t("desktopBrowser.extensions.shortcuts.edit", { command: what })}
          // The field keeps the focus the pencil would take as it is pressed.
          onMouseDown={(event) => {
            if (typing) event.preventDefault();
          }}
          onClick={() => {
            setFault(null);
            setTyping(true);
          }}
        >
          <Icon icon={PencilIcon} />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          disabled={shortcut === null}
          aria-label={t("desktopBrowser.extensions.shortcuts.clear", { command: what })}
          onClick={() => {
            onChange(null);
            end();
          }}
        >
          <Icon icon={XIcon} />
        </Button>
      </div>
      {fault !== null && (
        <p id={`${described}-fault`} role="alert" className="text-xs text-blocked">
          {fault}
        </p>
      )}
    </div>
  );
}
