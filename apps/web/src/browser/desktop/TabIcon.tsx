// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BrowserTabIcon } from "@j3-bots/contracts";
import type { BrowserInternalPage } from "@j3-bots/desktop-bridge";
import {
  browserCurveAt,
  browserCurves,
  browserMotion,
  browserThrobber,
  throbberArc,
} from "@j3-bots/design-tokens";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { drive, reducedMotion } from "../../components/avatar/ticker";
import { TabTile } from "./TabTile";

// A tab's icon, as Chrome's (decision 0172). While its page loads, an arc in
// the accent color spins around it: the arc alone while the site has not
// answered, then around the site's icon, drawn smaller in a circle, once the
// page has one. As the page finishes, the icon grows out to its full size.
// Under reduced motion the arc stands still and the icon is at its size at once.

/** The icon's side, in px: the site tile's. */
const SIDE = 20;
const STROKE = browserThrobber.stroke;
/** The arc's radius, its stroke inside the icon's square. */
const RADIUS = SIDE / 2 - Math.ceil(STROKE / 2);
/** The icon inside the arc: clear of the arc's stroke by a pixel. */
const INSIDE = SIDE - 2 * (STROKE + 1);
/** Grown out, the circle reaches past the square's corners. */
const OUTSIDE = Math.SQRT2 * SIDE;
/** The arc under reduced motion: three quarters of a turn, from the top. */
const STILL = { start: 270, sweep: 270 } as const;

/** An SVG path for the arc from `start` sweeping `sweep` degrees, clockwise when positive. */
const arcPath = ({ start, sweep }: { readonly start: number; readonly sweep: number }) => {
  const point = (degrees: number) => {
    const radians = (degrees * Math.PI) / 180;
    const x = SIDE / 2 + RADIUS * Math.cos(radians);
    const y = SIDE / 2 + RADIUS * Math.sin(radians);
    return `${x.toFixed(3)} ${y.toFixed(3)}`;
  };
  const large = Math.abs(sweep) > 180 ? 1 : 0;
  const clockwise = sweep > 0 ? 1 : 0;
  return `M ${point(start)} A ${RADIUS} ${RADIUS} 0 ${large} ${clockwise} ${point(start + sweep)}`;
};

/** How the icon inside is drawn for a circle of `diameter`: clipped to it, and no larger than it. */
const faceStyle = (face: HTMLElement, diameter: number) => {
  face.style.clipPath = diameter >= OUTSIDE ? "" : `circle(${(diameter / 2).toFixed(2)}px)`;
  face.style.scale = diameter >= SIDE ? "" : String(diameter / SIDE);
};

export function TabIcon({
  url,
  title,
  icon,
  internal,
  loading,
  waiting,
}: {
  readonly url: string;
  readonly title: string;
  readonly icon: BrowserTabIcon | null;
  /** The app's own page it shows, whose mark stands for a site's icon. */
  readonly internal: BrowserInternalPage | null;
  readonly loading: boolean;
  /** The site has not answered yet: the arc alone. */
  readonly waiting: boolean;
}) {
  const arc = useRef<SVGPathElement>(null);
  const face = useRef<HTMLSpanElement>(null);
  // The icon grows out once a load ends; a tab that was not loading shows it as it is.
  const [growing, setGrowing] = useState(false);
  const [was, setWas] = useState(loading);
  if (was !== loading) {
    setWas(loading);
    setGrowing(!loading && icon !== null);
  }

  useEffect(() => {
    if (!loading) return;
    const path = arc.current;
    if (path === null) return;
    if (reducedMotion()) {
      path.setAttribute("d", arcPath(STILL));
      return;
    }
    let elapsed = 0;
    return drive((dt) => {
      elapsed += dt * 1000;
      path.setAttribute("d", arcPath(throbberArc(elapsed)));
      return true;
    });
  }, [loading]);

  // While loading, the icon shows only once the site answered, and only a site's own: no letter.
  const showsFace = !loading || (!waiting && icon !== null);
  // The icon's element comes and goes with it, so each time it shows it is set where it belongs.
  useLayoutEffect(() => {
    const element = face.current;
    if (!showsFace || element === null) return;
    if (loading) {
      faceStyle(element, INSIDE);
      return;
    }
    if (!growing || reducedMotion()) {
      faceStyle(element, OUTSIDE);
      return;
    }
    faceStyle(element, INSIDE);
    let gone = 0;
    const length = browserMotion.iconGrow / 1000;
    return drive((dt) => {
      gone = Math.min(length, gone + dt);
      const eased = browserCurveAt(browserCurves.in, gone / length);
      faceStyle(element, INSIDE + (OUTSIDE - INSIDE) * eased);
      if (gone < length) return true;
      setGrowing(false);
      return false;
    });
  }, [loading, growing, showsFace]);

  return (
    <span aria-hidden className="relative flex size-5 shrink-0">
      {showsFace && (
        <span ref={face} className="flex size-5">
          <TabTile url={url} title={title} icon={icon} internal={internal} />
        </span>
      )}
      {loading && (
        <svg
          viewBox={`0 0 ${SIDE} ${SIDE}`}
          className="absolute inset-0 size-5 overflow-visible text-accent"
        >
          <path
            ref={arc}
            d={arcPath(throbberArc(0))}
            fill="none"
            stroke="currentColor"
            strokeWidth={STROKE}
            strokeLinecap="round"
          />
        </svg>
      )}
    </span>
  );
}
