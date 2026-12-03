// SPDX-License-Identifier: AGPL-3.0-or-later
import { releaseName, type WhatsNewView } from "@j3-bots/client-runtime";
import type { Language } from "@j3-bots/contracts";
import {
  type Block,
  type Feature,
  type Media,
  mediaUrl,
  type ReleaseNotes,
  blockKey,
  spansOf,
} from "@j3-bots/i18n/release-notes";
import { ChevronRightIcon, MapPinIcon, PauseIcon, PlayIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useI18n } from "../app/context";
import { reducedMotion } from "../lib/motion";
import { Checkbox } from "./ui/checkbox";
import { Icon } from "./ui/icon";

// The notes of each release, as What's new shows them (decision 0124): the
// release's summary and highlights, then each area's features, each with its
// picture or clip, then how to update and what is known not to work, closed.
// The releases it opens on come first and open; the earlier ones follow,
// closed. Pictures and clips load from the repository as they come into view,
// so the page reads offline, with what each one shows in their place.

const RELEASES = "https://github.com/JPSAUD501/j3-bots/releases";

/** The development server serves the media from the repository (vite.config.ts), before it reaches `main`. */
const MEDIA_ROOT = import.meta.env.DEV ? "/release-media" : undefined;

const urlOf = (version: ReleaseNotes["version"], file: string) =>
  mediaUrl(version, file, MEDIA_ROOT);

/** A note's text, with its code set as code. */
function Text({ text }: { readonly text: string }) {
  return spansOf(text).map((span) =>
    span.code ? (
      <code key={span.at} className="rounded-sm bg-muted px-1 font-mono text-[0.9em]">
        {span.text}
      </code>
    ) : (
      span.text
    ),
  );
}

/**
 * A clip plays muted and looping while it is in view, unless motion is
 * reduced: then it waits on its first frame for a press of Play. Either way
 * it can be paused and played again, and a clip that can't load says so.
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
  const video = useRef<HTMLVideoElement>(null);
  const [still] = useState(reducedMotion);
  // What the person chose with the button; until then, motion decides.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [inView, setInView] = useState(false);
  const wanted = chosen ?? !still;
  useEffect(() => {
    const element = video.current;
    if (element === null) return;
    const seen = new IntersectionObserver(([entry]) => setInView(entry?.isIntersecting === true));
    seen.observe(element);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    const element = video.current;
    if (element === null) return;
    if (wanted && inView) element.play().catch(() => undefined);
    else element.pause();
  }, [wanted, inView]);
  const toggle = (
    <button
      type="button"
      onClick={() => setChosen(!wanted)}
      aria-label={t(wanted ? "whatsNew.pause" : "whatsNew.play")}
      className={
        chosen === null && !wanted
          ? "absolute inset-0 m-auto flex size-12 items-center justify-center rounded-full bg-background/85 text-foreground shadow-raised focus-visible:outline-2 focus-visible:outline-accent"
          : "absolute end-2 bottom-2 flex size-8 items-center justify-center rounded-full bg-background/85 text-foreground shadow-raised focus-visible:outline-2 focus-visible:outline-accent"
      }
    >
      {wanted ? (
        <Icon icon={PauseIcon} />
      ) : (
        <Icon icon={PlayIcon} size="lg" className={chosen === null ? "" : ""} />
      )}
    </button>
  );
  return (
    <div className="relative">
      <video
        ref={video}
        src={urlOf(version, media.file)}
        muted
        loop
        playsInline
        preload="none"
        poster={urlOf(version, media.poster)}
        width={media.width}
        height={media.height}
        aria-label={media.alt[locale]}
        onError={onFailed}
        className="h-auto w-full"
      />
      {toggle}
    </div>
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
  return (
    <figure
      className="mx-auto w-full overflow-hidden rounded-lg border border-border bg-muted"
      style={{ aspectRatio: `${media.width} / ${media.height}`, maxWidth: media.width / 2 }}
    >
      {failed ? (
        <figcaption className="flex h-full items-center justify-center p-4 text-center text-sm text-muted-foreground">
          {media.alt[locale]}
        </figcaption>
      ) : media.kind === "image" ? (
        <img
          src={urlOf(version, media.file)}
          alt={media.alt[locale]}
          width={media.width}
          height={media.height}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="h-auto w-full"
        />
      ) : (
        <Clip media={media} version={version} locale={locale} onFailed={() => setFailed(true)} />
      )}
    </figure>
  );
}

/** A feature's place on the page, which its highlight leads to. */
const featureId = (version: string, area: number, feature: number) =>
  `release-${version}-${area}-${feature}`;

function FeatureView({
  feature,
  id,
  version,
  locale,
}: {
  readonly feature: Feature;
  readonly id: string;
  readonly version: ReleaseNotes["version"];
  readonly locale: Language;
}) {
  return (
    <article id={id} className="flex scroll-mt-4 flex-col gap-3">
      <h4 className="text-base font-semibold text-foreground">{feature.title[locale]}</h4>
      {feature.body.map((paragraph) => (
        <p key={paragraph.en} className="text-sm leading-relaxed text-foreground">
          <Text text={paragraph[locale]} />
        </p>
      ))}
      {feature.media !== undefined && (
        <Figure media={feature.media} version={version} locale={locale} />
      )}
      {feature.where !== undefined && (
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <Icon icon={MapPinIcon} size="sm" className="mt-0.5" />
          <span>
            <Text text={feature.where[locale]} />
          </span>
        </p>
      )}
    </article>
  );
}

/** "Updating" and "Known limits": for whoever runs the server, lighter, and closed. */
function Blocks({
  blocks,
  locale,
}: {
  readonly blocks: ReadonlyArray<Block>;
  readonly locale: Language;
}) {
  return (
    <div className="flex flex-col gap-3 pt-3 text-sm text-muted-foreground">
      {blocks.map((block) => {
        if ("heading" in block)
          return (
            <h5 key={blockKey(block)} className="pt-1 font-medium text-foreground">
              {block.heading[locale]}
            </h5>
          );
        if ("text" in block)
          return (
            <p key={blockKey(block)}>
              <Text text={block.text[locale]} />
            </p>
          );
        return (
          <ul key={blockKey(block)} className="flex list-disc flex-col gap-2 ps-5">
            {block.list.map((item) => (
              <li key={item.text.en}>
                <Text text={item.text[locale]} />
                {item.items !== undefined && (
                  <ul className="mt-2 flex list-[circle] flex-col gap-1.5 ps-5">
                    {item.items.map((sub) => (
                      <li key={sub.en}>
                        <Text text={sub[locale]} />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        );
      })}
    </div>
  );
}

function Closed({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <details className="group rounded-lg border border-border px-4 py-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium text-foreground [&::-webkit-details-marker]:hidden">
        <Icon
          icon={ChevronRightIcon}
          className="text-muted-foreground transition-transform group-open:rotate-90"
        />
        {title}
      </summary>
      {children}
    </details>
  );
}

function Release({ notes, locale }: { readonly notes: ReleaseNotes; readonly locale: Language }) {
  const { t } = useI18n();
  const idOf = (feature: Feature): string | null => {
    for (const [area, { features }] of notes.areas.entries()) {
      const index = features.indexOf(feature);
      if (index !== -1) return featureId(notes.version, area, index);
    }
    return null;
  };
  return (
    <section className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <h2 className="display-type text-2xl text-foreground">
          {t("whatsNew.release", { version: releaseName(notes.version) })}
        </h2>
        <p className="text-base leading-relaxed text-muted-foreground">
          <Text text={notes.summary[locale]} />
        </p>
      </header>
      {notes.hero !== undefined && (
        <Figure media={notes.hero} version={notes.version} locale={locale} />
      )}
      <nav
        aria-label={`${t("whatsNew.release", { version: releaseName(notes.version) })}: ${t("whatsNew.highlights")}`}
        className="rounded-lg bg-muted p-4"
      >
        <h3 className="pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {t("whatsNew.highlights")}
        </h3>
        <ul className="flex flex-col gap-1">
          {notes.highlights.map((highlight) => {
            const id = idOf(highlight.feature);
            return (
              <li key={highlight.text.en}>
                <a
                  href={id === null ? undefined : `#${id}`}
                  onClick={(event) => {
                    if (id === null) return;
                    event.preventDefault();
                    document.getElementById(id)?.scrollIntoView({
                      behavior: reducedMotion() ? "auto" : "smooth",
                      block: "start",
                    });
                  }}
                  className="flex items-start gap-2 rounded-sm py-1 text-sm text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <Icon
                    icon={ChevronRightIcon}
                    size="sm"
                    className="mt-0.5 text-muted-foreground"
                  />
                  <Text text={highlight.text[locale]} />
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      {notes.areas.map((area, areaIndex) => (
        <section key={area.title.en} className="flex flex-col gap-6">
          <h3 className="border-b border-border pb-2 text-lg font-semibold text-foreground">
            {area.title[locale]}
          </h3>
          {area.features.map((feature, index) => (
            <FeatureView
              key={feature.title.en}
              feature={feature}
              id={featureId(notes.version, areaIndex, index)}
              version={notes.version}
              locale={locale}
            />
          ))}
        </section>
      ))}
      <div className="flex flex-col gap-2">
        <Closed title={t("whatsNew.updating")}>
          <Blocks blocks={notes.updating} locale={locale} />
        </Closed>
        <Closed title={t("whatsNew.limits")}>
          <Blocks blocks={notes.limits} locale={locale} />
        </Closed>
      </div>
    </section>
  );
}

/** The page under What's new's title: the releases, and whether it opens by itself. */
export function ReleaseNotesPage({
  view,
  onOpenAfterUpdate,
}: {
  readonly view: WhatsNewView;
  readonly onOpenAfterUpdate: (on: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const { notes, fresh } = view;
  const releases = notes._tag === "read" ? notes.releases : [];
  const opened = releases.filter((release) => fresh.includes(release.version));
  const earlier = releases.filter((release) => !fresh.includes(release.version));
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-2xl flex-col gap-12 px-5 py-6">
        {notes._tag === "unread" && (
          <p role="alert" className="text-sm text-muted-foreground">
            {t("whatsNew.unread")}
          </p>
        )}
        {opened.map((release) => (
          <Release key={release.version} notes={release} locale={locale} />
        ))}
        {earlier.length > 0 && (
          <section className="flex flex-col gap-2">
            <h2 className="text-xs font-medium text-muted-foreground">{t("whatsNew.earlier")}</h2>
            {earlier.map((release) => (
              <Closed
                key={release.version}
                title={t("whatsNew.release", { version: releaseName(release.version) })}
              >
                <div className="pt-6">
                  <Release notes={release} locale={locale} />
                </div>
              </Closed>
            ))}
          </section>
        )}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-sm text-muted-foreground">
          <label className="flex items-center gap-2">
            <Checkbox checked={view.openAfterUpdate} onCheckedChange={onOpenAfterUpdate} />
            {t("whatsNew.openAfterUpdate")}
          </label>
          <a href={RELEASES} target="_blank" rel="noreferrer" className="hover:underline">
            {t("whatsNew.allReleases")}
          </a>
        </footer>
      </div>
    </div>
  );
}
