// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSettings } from "@j3-bots/client-runtime/react";
import { androidSettings } from "@j3-bots/client-runtime/settings/android";
import { beginEach, wordsOf } from "@j3-bots/client-runtime/settings/search";
import { deviceZoneOffer, languageName, zoneName } from "@j3-bots/client-runtime/wording";
import { DICTATION_LANGUAGES, TimeZone, VoiceLanguage } from "@j3-bots/contracts";
import { layout } from "@j3-bots/design-tokens";
import { type RouteProp, useNavigation, useRoute } from "@react-navigation/native";
import * as Schema from "effect/Schema";
import { getLocales } from "expo-localization";
import { Check } from "lucide-react-native";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Quiet, SkeletonRows } from "../components/form.tsx";
import { Icon } from "../components/Icon.tsx";
import { SearchField } from "../components/SearchField.tsx";
import { useI18n } from "../i18n.ts";
import type { Navigation, Screens } from "../navigation.tsx";
import { phoneTimeZone } from "../platform/timeZone.ts";
import { timeZones } from "../platform/timeZones.ts";
import { usePresentation } from "../presentation.tsx";
import { PressScale } from "../press.tsx";
import { Text } from "../text.tsx";
import { useChangeSetting } from "./save.ts";
import { countryShortNames, zoneCities } from "./zoneCities.ts";

/** A setting whose options are too many for a page: they have a screen, with a search over them. */
export type ListedSetting = "timeZone" | "voiceLanguage";

/** Every option of one setting, the likely ones first. A pick saves it and goes back. */
export function SettingListScreen() {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const { setting } = useRoute<RouteProp<Screens, "settingList">>().params;
  const settings = useSettings();
  const title = t(androidSettings[setting].label);
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);
  if (settings._tag !== "ready") {
    return (
      <View className="flex-1 bg-background px-5 pt-4">
        <SkeletonRows />
      </View>
    );
  }
  switch (setting) {
    case "timeZone":
      return <TimeZones chosen={settings.value.timeZone} />;
    case "voiceLanguage":
      return <DictationLanguages chosen={settings.value.voice?.language ?? "auto"} />;
  }
}

interface ListOption {
  readonly value: string;
  readonly label: string;
  /** What the search looks in, beside the label. */
  readonly words?: string;
}

/** A time zone's id as it reads: "America/Sao Paulo". */
export const zoneLabel = (zone: string): string => zone.replaceAll("_", " ");

const isTimeZone = Schema.is(TimeZone);

const countries = new Map(timeZones.map(({ id, country }) => [id, country]));

/**
 * What the language calls each zone, "Brasília Standard Time", and what people
 * call its country, to search by. Asking for all of them is slow, so it is done
 * in the moments the app has nothing else to do; null until then.
 */
function useZoneNames(zones: ReadonlyArray<string>): ReadonlyMap<string, string> | null {
  const { i18n, now } = usePresentation();
  const { locale } = i18n;
  const [read, setRead] = useState<{
    readonly locale: string;
    readonly names: ReadonlyMap<string, string>;
  } | null>(null);
  const nameOf = useEffectEvent((zone: string) => zoneName(zone, { i18n, now }));
  useEffect(() => {
    const countryNames = new Intl.DisplayNames([locale], { type: "region" });
    const names = new Map<string, string>();
    const left = [...zones];
    const step = (idle: IdleDeadline) => {
      do {
        const zone = left.pop();
        if (zone === undefined) return setRead({ locale, names });
        const country = countries.get(zone) ?? null;
        const called =
          country === null ? [] : [countryNames.of(country), countryShortNames[country]];
        names.set(zone, [nameOf(zone), ...called].join(" "));
      } while (idle.timeRemaining() > 0);
      next = requestIdleCallback(step);
    };
    let next = requestIdleCallback(step);
    return () => cancelIdleCallback(next);
  }, [zones, locale]);
  return read?.locale === locale ? read.names : null;
}

function TimeZones({ chosen }: { readonly chosen: TimeZone }) {
  const ctx = usePresentation();
  const { t, locale } = ctx.i18n;
  const change = useChangeSetting();
  const phone = deviceZoneOffer(phoneTimeZone(), ctx)?.zone ?? null;
  const zones = useMemo(
    () => [...new Set([...(phone === null ? [] : [phone]), chosen, ...countries.keys()])],
    [phone, chosen],
  );
  const names = useZoneNames(zones);
  const options = useMemo(
    () =>
      zones.map((zone) => ({
        value: zone,
        label: zoneLabel(zone),
        words: `${zoneCities(zone, locale)} ${names?.get(zone) ?? ""}`,
      })),
    [zones, names, locale],
  );
  return (
    <OptionList
      label={t("settings.timeZone.search")}
      options={options}
      complete={names !== null}
      chosen={chosen}
      detail={(zone) => {
        const name = zoneName(zone, ctx);
        return zone === phone ? t("settings.timeZone.phone", { zone: name }) : name;
      }}
      onPick={(zone) => {
        if (isTimeZone(zone)) change({ section: "profile", changes: { timeZone: zone } });
      }}
    />
  );
}

/** A language code a setting can hold, as the phone's own may not be one the providers list. */
const isLanguage = Schema.is(VoiceLanguage);

function DictationLanguages({ chosen }: { readonly chosen: VoiceLanguage }) {
  const i18n = useI18n();
  const change = useChangeSetting();
  const own = getLocales()[0]?.languageCode ?? null;
  const options = useMemo(() => {
    const named = (codes: ReadonlyArray<string>) =>
      codes
        .map((code) => ({ value: code, label: languageName(code, i18n) }))
        .sort((a, b) => a.label.localeCompare(b.label, i18n.locale));
    const first = [
      ...new Set([...(own === null ? [] : [own]), ...(chosen === "auto" ? [] : [chosen])]),
    ].filter(isLanguage);
    return [
      { value: "auto", label: i18n.t("voice.language.auto") },
      ...named(first),
      ...named(DICTATION_LANGUAGES.filter((code) => !first.includes(code))),
    ];
  }, [i18n, own, chosen]);
  return (
    <OptionList
      label={i18n.t("voice.language.search")}
      options={options}
      complete
      chosen={chosen}
      onPick={(code) => {
        if (isLanguage(code)) change({ section: "voice", changes: { language: code } });
      }}
    />
  );
}

function OptionList({
  label,
  options,
  complete,
  chosen,
  detail,
  onPick,
}: {
  /** What the search is for. */
  readonly label: string;
  readonly options: ReadonlyArray<ListOption>;
  /** Every option has its words: only then is one not found not there. */
  readonly complete: boolean;
  readonly chosen: string;
  /** The line under an option, read as its row comes on screen. */
  readonly detail?: (value: string) => string;
  readonly onPick: (value: string) => void;
}) {
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Navigation>();
  const [query, setQuery] = useState("");
  const searchable = useMemo(
    () =>
      options.map((option) => ({
        option,
        words: wordsOf(`${option.label} ${option.words ?? ""}`),
      })),
    [options],
  );
  const typed = wordsOf(query);
  const shown = searchable.flatMap(({ option, words }) =>
    beginEach(words, typed) ? [option] : [],
  );
  return (
    <View className="flex-1 bg-background">
      <View className="w-full self-center pt-3 pb-2" style={{ maxWidth: layout.textColumn }}>
        <SearchField label={label} value={query} onChange={setQuery} />
      </View>
      <FlatList
        data={shown}
        keyExtractor={({ value }) => value}
        keyboardShouldPersistTaps="handled"
        accessibilityRole="radiogroup"
        contentContainerStyle={{
          width: "100%",
          maxWidth: layout.textColumn,
          alignSelf: "center",
          paddingHorizontal: 8,
          paddingBottom: insets.bottom + 16,
        }}
        ListEmptyComponent={
          complete ? (
            <View accessibilityLiveRegion="polite" className="px-3 py-2">
              <Quiet>{t("settings.list.none", { query: query.trim() })}</Quiet>
            </View>
          ) : undefined
        }
        renderItem={({ item }) => (
          <OptionRow
            label={item.label}
            detail={detail?.(item.value)}
            selected={item.value === chosen}
            onPress={() => {
              if (item.value !== chosen) onPick(item.value);
              navigation.goBack();
            }}
          />
        )}
      />
    </View>
  );
}

function OptionRow({
  label,
  detail,
  selected,
  onPress,
}: {
  readonly label: string;
  readonly detail: string | undefined;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  return (
    <PressScale
      depth="row"
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      accessibilityHint={detail}
      onPress={onPress}
      className="min-h-12 flex-row items-center gap-3 rounded-lg px-3 py-1.5 active:bg-muted"
    >
      <View className="min-w-0 flex-1">
        <Text className="text-base text-foreground">{label}</Text>
        {detail !== undefined && detail !== label && (
          <Text className="text-xs text-muted-foreground">{detail}</Text>
        )}
      </View>
      {selected && <Icon icon={Check} color="accent-foreground" />}
    </PressScale>
  );
}
