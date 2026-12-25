// SPDX-License-Identifier: AGPL-3.0-or-later
import { releaseName } from "@j3-bots/client-runtime";
import type { Language } from "@j3-bots/contracts";
import { layout } from "@j3-bots/design-tokens";
import {
  type Block,
  type Feature,
  type Media,
  mediaUrl,
  type ReleaseNotes,
  blockKey,
  spansOf,
} from "@j3-bots/i18n/release-notes";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useVideoPlayer, VideoView } from "expo-video";
import { ChevronDown, ChevronRight, MapPin, Pause, Play, Sparkles } from "lucide-react-native";
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Image, Linking, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SwitchRow, Section } from "../components/form.tsx";
import { Icon } from "../components/Icon.tsx";
import { useI18n } from "../i18n.ts";
import { useReducedMotionSetting } from "../motion.ts";
import type { Navigation } from "../navigation.tsx";
import { PressScale } from "../press.tsx";
import { displaySpacing, Text } from "../text.tsx";
import { SettingAnchor } from "../settings/found.tsx";
import { SettingSwitch } from "../settings/rows.tsx";
import { useUpdatePromptOpen } from "./UpdatePrompt.tsx";
import { NoticeRow } from "./UpdateNotice.tsx";
import { useWhatsNew } from "./whatsNew.ts";

// "What's new" on the phone (decision 0124): a screen of each release's
// notes, newest first, with their pictures and clips. It opens by itself once,
// the first time the roster shows after the server updated to a release with
// notes, unless the operator turned that off; the roster shows only past the
// first run and a pairing, and it waits while the update prompt is up. Until
// it is opened, a quiet line over the roster says "New in 0.18"; Settings'
// About always opens it, with the choice of whether it opens by itself.

const RELEASES = "https://github.com/JPSAUD501/j3-bots/releases";

/** A note's text, with its code set as code. */
function NoteText({ text, className }: { readonly text: string; readonly className: string }) {
  return (
    <Text className={className}>
      {spansOf(text).map((span) =>
        span.code ? (
          <Text key={span.at} face="mono">
            {span.text}
          </Text>
        ) : (
          span.text
        ),
      )}
    </Text>
  );
}

/** How large a picture or a clip shows: the column's width, at most half its pixels. */
const frameOf = (media: Media) => ({
  width: "100%" as const,
  maxWidth: media.width / 2,
  aspectRatio: media.width / media.height,
  alignSelf: "center" as const,
});

/** The screen's scrolling, which tells a clip when it comes into view. */
interface Scrolling {
  readonly listen: (listener: () => void) => () => void;
}
const ScrollingContext = createContext<Scrolling | null>(null);

/**
 * A clip, muted and looping, loaded and playing while it is in view, unless
 * motion is reduced: then its first frame waits for a press of Play. Either
 * way it can be paused and played again, and one that can't load says so.
 */
function Clip({
  media,
  version,
  locale,
  onFailed,
}: {
  readonly media: Extract<Media, { kind: "video" }>;
  readonly version: ReleaseNotes["version"];
  readonly locale: Language;
  readonly onFailed: () => void;
}) {
  const { t } = useI18n();
  const reduced = useReducedMotionSetting();
  const scrolling = useContext(ScrollingContext);
  const { height: screen } = useWindowDimensions();
  const frame = useRef<ComponentRef<typeof View>>(null);
  const [inView, setInView] = useState(false);
  const [reached, setReached] = useState(false);
  const [started, setStarted] = useState(false);
  // What the person chose with the button; until then, motion decides.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const wanted = chosen ?? reduced === false;
  const playing = wanted && inView;
  const measure = useCallback(() => {
    frame.current?.measureInWindow((_x, y, _width, height) => {
      const seen = height > 0 && y < screen && y + height > 0;
      setInView(seen);
      if (seen) setReached(true);
    });
  }, [screen]);
  useEffect(() => scrolling?.listen(measure), [scrolling, measure]);
  const player = useVideoPlayer(reached ? mediaUrl(version, media.file) : null, (made) => {
    made.loop = true;
    made.muted = true;
  });
  useEffect(() => {
    const status = player.addListener("statusChange", (change) => {
      if (change.status === "error") onFailed();
    });
    const play = player.addListener("playingChange", (change) => {
      if (change.isPlaying) setStarted(true);
    });
    return () => {
      status.remove();
      play.remove();
    };
  }, [player, onFailed]);
  useEffect(() => {
    if (playing) player.play();
    else player.pause();
  }, [playing, player]);
  const label = t(wanted ? "whatsNew.pause" : "whatsNew.play");
  return (
    <View
      ref={frame}
      onLayout={measure}
      style={frameOf(media)}
      className="overflow-hidden rounded-lg border border-border bg-muted"
    >
      <VideoView
        player={player}
        nativeControls={false}
        contentFit="contain"
        accessibilityLabel={media.alt[locale]}
        style={{ flex: 1 }}
      />
      {!started && (
        <Image
          source={{ uri: mediaUrl(version, media.poster) }}
          accessibilityIgnoresInvertColors
          onError={onFailed}
          style={{ position: "absolute", width: "100%", height: "100%" }}
        />
      )}
      {chosen === null && reduced === true ? (
        <PressScale
          depth="round"
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => setChosen(true)}
          className="absolute inset-0 items-center justify-center"
        >
          <View className="size-12 items-center justify-center rounded-pill bg-background">
            <Icon icon={Play} size="lg" color="foreground" />
          </View>
        </PressScale>
      ) : (
        reduced !== null && (
          <PressScale
            depth="round"
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={() => setChosen(!wanted)}
            className="absolute right-1 bottom-1 size-11 items-center justify-center"
          >
            <View className="size-8 items-center justify-center rounded-pill bg-background">
              <Icon icon={wanted ? Pause : Play} color="foreground" />
            </View>
          </PressScale>
        )
      )}
    </View>
  );
}

/** A feature's picture or clip, its place held while it loads; what it shows, when it can't. */
function Figure({
  media,
  version,
  locale,
}: {
  readonly media: Media;
  readonly version: ReleaseNotes["version"];
  readonly locale: Language;
}) {
  const [failed, setFailed] = useState(false);
  const fail = useCallback(() => setFailed(true), []);
  if (failed)
    return (
      <View
        style={frameOf(media)}
        className="items-center justify-center rounded-lg border border-border bg-muted p-4"
      >
        <Text className="text-center text-sm text-muted-foreground">{media.alt[locale]}</Text>
      </View>
    );
  if (media.kind === "video")
    return <Clip media={media} version={version} locale={locale} onFailed={fail} />;
  return (
    <Image
      source={{ uri: mediaUrl(version, media.file) }}
      accessible
      accessibilityLabel={media.alt[locale]}
      accessibilityIgnoresInvertColors
      onError={fail}
      resizeMode="contain"
      style={frameOf(media)}
      className="rounded-lg border border-border bg-muted"
    />
  );
}

function FeatureView({
  feature,
  version,
  locale,
}: {
  readonly feature: Feature;
  readonly version: ReleaseNotes["version"];
  readonly locale: Language;
}) {
  return (
    <View className="gap-3">
      <Text accessibilityRole="header" className="text-base font-semibold text-foreground">
        {feature.title[locale]}
      </Text>
      {feature.body.map((paragraph) => (
        <NoteText
          key={paragraph.en}
          text={paragraph[locale]}
          className="text-sm leading-relaxed text-foreground"
        />
      ))}
      {feature.media !== undefined && (
        <Figure media={feature.media} version={version} locale={locale} />
      )}
      {feature.where !== undefined && (
        <View className="flex-row items-start gap-1.5">
          <Icon icon={MapPin} size="sm" color="accent-muted-foreground" />
          <NoteText
            text={feature.where[locale]}
            className="min-w-0 flex-1 text-sm text-muted-foreground"
          />
        </View>
      )}
    </View>
  );
}

/** "Updating" and "Known limits": for whoever runs the server, lighter. */
function Blocks({
  blocks,
  locale,
}: {
  readonly blocks: ReadonlyArray<Block>;
  readonly locale: Language;
}) {
  return (
    <View className="gap-3 pt-3">
      {blocks.map((block) => {
        if ("heading" in block)
          return (
            <Text key={blockKey(block)} className="pt-1 text-sm font-medium text-foreground">
              {block.heading[locale]}
            </Text>
          );
        if ("text" in block)
          return (
            <NoteText
              key={blockKey(block)}
              text={block.text[locale]}
              className="text-sm text-muted-foreground"
            />
          );
        return (
          <View key={blockKey(block)} className="gap-2">
            {block.list.map((item) => (
              <View key={item.text.en} className="gap-1.5">
                <NoteText
                  text={`•  ${item.text[locale]}`}
                  className="text-sm text-muted-foreground"
                />
                {item.items?.map((sub) => (
                  <NoteText
                    key={sub.en}
                    text={`◦  ${sub[locale]}`}
                    className="ps-4 text-sm text-muted-foreground"
                  />
                ))}
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
}

/** A part closed until tapped. */
function Closed({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <View className="rounded-lg border border-border px-4 py-3">
      <PressScale
        depth="row"
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        className="min-h-8 flex-row items-center gap-2"
      >
        <Icon icon={open ? ChevronDown : ChevronRight} color="accent-muted-foreground" />
        <Text className="text-sm font-medium text-foreground">{title}</Text>
      </PressScale>
      {open && children}
    </View>
  );
}

function Release({ notes, locale }: { readonly notes: ReleaseNotes; readonly locale: Language }) {
  const { t } = useI18n();
  return (
    <View className="gap-8">
      <View className="gap-3">
        <Text
          accessibilityRole="header"
          face="display"
          className="text-2xl text-foreground"
          style={{ letterSpacing: displaySpacing(24) }}
        >
          {t("whatsNew.release", { version: releaseName(notes.version) })}
        </Text>
        <NoteText text={notes.summary[locale]} className="text-base text-muted-foreground" />
      </View>
      {notes.hero !== undefined && (
        <Figure media={notes.hero} version={notes.version} locale={locale} />
      )}
      <View className="gap-1 rounded-lg bg-muted p-4">
        <Text className="pb-1 text-xs font-semibold uppercase text-muted-foreground">
          {t("whatsNew.highlights")}
        </Text>
        {notes.highlights.map((highlight) => (
          <View key={highlight.text.en} className="flex-row items-start gap-2 py-1">
            <Icon icon={Sparkles} size="sm" color="accent-muted-foreground" />
            <NoteText
              text={highlight.text[locale]}
              className="min-w-0 flex-1 text-sm text-foreground"
            />
          </View>
        ))}
      </View>
      {notes.areas.map((area) => (
        <View key={area.title.en} className="gap-6">
          <Text
            accessibilityRole="header"
            className="border-b border-border pb-2 text-lg font-semibold text-foreground"
          >
            {area.title[locale]}
          </Text>
          {area.features.map((feature) => (
            <FeatureView
              key={feature.title.en}
              feature={feature}
              version={notes.version}
              locale={locale}
            />
          ))}
        </View>
      ))}
      <View className="gap-2">
        <Closed title={t("whatsNew.updating")}>
          <Blocks blocks={notes.updating} locale={locale} />
        </Closed>
        <Closed title={t("whatsNew.limits")}>
          <Blocks blocks={notes.limits} locale={locale} />
        </Closed>
      </View>
    </View>
  );
}

/** Each release's notes, the ones it opens on first, the earlier ones closed. Seeing it drops the mark. */
export function WhatsNewScreen() {
  const { t, locale } = useI18n();
  const insets = useSafeAreaInsets();
  const { view, open, setOpenAfterUpdate } = useWhatsNew();
  // Seeing it loads its notes and drops the mark, and drops a newer one that comes while it is open.
  useEffect(() => {
    open();
  }, [open]);
  useEffect(() => {
    if (view.mark !== null) open();
  }, [view.mark, open]);
  const listeners = useRef(new Set<() => void>());
  const scrolling = useMemo<Scrolling>(
    () => ({
      listen: (listener) => {
        listeners.current.add(listener);
        return () => listeners.current.delete(listener);
      },
    }),
    [],
  );
  const releases = view.notes._tag === "read" ? view.notes.releases : [];
  const opened = releases.filter((release) => view.fresh.includes(release.version));
  const earlier = releases.filter((release) => !view.fresh.includes(release.version));
  return (
    <ScrollingContext value={scrolling}>
      <ScrollView
        className="flex-1 bg-background"
        scrollEventThrottle={100}
        onScroll={() => {
          for (const listener of listeners.current) listener();
        }}
        contentContainerStyle={{
          width: "100%",
          maxWidth: layout.textColumn,
          alignSelf: "center",
          gap: 40,
          paddingHorizontal: 20,
          paddingTop: 16,
          paddingBottom: insets.bottom + 24,
        }}
      >
        {view.notes._tag === "unread" && (
          <Text accessibilityRole="alert" className="text-sm text-muted-foreground">
            {t("whatsNew.unread")}
          </Text>
        )}
        {opened.map((release) => (
          <Release key={release.version} notes={release} locale={locale} />
        ))}
        {earlier.length > 0 && (
          <View className="gap-2">
            <Text className="text-xs font-medium text-muted-foreground">
              {t("whatsNew.earlier")}
            </Text>
            {earlier.map((release) => (
              <Closed
                key={release.version}
                title={t("whatsNew.release", { version: releaseName(release.version) })}
              >
                <View className="pt-6">
                  <Release notes={release} locale={locale} />
                </View>
              </Closed>
            ))}
          </View>
        )}
        <View className="gap-3 border-t border-border pt-4">
          <SwitchRow
            label={t("whatsNew.openAfterUpdate")}
            value={view.openAfterUpdate}
            onChange={setOpenAfterUpdate}
          />
          <PressScale
            depth="row"
            accessibilityRole="link"
            onPress={() => void Linking.openURL(RELEASES).catch(() => undefined)}
            className="min-h-11 justify-center"
          >
            <Text className="text-sm text-muted-foreground underline">
              {t("whatsNew.allReleases")}
            </Text>
          </PressScale>
        </View>
      </ScrollView>
    </ScrollingContext>
  );
}

/**
 * The screen opening by itself once after an update, over the roster, which
 * shows only past the first run and a pairing, and not while the update
 * prompt is up. The screen marks it opened as it shows.
 */
export function WhatsNewAfterUpdate() {
  const navigation = useNavigation<Navigation>();
  const focused = useIsFocused();
  const { opensItself } = useWhatsNew().view;
  const prompting = useUpdatePromptOpen();
  const asked = useRef(false);
  useEffect(() => {
    if (!opensItself) {
      asked.current = false;
      return;
    }
    if (prompting || !focused || asked.current) return;
    asked.current = true;
    navigation.navigate("whatsNew");
  }, [opensItself, prompting, focused, navigation]);
  return null;
}

/** The line over the roster after an update, until What's new is opened. */
export function WhatsNewNotice() {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const { view, recordUse } = useWhatsNew();
  const { mark } = view;
  if (mark === null) return null;
  return (
    <NoticeRow
      text={t("whatsNew.updated", { version: releaseName(mark) })}
      hint={t("whatsNew.open")}
      onOpen={() => {
        recordUse();
        navigation.navigate("whatsNew");
      }}
    />
  );
}

/** What's new at the end of Settings' About: its row, with its mark after an update, and whether it opens by itself. */
export function WhatsNewSection() {
  const { t } = useI18n();
  const navigation = useNavigation<Navigation>();
  const { view, setOpenAfterUpdate, recordUse } = useWhatsNew();
  const { versions, mark } = view;
  if (versions.length === 0) return null;
  const title = t("whatsNew.see");
  const marked = mark === null ? null : t("whatsNew.mark", { version: releaseName(mark) });
  return (
    <Section title={t("whatsNew.title")}>
      <SettingAnchor setting="whatsNew">
        <PressScale
          depth="row"
          accessibilityRole="button"
          accessibilityLabel={marked === null ? title : `${title}, ${marked}`}
          onPress={() => {
            recordUse();
            navigation.push("whatsNew");
          }}
          className="min-h-12 flex-row items-center gap-3 rounded-lg px-3 active:bg-muted"
        >
          <Icon icon={Sparkles} size="lg" color="accent-muted-foreground" />
          <Text numberOfLines={1} className="min-w-0 flex-1 text-base text-foreground">
            {title}
          </Text>
          {marked !== null && (
            <View className="flex-row items-center gap-1.5">
              <View className="size-1.5 rounded-pill bg-accent" />
              <Text className="text-xs font-medium text-accent">{marked}</Text>
            </View>
          )}
          <Icon icon={ChevronRight} color="accent-muted-foreground" />
        </PressScale>
      </SettingAnchor>
      <SettingSwitch
        setting="whatsNewAfterUpdate"
        value={view.openAfterUpdate}
        onChange={setOpenAfterUpdate}
      />
    </Section>
  );
}
