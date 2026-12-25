// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingDefinition } from "@j3-bots/client-runtime/settings";
import {
  androidSettings,
  type AndroidSettingId,
  type AndroidSettingsContext,
} from "@j3-bots/client-runtime/settings/android";
import { useNavigation } from "@react-navigation/native";
import { ChevronRight } from "lucide-react-native";
import { type ReactNode, use, useState } from "react";
import { View } from "react-native";
import { FocusTarget } from "../components/focusTarget.ts";
import { ChoiceRow, Problem, Quiet, Section, SwitchRow } from "../components/form.tsx";
import { Icon } from "../components/Icon.tsx";
import { Sheet } from "../components/Sheet.tsx";
import { useI18n } from "../i18n.ts";
import type { Navigation, SettingsPagePlace } from "../navigation.tsx";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { SettingAnchor } from "./found.tsx";

// Settings' rows, each named by its definition, so what the search finds and
// what the page says are one thing.

/** A setting's name and the line under it. */
function useSettingWords(setting: AndroidSettingId) {
  const { t } = useI18n();
  const { label, hint }: SettingDefinition<AndroidSettingsContext> = androidSettings[setting];
  return { label: t(label), hint: hint === undefined ? undefined : t(hint) };
}

/** A part of a page that is one setting, under its name. */
export function SettingSection({
  setting,
  apart,
  children,
}: {
  readonly setting: AndroidSettingId;
  readonly apart?: boolean;
  readonly children: ReactNode;
}) {
  const { label } = useSettingWords(setting);
  return (
    <SettingAnchor setting={setting} section>
      <Section title={label} {...(apart === undefined ? {} : { apart })}>
        {children}
      </Section>
    </SettingAnchor>
  );
}

/** A setting that is on or off, with why it was not saved under it. */
export function SettingSwitch({
  setting,
  hint,
  value,
  readOnly = false,
  failed = false,
  onChange,
}: {
  readonly setting: AndroidSettingId;
  /** What the line under its name says in place of its own. */
  readonly hint?: string;
  readonly value: boolean;
  readonly readOnly?: boolean;
  readonly failed?: boolean;
  readonly onChange: (value: boolean) => void;
}) {
  const { t } = useI18n();
  const words = useSettingWords(setting);
  const shownHint = hint ?? words.hint;
  return (
    <SettingAnchor setting={setting}>
      <View className="gap-1">
        <SwitchRow
          label={words.label}
          {...(shownHint === undefined ? {} : { hint: shownHint })}
          value={value}
          readOnly={readOnly}
          onChange={onChange}
        />
        <Problem>{failed ? t("settings.saveFailed") : null}</Problem>
      </View>
    </SettingAnchor>
  );
}

/** A row that opens something: its name, what is chosen there now, and the way in. */
export function OpenRow({
  label,
  value,
  disabled = false,
  onPress,
}: {
  readonly label: string;
  readonly value?: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const target = use(FocusTarget);
  return (
    <PressScale
      ref={target}
      depth="row"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={value === undefined ? undefined : { text: value }}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`-mx-2 min-h-12 flex-row items-center gap-3 rounded-lg px-2 py-1.5 active:bg-muted-strong ${disabled ? "opacity-50" : ""}`}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base text-foreground">{label}</Text>
        {value !== undefined && <Text className="text-sm text-muted-foreground">{value}</Text>}
      </View>
      <Icon icon={ChevronRight} color="accent-muted-foreground" />
    </PressScale>
  );
}

/** The way to a page of Settings one level down. */
export function PlaceRow({
  to,
  label,
  value,
}: {
  readonly to: SettingsPagePlace;
  readonly label: string;
  readonly value?: string;
}) {
  const navigation = useNavigation<Navigation>();
  return (
    <OpenRow
      label={label}
      {...(value === undefined ? {} : { value })}
      onPress={() => navigation.push("settingsPage", to)}
    />
  );
}

/** One option of a setting. */
export interface SettingOption<Value> {
  readonly value: Value;
  readonly label: string;
  readonly description?: string;
  readonly unavailable?: boolean;
}

/** The most options a page shows as they are; more are a row that opens them. */
const SHOWN = 3;

/** A setting with a few options, one of them chosen. */
export function SettingChoice<Value extends string | number | null>({
  setting,
  hint,
  value,
  options,
  readOnly = false,
  failed = false,
  onChange,
}: {
  readonly setting: AndroidSettingId;
  readonly hint?: string;
  readonly value: Value;
  readonly options: ReadonlyArray<SettingOption<Value>>;
  readonly readOnly?: boolean;
  readonly failed?: boolean;
  readonly onChange: (value: Value) => void;
}) {
  const { t } = useI18n();
  const words = useSettingWords(setting);
  const shownHint = hint ?? words.hint;
  return (
    <SettingAnchor setting={setting}>
      <View className="gap-1">
        <Choice
          label={words.label}
          value={value}
          options={options}
          readOnly={readOnly}
          onChange={onChange}
        />
        {shownHint !== undefined && <Quiet>{shownHint}</Quiet>}
        <Problem>{failed ? t("settings.saveFailed") : null}</Problem>
      </View>
    </SettingAnchor>
  );
}

/** The options themselves: on the page while they are few, else the one chosen, in a row that opens them all. */
export function Choice<Value extends string | number | null>({
  label,
  value,
  options,
  readOnly,
  onChange,
}: {
  readonly label: string;
  /** Undefined while none of the options is chosen. */
  readonly value: Value | undefined;
  readonly options: ReadonlyArray<SettingOption<Value>>;
  readonly readOnly: boolean;
  readonly onChange: (value: Value) => void;
}) {
  const target = use(FocusTarget);
  const [open, setOpen] = useState(false);
  const rows = (pick: (value: Value) => void) => (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} className="gap-1">
      {options.map((option) => (
        <ChoiceRow
          key={String(option.value)}
          kind="one"
          label={option.label}
          {...(option.description === undefined ? {} : { description: option.description })}
          selected={option.value === value}
          unavailable={readOnly || option.unavailable === true}
          onPress={() => pick(option.value)}
        />
      ))}
    </View>
  );
  if (options.length <= SHOWN) {
    return (
      <>
        <Text ref={target} className="text-base text-foreground">
          {label}
        </Text>
        {rows(onChange)}
      </>
    );
  }
  const chosen = options.find((option) => option.value === value)?.label;
  return (
    <>
      <OpenRow
        label={label}
        {...(chosen === undefined ? {} : { value: chosen })}
        disabled={readOnly}
        onPress={() => setOpen(true)}
      />
      <Sheet open={open} title={label} onClose={() => setOpen(false)}>
        {rows((picked) => {
          setOpen(false);
          onChange(picked);
        })}
      </Sheet>
    </>
  );
}
