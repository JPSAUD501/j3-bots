// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsSave } from "@j3-bots/client-runtime";
import { useSaveFailed } from "@j3-bots/client-runtime/react";
import type { SettingDefinition } from "@j3-bots/client-runtime/settings";
import { type WebSettingId, webSettings } from "@j3-bots/client-runtime/settings/web";
import { ChevronRightIcon } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { useI18n } from "../../app/context";
import { cn } from "../../lib/cn";
import { Section } from "../SettingsSection";
import { Icon } from "../ui/icon";
import { Segmented } from "../ui/segmented";
import { Select } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingAnchor } from "./found";
import { useOffered } from "./offered";
import { placeKey, type SettingsAsked } from "./place";

// The rows every page of Settings is made of. Each takes the setting it is
// for, whose definition gives its words and says whether it is offered: a
// setting this window does not offer has no row.

/** Why a setting's last change went back, once its save failed while its page showed. */
export function useSaveProblem<Changes extends object>(
  save: SettingsSave<Changes>,
  ...fields: ReadonlyArray<keyof Changes>
): string | null {
  const { t } = useI18n();
  return useSaveFailed(save, ...fields) ? t("settings.saveFailed") : null;
}

/** Said once on a page whose settings the server keeps, while it cannot be told of a change. */
export function OfflineLine({ connected }: { readonly connected: boolean }) {
  const { t } = useI18n();
  return connected ? null : (
    <p className="text-xs text-muted-foreground">{t("settings.save.offline")}</p>
  );
}

interface RowProps {
  readonly setting: WebSettingId;
  /** In place of the definition's own, where the line depends on what is chosen. */
  readonly hint?: string | undefined;
  /** Why the last change went back; null while there is nothing to say. */
  readonly problem?: string | null | undefined;
  /** What belongs to the setting and shows under it. */
  readonly children?: ReactNode;
}

interface RowIds {
  readonly label: string;
  readonly control: string;
  /** Undefined where the row has no hint. */
  readonly hint: string | undefined;
}

/**
 * A setting's row: its name and what it does, then its control at the end.
 * Where the two do not fit side by side, the control takes a line of its own,
 * whole. `labels` names one field, as a label does; without it the name is
 * the group's.
 */
export function SettingRow({
  setting,
  hint: ownHint,
  problem = null,
  labels = false,
  fit = "field",
  renderControl,
  children,
}: RowProps & {
  readonly labels?: boolean;
  /** `field` gives the control a field's width; `content` only what it needs. */
  readonly fit?: "field" | "content";
  /** Left out where the setting is the list under its name. */
  readonly renderControl?: (ids: RowIds) => ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  if (!useOffered(setting)) return null;
  const definition: Pick<SettingDefinition<never>, "label" | "hint"> = webSettings[setting];
  const hint = ownHint ?? (definition.hint === undefined ? undefined : t(definition.hint));
  const ids: RowIds = {
    label: `${id}-label`,
    control: `${id}-control`,
    hint: hint === undefined ? undefined : `${id}-hint`,
  };
  const Label = labels ? "label" : "span";
  return (
    <SettingAnchor setting={setting} className="flex flex-col gap-1.5 py-1">
      <div
        className={cn(
          "flex gap-x-4 gap-y-2",
          fit === "field" && "flex-wrap",
          // A switch stands beside the name, not halfway down what the setting does.
          fit === "field" || hint === undefined ? "items-center" : "items-start",
        )}
      >
        <span
          className={cn(
            "flex min-w-0 flex-col gap-0.5",
            // The name keeps the room left on their line; alone on its own, the control fills it.
            fit === "field" ? "grow-999 basis-56" : "flex-1",
          )}
        >
          <Label
            id={ids.label}
            {...(labels ? { htmlFor: ids.control } : undefined)}
            className="text-sm"
          >
            {t(definition.label)}
          </Label>
          {hint !== undefined && (
            <span id={ids.hint} className="text-2xs text-pretty text-muted-foreground">
              {hint}
            </span>
          )}
        </span>
        {renderControl !== undefined && (
          <span
            data-setting-control=""
            className={cn("flex min-w-0", fit === "field" ? "grow basis-56" : "shrink-0")}
          >
            {renderControl(ids)}
          </span>
        )}
      </div>
      {children}
      {/* Exposed while empty, so a failure that arrives later is announced. */}
      <p role="status" className="text-xs text-blocked empty:sr-only">
        {problem}
      </p>
    </SettingAnchor>
  );
}

/**
 * A setting that is a group of its own, as a choice whose options need a line
 * each: its name is the group's heading.
 */
export function SettingsGroup({ setting, problem = null, children }: Omit<RowProps, "hint">) {
  const { t } = useI18n();
  if (!useOffered(setting)) return null;
  const { label, hint }: Pick<SettingDefinition<never>, "label" | "hint"> = webSettings[setting];
  return (
    <SettingAnchor setting={setting}>
      <Section title={t(label)} {...(hint === undefined ? undefined : { description: t(hint) })}>
        {children}
        <p role="status" className="text-xs text-blocked empty:sr-only">
          {problem}
        </p>
      </Section>
    </SettingAnchor>
  );
}

/** A setting that is on or off. */
export function SettingSwitch({
  checked,
  readOnly = false,
  onChange,
  ...row
}: RowProps & {
  readonly checked: boolean;
  readonly readOnly?: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <SettingRow
      {...row}
      labels
      fit="content"
      renderControl={(ids) => (
        <Switch
          id={ids.control}
          checked={checked}
          readOnly={readOnly}
          aria-describedby={ids.hint}
          onCheckedChange={onChange}
        />
      )}
    />
  );
}

export interface SettingOption<Value> {
  readonly value: Value;
  readonly label: string;
}

/** Whether a key moves a closed list to another option: an arrow, or a letter of the option's name. */
const steps = ({ key, altKey, ctrlKey, metaKey }: KeyboardEvent): boolean =>
  !altKey &&
  !ctrlKey &&
  !metaKey &&
  (/^(Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down))$/.test(key) ||
    (key.length === 1 && key !== " "));

/**
 * A choice from a list. One picked from the open list is made at once. A
 * closed list changes under the keyboard at each option it passes on the way
 * to another, so there the choice is made as the person leaves it, presses
 * Enter or closes Settings.
 */
export function SettingSelect<Value extends string | number>({
  value,
  options,
  hint,
  readOnly = false,
  onChange,
  ...row
}: Omit<RowProps, "hint"> & {
  readonly value: Value;
  readonly options: ReadonlyArray<SettingOption<Value>>;
  /** In place of the definition's own, for the option the list shows. */
  readonly hint?: (shown: Value) => string;
  readonly readOnly?: boolean;
  readonly onChange: (value: Value) => void;
}) {
  /** The option the keyboard is at, not chosen yet; null while the list shows the one that holds. */
  const [passing, setPassing] = useState<Value | null>(null);
  const stepping = useRef(false);
  const settle = () => {
    if (passing === null) return;
    setPassing(null);
    if (passing !== value) onChange(passing);
  };
  // Settings can close with the list still in focus, which leaves it without a blur.
  const settleOnLeaving = useEffectEvent(settle);
  useEffect(() => () => settleOnLeaving(), []);
  const shown = passing ?? value;
  return (
    <SettingRow
      {...row}
      hint={hint?.(shown)}
      labels
      renderControl={(ids) => (
        <Select
          id={ids.control}
          value={shown}
          aria-readonly={readOnly}
          aria-describedby={ids.hint}
          onKeyDown={(event) => {
            stepping.current = steps(event);
            if (event.key === "Enter") settle();
          }}
          onKeyUp={() => {
            stepping.current = false;
          }}
          onBlur={settle}
          onChange={(event) => {
            const picked = options.find((each) => String(each.value) === event.currentTarget.value);
            if (picked === undefined || readOnly) return;
            if (stepping.current) return setPassing(picked.value);
            setPassing(null);
            onChange(picked.value);
          }}
        >
          {options.map((each) => (
            <option key={each.value} value={each.value}>
              {each.label}
            </option>
          ))}
        </Select>
      )}
    />
  );
}

/** A choice of two or three short words, all of them in view. */
export function SettingChoice<Value extends string>({
  value,
  options,
  disabled = false,
  onChange,
  ...row
}: RowProps & {
  readonly value: Value;
  readonly options: ReadonlyArray<SettingOption<Value>>;
  readonly disabled?: boolean;
  readonly onChange: (value: Value) => void;
}) {
  return (
    <SettingRow
      {...row}
      renderControl={(ids) => (
        <Segmented
          value={value}
          options={options}
          onChange={onChange}
          labelledBy={ids.label}
          disabled={disabled}
        />
      )}
    />
  );
}

/**
 * The way to a place one level down: its name, how it stands, and the chevron
 * that says it opens. Focus comes back to it with the page.
 */
export function PlaceLink({
  to,
  label,
  hint,
  value,
  start,
  onOpen,
}: {
  readonly to: SettingsAsked;
  readonly label: string;
  readonly hint?: ReactNode;
  readonly value?: ReactNode;
  /** What stands before the name, as a service's tile. */
  readonly start?: ReactNode;
  readonly onOpen: (place: SettingsAsked) => void;
}) {
  return (
    <button
      type="button"
      data-place={placeKey(to)}
      onClick={() => onOpen(to)}
      className="pressable pressable-row -mx-2 flex min-h-11 min-w-0 items-center gap-3 rounded-md px-2 py-2 text-start hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
    >
      {start}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm text-pretty wrap-break-word">{label}</span>
        {hint !== undefined && (
          <span className="text-2xs text-pretty text-muted-foreground">{hint}</span>
        )}
      </span>
      {value !== undefined && (
        <span className="shrink-0 text-xs text-muted-foreground">{value}</span>
      )}
      <Icon icon={ChevronRightIcon} className="text-muted-foreground rtl:-scale-x-100" />
    </button>
  );
}
