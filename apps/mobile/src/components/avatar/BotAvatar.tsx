// SPDX-License-Identifier: AGPL-3.0-or-later
import { memberStack } from "@j3-bots/client-runtime/presentation";
import type { BotProfileOf } from "@j3-bots/client-runtime/react/settled";
import type { Avatar, BotId, Room } from "@j3-bots/contracts";
import {
  AVATAR_EYE,
  avatarBlush,
  avatarBodyColor,
  avatarCaret,
  avatarEye,
  avatarHappyEye,
  type AvatarFace,
  type AvatarFrame,
  avatarFrame,
  type AvatarMatrix,
  matrixAttribute,
  type AvatarShapeName,
  avatarShapes,
  avatarShadow,
  avatarSmile,
  avatarSignals,
  type AvatarSignal,
  avatarSparkles,
  avatarSpiral,
  avatarViewBox,
  littleFace,
  motion,
  reanimatedSpring,
  resolveAvatar,
  roomPicture,
  springs,
  stage,
  avatarFace,
  avatarLife,
  type AvatarBearing,
  type AvatarPoke,
  type AvatarSim,
  avatarSeed,
  type AvatarState,
  createAvatar,
  pointerNear,
  pokeAvatar,
  plainBearing,
  plainTraits,
  restAvatar,
  restingFace,
  setAvatarBearing,
  setAvatarGlance,
  setAvatarShape,
  setAvatarState,
  stepAvatar,
  stillFace,
  teamMotion,
} from "@j3-bots/design-tokens";
import { NavigationContext } from "@react-navigation/native";
import {
  Component,
  createContext,
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { View } from "react-native";
import Animated, {
  type EntryExitAnimationFunction,
  makeMutable,
  measure,
  type SharedValue,
  useAnimatedProps,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Ellipse, G, type GProps, Path } from "react-native-svg";
import { useUniwind } from "uniwind";
import { useReducedMotion } from "../../motion.ts";
import { Text } from "../../text.tsx";
import { useColor } from "../../theme.ts";
import { finger } from "./finger.ts";
import { join } from "./scheduler.ts";

/**
 * A group placed by `matrix`, the native group's own transform prop, which
 * react-native-svg's TypeScript props leave out because its G computes it from
 * `transform`. Animated props reach the native group directly, so on the UI
 * thread the matrix is what moves it; a render from React gives the same
 * matrix to G as its `transform`.
 */
class MatrixG extends Component<GProps & { readonly matrix?: AvatarMatrix }> {
  override render() {
    const { matrix, ...props } = this.props;
    return (
      <G {...props} {...(matrix === undefined ? {} : { transform: matrixAttribute(matrix) })} />
    );
  }
}

const AnimatedG = Animated.createAnimatedComponent(MatrixG);
const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedEllipse = Animated.createAnimatedComponent(Ellipse);

const VIEW_BOX = `${avatarViewBox.x} ${avatarViewBox.y} ${avatarViewBox.size} ${avatarViewBox.size}`;

/*
 * Each moving part reads its own shared value, which holds that part as a
 * number or as text. Setting a shared value to what it already holds wakes
 * nothing, and the frame rounds every length to a quarter pixel
 * (`avatarFrame`), so a part at rest sets no props: a frame redraws only what
 * moved, which is what keeps a list of moving avatars cheap.
 */

/** Numbers as one text, which compares equal while none of them changes. */
function joined(values: ReadonlyArray<number>): string {
  "worklet";
  return values.join(" ");
}

/** The numbers `joined` wrote, `fallback` for any missing. */
function numbers(text: string, count: number, fallback: number): Array<number> {
  "worklet";
  const parts = text.split(" ");
  const found: Array<number> = [];
  for (let i = 0; i < count; i++) found.push(Number(parts[i] ?? fallback));
  return found;
}

function matrixOf(text: string): AvatarMatrix {
  "worklet";
  const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = numbers(text, 6, 0);
  return [a, b, c, d, e, f];
}

function circleOf(text: string): { cx: number; cy: number; r: number } {
  "worklet";
  const [cx = 0, cy = 0, r = 0] = numbers(text, 3, 0);
  return { cx, cy, r };
}

/** `n` in steps of 1/32, as an opacity or a share is drawn. */
function level(n: number): number {
  "worklet";
  return Math.round(n * 32) / 32;
}
/** Under this size, in px, an avatar is at list size: it steps at half rate, and its entrance comes from just above its row. */
const LIST_SIZE = 44;
/** How long an avatar takes to show as its entrance begins, in ms: it fades in as it starts to fall. */
const ENTRANCE_FADE = 140;
/** How long an avatar with an entrance waits for a frame to draw it falling before it simply shows, in ms. */
const ENTRANCE_WAIT = 500;
/** How far from an avatar's centre a finger still lands on it, in its own widths. */
const ON_IT = 0.6;

/** What an avatar sits on, which a room's front member is cut out of. */
export type AvatarGround = "background" | "surface" | "muted";

const groundColor = {
  background: "accent-background",
  surface: "accent-surface",
  muted: "accent-muted",
} as const satisfies Record<AvatarGround, string>;

/** Whether the avatars below are on screen; a list says so for each row. */
const Visible = createContext(true);

/** Which rows of a list are on screen, by key, for each row to read on its own. */
export interface RowsOnScreen {
  readonly set: (keys: ReadonlySet<string>) => void;
  readonly has: (key: string) => boolean;
  readonly subscribe: (changed: () => void) => () => void;
}

export function rowsOnScreen(): RowsOnScreen {
  let shown: ReadonlySet<string> = new Set();
  const listeners = new Set<() => void>();
  return {
    set: (keys) => {
      shown = keys;
      for (const listener of listeners) listener();
    },
    has: (key) => shown.has(key),
    subscribe: (changed) => {
      listeners.add(changed);
      return () => listeners.delete(changed);
    },
  };
}

/**
 * Says whether the row `rowKey` is on screen to the avatars in it. Each row
 * reads it on its own, so a scroll renders again only the rows that came or
 * went, not the whole list.
 */
export function AvatarRow({
  rows,
  rowKey,
  children,
}: {
  readonly rows: RowsOnScreen;
  readonly rowKey: string;
  readonly children: ReactNode;
}) {
  const visible = useSyncExternalStore(rows.subscribe, () => rows.has(rowKey));
  return <Visible value={visible}>{children}</Visible>;
}

/**
 * Whether the avatars below hold where they are, read on the UI thread: a
 * list holds its avatars while it scrolls, which keeps the scroll smooth, and
 * they go on from there once it settles.
 */
const Held = createContext<SharedValue<boolean>>(makeMutable(false));

export function AvatarHold({
  held,
  children,
}: {
  readonly held: SharedValue<boolean>;
  readonly children: ReactNode;
}) {
  return <Held value={held}>{children}</Held>;
}

/** Whether the screen the avatar is on is the one in front. Outside a navigator, it is. */
function useScreenFocused(): boolean {
  const navigation = useContext(NavigationContext);
  const subscribe = useCallback(
    (changed: () => void) => {
      if (navigation === undefined) return () => {};
      const offFocus = navigation.addListener("focus", changed);
      const offBlur = navigation.addListener("blur", changed);
      return () => {
        offFocus();
        offBlur();
      };
    },
    [navigation],
  );
  return useSyncExternalStore(subscribe, () => navigation?.isFocused() ?? true);
}

/** Whether the app has gone without the server long enough for the bots to sleep (`AvatarConnection`). */
export const AvatarsAsleep = createContext(false);

/** The colors an avatar paints with, in the theme shown now. */
function usePaint(color: ReturnType<typeof resolveAvatar>["color"], asleep: boolean) {
  const theme = useUniwind().theme === "dark" ? "dark" : "light";
  const lights = {
    waiting: useColor("accent-waiting"),
    blocked: useColor("accent-blocked"),
    foreground: useColor("accent-foreground"),
  };
  const body = avatarBodyColor(color, theme, asleep);
  return { body, light: (light: AvatarFace["light"]) => (light === "body" ? body : lights[light]) };
}

export interface AvatarHandle {
  /** Answers something that happened: a new name, shape or color in the picker, a step of the first run. */
  readonly poke: (poke: AvatarPoke) => void;
  /**
   * Moves it as something outside the avatar asks: holds it in a pose, or
   * plays an act (`poseAvatar`, `playAvatar`), as a drag does with the bot it
   * holds. `change` runs where the avatar is stepped, so it is a worklet.
   * Under reduced motion the face only breathes and blinks: a pose or an act
   * shows nothing.
   */
  readonly change: (change: (sim: AvatarSim) => AvatarSim) => void;
}

/** When an avatar comes in from above as it first shows: at once, or after `delay` ms. */
/** An avatar's entrance, when it is more than coming in at once. */
export interface AvatarEntrance {
  /** It sets off this many ms after it first shows; until then it is not there. */
  readonly delay: number;
  /**
   * Set true on the UI thread on the frame it lands, so what arrives with it
   * can follow it, whenever its frames come. Never set by an entrance that
   * does not play, as under reduced motion.
   */
  readonly landed?: SharedValue<boolean>;
}

export interface BotAvatarProps {
  readonly avatar: Avatar;
  /** What gives it its own way of moving: the bot's id, or any stable text. */
  readonly seed: string;
  readonly state: AvatarState;
  /** Its turn is stalled: it holds its still form. */
  readonly stalled?: boolean;
  /**
   * How it carries itself besides its state (decision 0189): its temperament,
   * its mood, the work it is on and the hour. Plain when left out.
   */
  readonly bearing?: AvatarBearing;
  /** Where a teammate it looks at is, as an eye direction (`glanceToward`); null for nobody. */
  readonly glance?: { readonly x: number; readonly y: number } | null;
  /** In px. */
  readonly size: number;
  /** Draws the still form and never moves, as beside a message. */
  readonly still?: boolean;
  /** Comes in from above as it first shows: it drops into its place, lands and lights its antenna. */
  readonly entrance?: boolean | AvatarEntrance;
  /** Draws a band of what it sits on around the body, to stand clear of what it overlaps. */
  readonly cutout?: boolean;
  /** What it sits on, which the body's cutout and a status light's are drawn in: `background` unless given. */
  readonly ground?: AvatarGround;
  /** Read out for the avatar; without it the avatar is hidden from screen readers. */
  readonly label?: string;
  readonly ref?: Ref<AvatarHandle>;
}

/**
 * A bot's face: its silhouette in its color, one lens eye, and an antenna
 * whose tip is the status light. It moves on the UI thread, on its own seeded
 * clock, in the way its state does. Its eye follows a finger that is close to
 * it, it goes down under one that lands on it, and answers when it lifts, each
 * tap in a row a step further (`tapLadder`). Under reduced motion it only
 * breathes and blinks, and answers a tap with its eye alone. Off screen, on a
 * screen behind another, in the background, when `still` or while its turn is
 * stalled, it holds its state's still form.
 */
export function BotAvatar(props: BotAvatarProps) {
  const { still = false } = props;
  const accessibility =
    props.label === undefined
      ? ({
          accessibilityElementsHidden: true,
          importantForAccessibility: "no-hide-descendants",
        } as const)
      : ({
          accessible: true,
          accessibilityRole: "image",
          accessibilityLabel: props.label,
        } as const);
  return (
    <View
      style={{
        width: props.size,
        height: props.size,
        opacity: props.state === "offline" ? 0.5 : 1,
      }}
      {...accessibility}
    >
      {still ? <StillAvatar {...props} /> : <MovingAvatar key={props.seed} {...props} />}
    </View>
  );
}

/** A band of what the avatar sits on, around its body, under it. */
function Cutout({
  shape,
  ground,
}: {
  readonly shape: AvatarShapeName;
  readonly ground: AvatarGround;
}) {
  const cut = useColor(groundColor[ground]);
  const { path, outline } = avatarShapes[shape];
  return (
    <Path d={path} fill="none" stroke={cut} strokeWidth={outline + 12} strokeLinejoin="round" />
  );
}

/** The silhouette, filled and outlined in the body color, which rounds its corners. */
function Silhouette({ shape, body }: { readonly shape: AvatarShapeName; readonly body: string }) {
  const { path, outline } = avatarShapes[shape];
  return <Path d={path} fill={body} stroke={body} strokeWidth={outline} strokeLinejoin="round" />;
}

function StillAvatar({
  avatar,
  seed,
  state,
  stalled = false,
  size,
  cutout = false,
  ground = "background",
}: BotAvatarProps) {
  const { shape, color } = resolveAvatar(avatar);
  const paint = usePaint(color, state === "offline");
  const cut = useColor(groundColor[ground]);
  const floor = useColor("accent-avatar-floor");
  const seedNumber = avatarSeed(seed);
  const { face, f } = useMemo(() => {
    const still = stillFace(state, createAvatar(seedNumber, state).traits, stalled);
    return { face: still, f: avatarFrame(shape, still, size) };
  }, [seedNumber, state, stalled, shape, size]);
  return (
    <Svg width={size} height={size} viewBox={VIEW_BOX} style={{ overflow: "visible" }}>
      {f.shadow !== null && (
        <Ellipse
          cx={avatarShadow.cx}
          cy={avatarShadow.cy}
          rx={f.shadow.rx}
          ry={f.shadow.ry}
          opacity={f.shadow.opacity}
          fill={floor}
        />
      )}
      <G transform={matrixAttribute(f.body)}>
        {cutout && <Cutout shape={shape} ground={ground} />}
        <Path
          d={f.stalk}
          fill="none"
          stroke={paint.body}
          strokeWidth={f.stalkWidth}
          strokeLinecap="round"
        />
        <Silhouette shape={shape} body={paint.body} />
        <G transform={matrixAttribute(f.eye)}>
          {f.open ? (
            <>
              <Circle r={AVATAR_EYE} fill={avatarEye.lens} />
              <Circle cx={f.pupil.x} cy={f.pupil.y} r={f.pupil.r} fill={avatarEye.pupil} />
              {f.glint !== null && (
                <Circle
                  cx={f.glint.x}
                  cy={f.glint.y}
                  r={f.glint.r}
                  fill={avatarEye.lens}
                  opacity={0.92}
                />
              )}
              <Path d={f.upperLid} fill={paint.body} />
              <Path d={f.lowerLid} fill={paint.body} />
            </>
          ) : f.happyOpacity > 0 ? (
            <Path
              d={avatarHappyEye.d}
              fill="none"
              stroke={avatarEye.pupil}
              strokeWidth={f.happyWidth}
              strokeLinecap="round"
              opacity={f.happyOpacity}
            />
          ) : (
            <Path
              d={f.arc}
              fill="none"
              stroke={avatarEye.lens}
              strokeWidth={f.arcWidth}
              strokeLinecap="round"
              opacity={f.arcOpacity}
            />
          )}
          {f.smile !== "" && (
            <Path
              d={f.smile}
              fill="none"
              stroke={avatarEye.pupil}
              strokeWidth={f.smileWidth}
              strokeLinecap="round"
            />
          )}
        </G>
        {f.mouth.ry > 0 && (
          <Ellipse
            cx={f.mouth.cx}
            cy={f.mouth.cy}
            rx={f.mouth.rx}
            ry={f.mouth.ry}
            fill={avatarEye.pupil}
          />
        )}
        {f.lightCut > 0 && <Circle cx={f.light.x} cy={f.light.y} r={f.lightCut} fill={cut} />}
        <Circle cx={f.light.x} cy={f.light.y} r={f.light.r} fill={paint.light(face.light)} />
      </G>
    </Svg>
  );
}

function MovingAvatar({
  avatar,
  seed,
  state,
  stalled = false,
  bearing = plainBearing,
  glance = null,
  size,
  cutout = false,
  ground = "background",
  entrance = false,
  ref,
}: BotAvatarProps) {
  const { shape, color } = resolveAvatar(avatar);
  const paint = usePaint(color, state === "offline");
  const cut = useColor(groundColor[ground]);
  const reduced = useReducedMotion();
  const box = useAnimatedRef<Animated.View>();
  // Whether a finger that landed on it holds it down.
  const pressed = useSharedValue(false);
  // An avatar with an entrance is not there until it starts to fall: `entered` once its
  // entrance was asked for, and shown by the first frame that draws it in the air.
  const shown = useSharedValue(entrance === false ? 1 : 0);
  const entered = useSharedValue(false);
  const visible = useContext(Visible);
  const held = useContext(Held);
  const focused = useScreenFocused();
  // Keyed by its seed (`BotAvatar`), so one mount is one bot: its sim starts here.
  const [initial] = useState(() => setAvatarShape(createAvatar(avatarSeed(seed), state), shape));
  const sim = useSharedValue(initial);
  const face = useSharedValue(stillFace(state, initial.traits, stalled));
  const shapeValue = useSharedValue(shape);
  const halfRate = useSharedValue(size < LIST_SIZE);
  // Under reduced motion it only breathes and blinks, at half rate whatever its size.
  const resting = useSharedValue(reduced);
  const owed = useSharedValue(0);
  // At half rate, half the avatars step on even frames and half on odd ones, so the work is spread.
  const skip = useSharedValue(avatarSeed(seed) % 2 === 0);
  const [running, setRunning] = useState(false);
  // Told of the landing: its entrance's own, from its first mount.
  const [landing] = useState(() => (typeof entrance === "object" ? entrance.landed : undefined));

  const frames = useFrameCallback((info) => {
    "worklet";
    if (held.get()) return;
    const dt = Math.min(0.05, (info.timeSincePreviousFrame ?? 16) / 1000);
    const rests = resting.get();
    if (halfRate.get() || rests) {
      skip.set(!skip.get());
      if (skip.get()) {
        owed.set(owed.get() + dt);
        return;
      }
    }
    // The finger, when one is down: close by it has the eye, and one that landed here presses.
    let current = sim.get();
    let near = null;
    const touch = finger.get();
    if (touch.down) {
      const at = measure(box);
      if (at !== null) {
        const x = at.pageX + at.width / 2;
        const y = at.pageY + at.height / 2;
        if (!rests) near = pointerNear(touch.x - x, touch.y - y, at.width);
        const landed = Math.hypot(touch.startX - x, touch.startY - y) < at.width * ON_IT;
        if (landed && !pressed.get()) {
          pressed.set(true);
          current = pokeAvatar(current, "press");
        }
      }
    } else if (pressed.get()) {
      pressed.set(false);
      current = pokeAvatar(current, "tap");
    }
    const seconds = dt + owed.get();
    owed.set(0);
    if (entered.get() && shown.get() === 0) shown.set(withTiming(1, { duration: ENTRANCE_FADE }));
    if (rests) {
      const next = restAvatar(current, seconds);
      sim.set(next);
      face.set(restingFace(next));
      return;
    }
    const life = avatarLife(current, halfRate.get(), near);
    const next = stepAvatar(current, seconds, near, life);
    sim.set(next);
    if (current.entering && !next.entering) landing?.set(true);
    face.set(avatarFace(next));
  }, false);

  // Its entrance, once, as it first shows. It appears with the first frame that draws it
  // falling, so it is never seen standing in its place first. Where no frame comes, off screen,
  // over the cap or under reduced motion, it is simply there a moment later, in its still form.
  const entranceAt = useRef(entrance);
  useEffect(() => {
    const due = entranceAt.current;
    if (due === false) return;
    const delay = due === true ? 0 : due.delay;
    const enter = setTimeout(() => {
      sim.modify((current) => {
        "worklet";
        return pokeAvatar(current, size < LIST_SIZE ? "drop" : "arrive");
      });
      entered.set(true);
    }, delay);
    const anyway = setTimeout(
      () => shown.set(withTiming(1, { duration: ENTRANCE_FADE })),
      delay + ENTRANCE_WAIT,
    );
    return () => {
      clearTimeout(enter);
      clearTimeout(anyway);
    };
  }, [sim, shown, entered, size]);
  const appearing = useAnimatedStyle(() => ({ opacity: shown.get() }));

  useEffect(() => {
    shapeValue.set(shape);
    halfRate.set(size < LIST_SIZE);
    resting.set(reduced);
    sim.modify((current) => {
      "worklet";
      return setAvatarShape(current, shape);
    });
  }, [shape, size, reduced, shapeValue, halfRate, resting, sim]);

  // Its bearing and whom it looks at, which it eases into.
  useEffect(() => {
    sim.modify((current) => {
      "worklet";
      return setAvatarGlance(setAvatarBearing(current, bearing), glance);
    });
  }, [bearing, glance, sim]);

  // A change of state turns the sim, which eases into the new pose; a still avatar redraws.
  useEffect(() => {
    sim.modify((current) => {
      "worklet";
      return setAvatarState(current, state);
    });
    if (!running) face.set(stillFace(state, initial.traits, stalled));
  }, [state, stalled, running, initial, sim, face]);

  // The scheduler decides whether the frame callback runs.
  const wants = !stalled && visible && focused;
  const latestWants = useRef(wants);
  const member = useRef<ReturnType<typeof join> | null>(null);
  useEffect(() => {
    latestWants.current = wants;
    member.current?.want(wants);
  }, [wants]);
  useEffect(() => {
    const joined = join({
      size,
      run: (on) => {
        frames.setActive(on);
        setRunning(on);
      },
    });
    joined.want(latestWants.current);
    member.current = joined;
    return () => {
      joined.leave();
      member.current = null;
    };
  }, [size, frames]);

  useImperativeHandle(
    ref,
    () => ({
      poke: (poke) => {
        if (!running) return;
        sim.modify((current) => {
          "worklet";
          return pokeAvatar(current, poke);
        });
      },
      change: (change) => {
        if (!running) return;
        sim.modify((current) => {
          "worklet";
          return change(current);
        });
      },
    }),
    [running, sim],
  );

  const frame = useDerivedValue(() => avatarFrame(shapeValue.get(), face.get(), size));
  const bodyPart = useDerivedValue(() => joined(frame.get().body));
  const stalkPart = useDerivedValue(() => frame.get().stalk);
  const mouthPart = useDerivedValue(() => {
    const { cx, cy, ry } = frame.get().mouth;
    return joined([cx, cy, ry]);
  });
  const signalPart = useDerivedValue(() => joined(frame.get().signal));
  const lightPart = useDerivedValue(() => {
    const { x, y, r } = frame.get().light;
    return joined([x, y, r]);
  });
  const bodyProps = useAnimatedProps(() => ({ matrix: matrixOf(bodyPart.get()) }));
  const stalkProps = useAnimatedProps(() => ({ d: stalkPart.get() }));
  const mouthProps = useAnimatedProps(() => {
    const [cx = 0, cy = 0, ry = 0] = numbers(mouthPart.get(), 3, 0);
    return { cx, cy, ry };
  });
  const signalProps = useAnimatedProps(() => ({ matrix: matrixOf(signalPart.get()) }));
  const cutPart = useDerivedValue(() => {
    const { light, lightCut } = frame.get();
    return joined([light.x, light.y, lightCut]);
  });
  const lightProps = useAnimatedProps(() => circleOf(lightPart.get()));
  const cutProps = useAnimatedProps(() => circleOf(cutPart.get()));
  const haloPart = useDerivedValue(() => {
    const { halo, haloOpacity } = frame.get();
    return joined([halo.x, halo.y, halo.r, haloOpacity]);
  });
  const haloProps = useAnimatedProps(() => {
    const [cx = 0, cy = 0, r = 0, opacity = 0] = numbers(haloPart.get(), 4, 0);
    return { cx, cy, r, opacity };
  });
  const still = stillFace(state, plainTraits, stalled);
  return (
    <Animated.View ref={box} collapsable={false} style={[{ width: size, height: size }, appearing]}>
      <Svg width={size} height={size} viewBox={VIEW_BOX} style={{ overflow: "visible" }}>
        {size >= avatarShadow.from && <Shadow frame={frame} />}
        <AnimatedG animatedProps={bodyProps}>
          {cutout && <Cutout shape={shape} ground={ground} />}
          <AnimatedPath
            animatedProps={stalkProps}
            fill="none"
            stroke={paint.body}
            strokeWidth={avatarFrame(shape, still, size).stalkWidth}
            strokeLinecap="round"
          />
          <Silhouette shape={shape} body={paint.body} />
          <Eye frame={frame} body={paint.body} {...strokesOf(avatarFrame(shape, still, size))} />
          <AnimatedEllipse animatedProps={mouthProps} rx={5.2} fill={avatarEye.pupil} />
          <AnimatedCircle animatedProps={cutProps} fill={cut} />
          <AnimatedG animatedProps={signalProps}>
            <Signal
              key={still.signal ?? "none"}
              signal={still.signal}
              face={face}
              frame={frame}
              body={paint.body}
              waiting={paint.light("waiting")}
              reduced={reduced}
            />
          </AnimatedG>
          <AnimatedCircle
            animatedProps={haloProps}
            fill="none"
            stroke={paint.light(still.light)}
            strokeWidth={1.6}
          />
          <AnimatedCircle animatedProps={lightProps} fill={paint.light(still.light)} />
        </AnimatedG>
        {size >= avatarSparkles.from && <Sparkles frame={frame} />}
      </Svg>
    </Animated.View>
  );
}

/**
 * Whether what is drawn here may move at all, as an avatar decides it for
 * itself: not under reduced motion, not off screen in a list, not on a screen
 * behind another. `held` says, on the UI thread, that a list scrolls and what
 * moves holds where it is. For what moves beside the avatars on the same
 * terms, as a bot's little ones.
 */
export function useMoves(): { readonly wants: boolean; readonly held: SharedValue<boolean> } {
  const reduced = useReducedMotion();
  const visible = useContext(Visible);
  const focused = useScreenFocused();
  return { wants: !reduced && visible && focused, held: useContext(Held) };
}

/**
 * One of a bot's little ones, drawn from the frame its family's model lays
 * out (`avatarFrame`, as a little one): the bot's silhouette in `body`, its
 * lighter color, with a wider rim, a sprout and its tip in `rim`, the bot's
 * own.
 */
export function LittleBody({
  frame,
  shape,
  size,
  body,
  rim,
}: {
  readonly frame: SharedValue<AvatarFrame>;
  readonly shape: AvatarShapeName;
  readonly size: number;
  readonly body: string;
  readonly rim: string;
}) {
  const { path, outline } = avatarShapes[shape];
  const bodyPart = useDerivedValue(() => joined(frame.get().body));
  const stalkPart = useDerivedValue(() => frame.get().stalk);
  const lightPart = useDerivedValue(() => {
    const { x, y, r } = frame.get().light;
    return joined([x, y, r]);
  });
  const bodyProps = useAnimatedProps(() => ({ matrix: matrixOf(bodyPart.get()) }));
  const stalkProps = useAnimatedProps(() => ({ d: stalkPart.get() }));
  const lightProps = useAnimatedProps(() => circleOf(lightPart.get()));
  return (
    <Svg width={size} height={size} viewBox={VIEW_BOX} style={{ overflow: "visible" }}>
      <AnimatedG animatedProps={bodyProps}>
        <AnimatedPath
          animatedProps={stalkProps}
          fill="none"
          stroke={rim}
          strokeWidth={5.5}
          strokeLinecap="round"
        />
        <Path
          d={path}
          fill={body}
          stroke={rim}
          strokeWidth={outline + littleFace.outline}
          strokeLinejoin="round"
        />
        <Eye
          frame={frame}
          body={body}
          arcWidth={5}
          caretWidth={avatarCaret.smallWidth}
          happyWidth={avatarHappyEye.smallWidth}
          smileWidth={avatarSmile.smallWidth}
        />
        <AnimatedCircle animatedProps={lightProps} fill={rim} />
      </AnimatedG>
    </Svg>
  );
}

/** How wide an eye's strokes are at a size, which stays the same while it moves. */
const strokesOf = (f: AvatarFrame) => ({
  arcWidth: f.arcWidth,
  caretWidth: f.caretWidth,
  happyWidth: f.happyWidth,
  smileWidth: f.smileWidth,
});

function Eye({
  frame,
  body,
  arcWidth,
  caretWidth,
  happyWidth,
  smileWidth,
}: {
  readonly frame: SharedValue<AvatarFrame>;
  readonly body: string;
  readonly arcWidth: number;
  readonly caretWidth: number;
  readonly happyWidth: number;
  readonly smileWidth: number;
}) {
  const eyePart = useDerivedValue(() => joined(frame.get().eye));
  const open = useDerivedValue(() => frame.get().open);
  const pupilPart = useDerivedValue(() => {
    const { x, y, r } = frame.get().pupil;
    return joined([x, y, r]);
  });
  const glintPart = useDerivedValue(() => {
    const glint = frame.get().glint;
    return glint === null ? "0 0 0" : joined([glint.x, glint.y, glint.r]);
  });
  // Both lids share the body's color, so one path draws them.
  const lids = useDerivedValue(() => {
    const { upperLid, lowerLid } = frame.get();
    return upperLid + lowerLid;
  });
  const arc = useDerivedValue(() => frame.get().arc);
  const arcOpacity = useDerivedValue(() => frame.get().arcOpacity);
  const caretOpacity = useDerivedValue(() => frame.get().caretOpacity);
  const happyOpacity = useDerivedValue(() => frame.get().happyOpacity);
  const smile = useDerivedValue(() => frame.get().smile);
  const spiralOpacity = useDerivedValue(() => frame.get().spiral.opacity);
  const spiralTurn = useDerivedValue(() => joined(frame.get().spiral.turn));
  const blush = useDerivedValue(() => frame.get().blush);
  const eyeProps = useAnimatedProps(() => ({ matrix: matrixOf(eyePart.get()) }));
  const lensProps = useAnimatedProps(() => ({ opacity: open.get() ? 1 : 0 }));
  const pupilProps = useAnimatedProps(() => circleOf(pupilPart.get()));
  const glintProps = useAnimatedProps(() => circleOf(glintPart.get()));
  const lidsProps = useAnimatedProps(() => ({ d: lids.get() }));
  const arcProps = useAnimatedProps(() => ({ d: arc.get(), opacity: arcOpacity.get() }));
  const caretProps = useAnimatedProps(() => ({ opacity: caretOpacity.get() }));
  const happyProps = useAnimatedProps(() => ({ opacity: happyOpacity.get() }));
  const smileProps = useAnimatedProps(() => ({ d: smile.get() }));
  const spiralProps = useAnimatedProps(() => ({
    opacity: spiralOpacity.get(),
    matrix: matrixOf(spiralTurn.get()),
  }));
  const blushProps = useAnimatedProps(() => ({
    opacity: blush.get() * avatarEye.blushOpacity,
  }));
  return (
    <AnimatedG animatedProps={eyeProps}>
      <AnimatedG animatedProps={lensProps}>
        <Circle r={AVATAR_EYE} fill={avatarEye.lens} />
        <AnimatedCircle animatedProps={pupilProps} fill={avatarEye.pupil} />
        <AnimatedG animatedProps={spiralProps}>
          <Path
            d={avatarSpiral.d}
            fill="none"
            stroke={avatarEye.pupil}
            strokeWidth={avatarSpiral.width}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </AnimatedG>
        <AnimatedCircle animatedProps={glintProps} fill={avatarEye.lens} opacity={0.92} />
        <AnimatedPath animatedProps={lidsProps} fill={body} />
      </AnimatedG>
      <AnimatedPath
        animatedProps={arcProps}
        fill="none"
        stroke={avatarEye.lens}
        strokeWidth={arcWidth}
        strokeLinecap="round"
      />
      <AnimatedPath
        animatedProps={caretProps}
        d={avatarCaret.d}
        fill="none"
        stroke={avatarEye.pupil}
        strokeWidth={caretWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <AnimatedPath
        animatedProps={happyProps}
        d={avatarHappyEye.d}
        fill="none"
        stroke={avatarEye.pupil}
        strokeWidth={happyWidth}
        strokeLinecap="round"
      />
      <AnimatedPath
        animatedProps={smileProps}
        fill="none"
        stroke={avatarEye.pupil}
        strokeWidth={smileWidth}
        strokeLinecap="round"
      />
      <AnimatedG animatedProps={blushProps} fill={avatarEye.blush}>
        {avatarBlush.map((cheek) => (
          <Ellipse key={cheek.cx} {...cheek} />
        ))}
      </AnimatedG>
    </AnimatedG>
  );
}

/** The shadow on the floor under a large avatar, narrower and fainter as it rises. */
function Shadow({ frame }: { readonly frame: SharedValue<AvatarFrame> }) {
  const floor = useColor("accent-avatar-floor");
  const shadowPart = useDerivedValue(() => {
    const shadow = frame.get().shadow;
    return shadow === null ? "0 0 0" : joined([shadow.rx, shadow.ry, shadow.opacity]);
  });
  const shadowProps = useAnimatedProps(() => {
    const [rx = 0, ry = 0, opacity = 0] = numbers(shadowPart.get(), 3, 0);
    return { rx, ry, opacity };
  });
  return (
    <AnimatedEllipse
      animatedProps={shadowProps}
      cx={avatarShadow.cx}
      cy={avatarShadow.cy}
      fill={floor}
    />
  );
}

/** A laugh's sparkles off the top of a large avatar, each as it flies. */
function Sparkles({ frame }: { readonly frame: SharedValue<AvatarFrame> }) {
  const sparkle = useColor("accent-avatar-sparkle");
  return (
    <>
      {avatarSparkles.stars.map((star, index) => (
        <Sparkle key={star.at} frame={frame} index={index} fill={sparkle} />
      ))}
    </>
  );
}

function Sparkle({
  frame,
  index,
  fill,
}: {
  readonly frame: SharedValue<AvatarFrame>;
  readonly index: number;
  readonly fill: string;
}) {
  // A sparkle not out has no size, and none is out without a burst.
  const placePart = useDerivedValue(() => {
    const place = frame.get().sparkles?.[index];
    return place === undefined ? "0 0 0 0 0 0" : joined(place);
  });
  const placeProps = useAnimatedProps(() => ({ matrix: matrixOf(placePart.get()) }));
  return (
    <AnimatedG animatedProps={placeProps}>
      <Path d={avatarSparkles.d} fill={fill} />
    </AnimatedG>
  );
}

interface SignalProps {
  readonly face: SharedValue<AvatarFace>;
  readonly frame: SharedValue<AvatarFrame>;
  readonly body: string;
  readonly waiting: string;
}

const signalStroke = {
  strokeWidth: avatarSignals.stroke,
  strokeLinecap: "round",
  fill: "none",
} as const;

/** The state's signal at the light, fading in when the state brings it. */
function Signal({
  signal,
  reduced,
  ...props
}: SignalProps & { readonly signal: AvatarSignal | null; readonly reduced: boolean }) {
  const shown = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    shown.set(withTiming(1, { duration: motion.state }));
  }, [shown]);
  const fade = useAnimatedProps(() => ({ opacity: shown.get() }));
  if (signal === null) return null;
  return (
    <AnimatedG animatedProps={fade}>
      {signal === "ring" && <Ring {...props} />}
      {signal === "ping" && <Ping {...props} />}
      {signal === "arcs" &&
        avatarSignals.arcs.map((d, index) => <SoundArc key={d} d={d} index={index} {...props} />)}
      {signal === "dots" &&
        avatarSignals.dots.map((dot, index) => (
          <ThoughtDot key={`${dot.x} ${dot.y}`} dot={dot} index={index} {...props} />
        ))}
    </AnimatedG>
  );
}

/** The dashed ring that turns while the bot works. */
function Ring({ frame, body }: SignalProps) {
  const ringPart = useDerivedValue(() => joined(frame.get().ring));
  const turn = useAnimatedProps(() => ({ matrix: matrixOf(ringPart.get()) }));
  return (
    <AnimatedG animatedProps={turn}>
      <Circle
        r={avatarSignals.ring.r}
        stroke={body}
        strokeDasharray={[...avatarSignals.ring.dash]}
        {...signalStroke}
      />
    </AnimatedG>
  );
}

/** The ring that spreads and fades while the bot waits on the operator. */
function Ping({ face, waiting }: SignalProps) {
  const ping = useDerivedValue(() => level(face.get().ping));
  const pingOpacity = useDerivedValue(() => level(face.get().pingOpacity));
  const spread = useAnimatedProps(() => ({
    r: avatarSignals.ping.from + ping.get() * avatarSignals.ping.spread,
    opacity: pingOpacity.get(),
  }));
  return <AnimatedCircle animatedProps={spread} stroke={waiting} {...signalStroke} />;
}

function SoundArc({
  d,
  index,
  face,
  body,
}: SignalProps & { readonly d: string; readonly index: number }) {
  const strength = useDerivedValue(() => level(face.get().arcs[index] ?? 0));
  const shown = useAnimatedProps(() => ({ opacity: strength.get() }));
  return <AnimatedPath d={d} animatedProps={shown} stroke={body} {...signalStroke} />;
}

function ThoughtDot({
  dot,
  index,
  face,
  body,
}: SignalProps & {
  readonly dot: { readonly x: number; readonly y: number; readonly r: number };
  readonly index: number;
}) {
  const share = useDerivedValue(() => level(face.get().dots[index] ?? 0));
  const grow = useAnimatedProps(() => ({ r: dot.r * share.get() }));
  return <AnimatedCircle cx={dot.x} cy={dot.y} animatedProps={grow} fill={body} />;
}

/** The room's members as its avatar draws them, leaving out any bot not known yet. */
export function roomAvatarMembers(
  room: Room,
  bots: ReadonlyMap<BotId, BotProfileOf>,
): ReadonlyArray<{ readonly id: string; readonly avatar: Avatar }> {
  return room.members.flatMap((id) => {
    const bot = bots.get(id);
    return bot === undefined ? [] : [{ id, avatar: bot.profile.avatar }];
  });
}

const pop = reanimatedSpring(springs.pop);

/**
 * A room's member coming down into its place, on `pop`, after `delay` ms: a
 * still face, dropped in. `landed`, when given, is set as it comes to rest.
 */
const dropIn = (
  size: number,
  delay: number,
  landed: SharedValue<boolean> | undefined,
): EntryExitAnimationFunction => {
  const from = -size * stage.rowDrop;
  return () => {
    "worklet";
    return {
      initialValues: { opacity: 0, transform: [{ translateY: from }] },
      animations: {
        opacity: withDelay(delay, withTiming(1, { duration: ENTRANCE_FADE })),
        transform: [
          {
            translateY: withDelay(
              delay,
              withSpring(0, pop, (finished) => {
                if (finished === true) landed?.set(true);
              }),
            ),
          },
        ],
      },
    };
  };
};

/** A room's picture changing its places: faces moving to theirs, and one coming in, on `teamMotion.picture`. */
const placing = reanimatedSpring(teamMotion.picture.spring);

/**
 * A face coming into a room's picture after it showed: it grows in from
 * small; or, as the picture splits out of its blob, from the middle.
 */
const growIn = (
  slot: { readonly x: number; readonly y: number; readonly size: number },
  side: number,
  fromMiddle: boolean,
  delay: number,
  reduced: boolean,
): EntryExitAnimationFunction => {
  const { enter } = teamMotion.picture;
  const dx = fromMiddle ? side / 2 - (slot.x + slot.size / 2) : 0;
  const dy = fromMiddle ? side / 2 - (slot.y + slot.size / 2) : 0;
  return () => {
    "worklet";
    if (reduced) {
      return {
        initialValues: { opacity: 0 },
        animations: { opacity: withDelay(delay, withTiming(1, { duration: motion.fast })) },
      };
    }
    return {
      initialValues: {
        opacity: 0,
        transform: [{ translateX: dx }, { translateY: dy }, { scale: enter }],
      },
      animations: {
        opacity: withDelay(delay, withTiming(1, { duration: motion.fast })),
        transform: [
          { translateX: withDelay(delay, withSpring(0, placing)) },
          { translateY: withDelay(delay, withSpring(0, placing)) },
          { scale: withDelay(delay, withSpring(1, placing)) },
        ],
      },
    };
  };
};

/**
 * One place in a room's picture, `size` px square at `x`, `y`. Moved to
 * another place, as the room grows or shrinks, it goes there on
 * `teamMotion.picture`, by transform alone: drawn at its new size, scaled
 * from its old one.
 */
function RoomPlace({
  x,
  y,
  size,
  entering,
  hidden = false,
  children,
}: {
  readonly x: number;
  readonly y: number;
  readonly size: number;
  readonly entering: EntryExitAnimationFunction | null;
  /** Not drawn yet: its face is flying into this place from a drag. */
  readonly hidden?: boolean;
  readonly children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const left = useSharedValue(x);
  const top = useSharedValue(y);
  const side = useSharedValue(size);
  useEffect(() => {
    if (reduced) {
      left.set(x);
      top.set(y);
      side.set(size);
      return;
    }
    left.set(withSpring(x, placing));
    top.set(withSpring(y, placing));
    side.set(withSpring(size, placing));
  }, [x, y, size, reduced, left, top, side]);
  const placed = useAnimatedStyle(() => ({
    transform: [
      { translateX: left.get() },
      { translateY: top.get() },
      { scale: side.get() / size },
    ],
  }));
  return (
    <Animated.View
      style={[
        { position: "absolute", top: 0, left: 0, width: size, height: size },
        { transformOrigin: "top left" },
        placed,
      ]}
    >
      {/* Its own view, so what comes in does not take the place's moves from it. */}
      <Animated.View
        {...(entering === null ? {} : { entering })}
        style={hidden ? { opacity: 0 } : undefined}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}

/**
 * A room's members, still, in the picture its size gives (`roomPicture`):
 * two overlapping, three in a triangle, four in a grid, and past four, three
 * and how many more ("+2"). Idle, or asleep with the bots while offline.
 * With `entrance`, its members come in one after the other, and the room has
 * landed once the last of them has. A member who joins after it showed grows
 * into its place as the others move to theirs; with `split`, all of them come
 * out of its middle, as the faces a building team melted into come apart.
 * `awake` lets the faces move, as a team ready to work greets itself, and
 * `faceRef` gives each its handle. `hidden` members are not drawn yet: their
 * faces are flying into their places from a drag, and each shows where it
 * lands, as it is.
 */
export function RoomAvatar({
  members,
  size,
  ground = "background",
  entrance = false,
  split = false,
  awake = false,
  faceRef,
  hidden,
}: {
  readonly members: ReadonlyArray<{ readonly id: string; readonly avatar: Avatar }>;
  readonly size: number;
  readonly ground?: AvatarGround;
  readonly entrance?: boolean | AvatarEntrance;
  readonly split?: boolean;
  readonly awake?: boolean;
  readonly faceRef?: (id: string) => Ref<AvatarHandle>;
  readonly hidden?: ReadonlySet<string>;
}) {
  const reduced = useReducedMotion();
  const state = useContext(AvatarsAsleep) ? "offline" : "idle";
  const picture = roomPicture(members.length);
  const at = entrance === false ? null : entrance === true ? { delay: 0 } : entrance;
  // Who the picture first showed: anyone else came in after, and grows into it.
  const [first] = useState(() => new Set(members.map((member) => member.id)));
  const shown = picture.faces.flatMap((slot, index) => {
    const member = members[index];
    return member === undefined ? [] : [{ member, slot, index }];
  });
  const entering = (
    member: { readonly id: string },
    place: { readonly x: number; readonly y: number; readonly size: number },
    index: number,
  ): EntryExitAnimationFunction | null => {
    // A face flying in lands in its place itself.
    if (hidden?.has(member.id) === true) return null;
    if (split) return growIn(place, size, true, index * 40, reduced);
    if (!first.has(member.id)) return growIn(place, size, false, 0, reduced);
    if (at === null) return null;
    const last = index === shown.length - 1;
    return dropIn(place.size, at.delay + index * stage.stagger, last ? at.landed : undefined);
  };
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {shown.map(({ member, slot, index }) => {
        const place = { x: slot.x * size, y: slot.y * size, size: Math.round(slot.size * size) };
        return (
          <RoomPlace
            key={member.id}
            x={place.x}
            y={place.y}
            size={place.size}
            entering={entering(member, place, index)}
            hidden={hidden?.has(member.id) === true}
          >
            <BotAvatar
              avatar={member.avatar}
              seed={member.id}
              state={state}
              size={place.size}
              still={!awake}
              cutout={slot.cutout}
              ground={ground}
              {...(faceRef === undefined ? {} : { ref: faceRef(member.id) })}
            />
          </RoomPlace>
        );
      })}
      {picture.more !== null && (
        <RoomPlace
          key="more"
          x={picture.more.slot.x * size}
          y={picture.more.slot.y * size}
          size={Math.round(picture.more.slot.size * size)}
          entering={null}
        >
          <View
            className="items-center justify-center rounded-pill bg-muted"
            style={{
              width: Math.round(picture.more.slot.size * size),
              height: Math.round(picture.more.slot.size * size),
            }}
          >
            <Text
              className="font-medium text-muted-foreground"
              style={{ fontSize: Math.max(7, Math.round(picture.more.slot.size * size * 0.46)) }}
              allowFontScaling={false}
            >
              +{picture.more.count}
            </Text>
          </View>
        </RoomPlace>
      )}
    </View>
  );
}

/** How much of each face in a stack the next one leaves showing. */
export const stackStep = 0.62;

/**
 * Faces side by side, each over the one before it, as a header shows a room's
 * members or the two bots of a teammate conversation: up to three, then how
 * many more ("+2"). Still, and hidden from screen readers: the name beside it
 * says who.
 */
export function AvatarStack({
  members,
  size,
  ground = "background",
}: {
  readonly members: ReadonlyArray<{ readonly id: string; readonly avatar: Avatar }>;
  readonly size: number;
  readonly ground?: AvatarGround;
}) {
  const { shown, more } = memberStack(members);
  const state = useContext(AvatarsAsleep) ? "offline" : "idle";
  const overlap = size - Math.round(size * stackStep);
  return (
    <View
      className="flex-row items-center"
      style={{ height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {shown.map((member, index) => (
        <View key={member.id} style={{ marginStart: index === 0 ? 0 : -overlap }}>
          <BotAvatar
            avatar={member.avatar}
            seed={member.id}
            state={state}
            size={size}
            still
            cutout={index > 0}
            ground={ground}
          />
        </View>
      ))}
      {more > 0 && (
        <View
          className="ms-0.5 items-center justify-center rounded-pill bg-muted px-1"
          style={{ height: size, minWidth: size }}
        >
          <Text className="text-2xs font-medium text-muted-foreground">+{more}</Text>
        </View>
      )}
    </View>
  );
}
