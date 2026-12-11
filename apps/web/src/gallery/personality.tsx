// SPDX-License-Identifier: AGPL-3.0-or-later
// @effect-diagnostics globalTimers:off -- the gallery replays its frames on the page's own timers.
/**
 * The gallery's frames of how a bot carries itself (decision 0189): its
 * temperament, its moods, the kinds of work it is on, a room's members seeing
 * each other, the moments it marks and the night. Each frame draws the
 * avatar from a bearing it sets itself, so it needs no server.
 */
import { type Avatar, BotId } from "@j3-bots/contracts";
import { pairKey } from "@j3-bots/client-runtime/presentation";
import { useRoomLooks } from "@j3-bots/client-runtime/react";
import {
  type AvatarBearing,
  type AvatarMoodName,
  type AvatarPoke,
  type AvatarState,
  type AvatarWork,
  avatarMoods,
  avatarWorks,
  glanceToward,
  neutralTemperament,
  nightOf,
  plainBearing,
  type Temperament,
} from "@j3-bots/design-tokens";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type AvatarHandle, BotAvatar } from "../components/avatar/BotAvatar";

/** Three temperaments far apart: a calm, steady bot; one in the middle; a lively one. */
const sampleTemperaments: ReadonlyArray<{
  readonly name: string;
  readonly temperament: Temperament;
  readonly avatar: Avatar;
}> = [
  {
    name: "Calm",
    temperament: { energy: "low", curiosity: "low", warmth: "mid" },
    avatar: { shape: "drop", color: "mint" },
  },
  { name: "Middle", temperament: neutralTemperament, avatar: { shape: "dome", color: "cobalt" } },
  {
    name: "Lively",
    temperament: { energy: "high", curiosity: "high", warmth: "high" },
    avatar: { shape: "ears", color: "tomato" },
  },
];

const bearing = (fields: Partial<AvatarBearing>): AvatarBearing => ({ ...plainBearing, ...fields });

/** A face and a word under it. */
function Captioned({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <div className="flex min-w-16 flex-col items-center gap-1">
      {children}
      <span className="text-2xs text-muted-foreground">{caption}</span>
    </div>
  );
}

/** The three temperaments side by side, idle, at `size`. */
export function Temperaments({ size }: { size: number }) {
  return (
    <div
      data-gallery-block={`personality-temperaments-${size}`}
      className="flex w-fit flex-wrap items-end gap-8 pt-10 pb-2"
    >
      {sampleTemperaments.map(({ name, temperament, avatar }) => (
        <Captioned key={name} caption={name}>
          <BotAvatar
            avatar={avatar}
            seed={`temper-${name}`}
            state="idle"
            bearing={bearing({ temperament })}
            size={size}
          />
        </Captioned>
      ))}
    </div>
  );
}

/** Each mood at full strength, on the calm bot and on the lively one. */
export function Moods({ size }: { size: number }) {
  const [calm, , lively] = sampleTemperaments;
  return (
    <div data-gallery-block="personality-moods" className="flex w-fit flex-col gap-4 pt-10 pb-2">
      {[calm, lively].flatMap((one) =>
        one === undefined
          ? []
          : [
              <div key={one.name} className="flex flex-wrap items-end gap-6">
                {avatarMoods.map((mood: AvatarMoodName) => (
                  <Captioned key={mood} caption={`${mood} · ${one.name.toLowerCase()}`}>
                    <BotAvatar
                      avatar={one.avatar}
                      seed={`mood-${one.name}-${mood}`}
                      state="idle"
                      bearing={bearing({
                        temperament: one.temperament,
                        mood: { name: mood, strength: 1 },
                      })}
                      size={size}
                    />
                  </Captioned>
                ))}
              </div>,
            ],
      )}
    </div>
  );
}

/** A working bot on each kind of work, and on work of no kind it tells apart. */
export function Works({ size }: { size: number }) {
  const works: ReadonlyArray<AvatarWork | null> = [...avatarWorks, null];
  return (
    <div
      data-gallery-block="personality-works"
      className="flex w-fit flex-wrap items-end gap-6 pt-10 pb-2"
    >
      {works.map((work) => (
        <Captioned key={work ?? "other"} caption={work ?? "other work"}>
          <BotAvatar
            avatar={{ shape: "dome", color: "cobalt" }}
            seed={`work-${work ?? "other"}`}
            state="working"
            bearing={bearing({ work })}
            size={size}
          />
        </Captioned>
      ))}
    </div>
  );
}

const [ana, bia, caio] = [BotId.make("room-ana"), BotId.make("room-bia"), BotId.make("room-caio")];

const roomMembers: ReadonlyArray<{ readonly id: BotId; readonly avatar: Avatar }> = [
  { id: ana, avatar: { shape: "drop", color: "mint" } },
  { id: bia, avatar: { shape: "ears", color: "tomato" } },
  { id: caio, avatar: { shape: "hex", color: "iris" } },
];

/** Ana and Bia share other rooms: they wave to each other. */
const roomClose: ReadonlySet<string> = new Set([pairKey(ana, bia)]);

/** Who answers in turn as the room frame plays: one member, then nobody, then another. */
const roomTurns: ReadonlyArray<ReadonlyArray<BotId>> = [[], [bia], [], [caio], [], [ana]];

/** How long each of `roomTurns` lasts, in ms. */
const ROOM_TURN = 2600;

/**
 * A room's members, live, in a row: they wave to each other as the frame
 * shows (Ana and Bia share other rooms), look at whoever answers, and nod to
 * it as it finishes.
 */
export function RoomLooks({ size }: { size: number }) {
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTurn((at) => (at + 1) % roomTurns.length), ROOM_TURN);
    return () => clearInterval(timer);
  }, []);
  const answering = roomTurns[turn] ?? [];
  const members = useMemo(() => roomMembers.map((member) => member.id), []);
  const { looks, gesture } = useRoomLooks(members, answering, roomClose);
  const step = size * 1.4;
  const handles = useRef(new Map<BotId, AvatarHandle>());
  useEffect(() => {
    if (gesture === null) return;
    for (const member of gesture.toward.keys()) handles.current.get(member)?.poke(gesture.poke);
  }, [gesture]);
  return (
    <div data-gallery-block="personality-room" className="flex w-fit items-end gap-0 pt-10 pb-2">
      {roomMembers.map((member, index) => {
        const other = looks.get(member.id);
        const at = other === undefined ? -1 : members.indexOf(other);
        const state: AvatarState = answering.includes(member.id) ? "working" : "idle";
        return (
          <div key={member.id} style={{ width: step }} className="flex justify-center">
            <BotAvatar
              ref={(handle) => {
                if (handle === null) return;
                handles.current.set(member.id, handle);
                return () => {
                  handles.current.delete(member.id);
                };
              }}
              avatar={member.avatar}
              seed={member.id}
              state={state}
              glance={
                at < 0
                  ? null
                  : glanceToward({ x: index * step, y: 0 }, { x: at * step, y: 0 }, size)
              }
              size={size}
            />
          </div>
        );
      })}
    </div>
  );
}

const momentPokes: ReadonlyArray<AvatarPoke> = ["done", "first", "milestone", "composed"];

/** The moments a bot marks, each on the calm bot and the lively one, played again every few seconds. */
export function Moments({ size }: { size: number }) {
  const [calm, , lively] = sampleTemperaments;
  const handles = useRef(new Map<string, AvatarHandle>());
  useEffect(() => {
    const play = () => {
      for (const [key, handle] of handles.current) {
        const poke = momentPokes.find((one) => key.startsWith(`${one}-`));
        if (poke !== undefined) handle.poke(poke);
      }
    };
    const first = setTimeout(play, 600);
    const again = setInterval(play, 5200);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, []);
  return (
    <div data-gallery-block="personality-moments" className="flex w-fit flex-col gap-4 pt-12 pb-2">
      {[calm, lively].flatMap((one) =>
        one === undefined
          ? []
          : [
              <div key={one.name} className="flex flex-wrap items-end gap-8">
                {momentPokes.map((poke) => {
                  const key = `${poke}-${one.name}`;
                  return (
                    <Captioned key={key} caption={`${poke} · ${one.name.toLowerCase()}`}>
                      <BotAvatar
                        ref={(handle) => {
                          if (handle === null) return;
                          handles.current.set(key, handle);
                          return () => {
                            handles.current.delete(key);
                          };
                        }}
                        avatar={one.avatar}
                        seed={`moment-${key}`}
                        state={poke === "composed" ? "working" : "idle"}
                        bearing={bearing({ temperament: one.temperament })}
                        size={size}
                      />
                    </Captioned>
                  );
                })}
              </div>,
            ],
      )}
    </div>
  );
}

/** The same idle bot by day, late in the evening and deep in the night, and one stretching at the day's first open. */
export function Night({ size }: { size: number }) {
  const hours: ReadonlyArray<readonly [string, number]> = [
    ["1 pm", 13],
    ["10:30 pm", 22.5],
    ["2 am", 2],
  ];
  const dawn = useRef<AvatarHandle>(null);
  useEffect(() => {
    const stretch = () => dawn.current?.poke("dawn");
    const first = setTimeout(stretch, 800);
    const again = setInterval(stretch, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, []);
  const [, middle] = sampleTemperaments;
  const avatar = middle?.avatar ?? { shape: "dome", color: "cobalt" };
  return (
    <div
      data-gallery-block="personality-night"
      className="flex w-fit flex-wrap items-end gap-8 pt-10 pb-2"
    >
      {hours.map(([caption, hour]) => (
        <Captioned key={caption} caption={caption}>
          <BotAvatar
            avatar={avatar}
            seed={`night-${hour}`}
            state="idle"
            bearing={bearing({ night: nightOf(hour) })}
            size={size}
          />
        </Captioned>
      ))}
      <Captioned caption="first open, 8 am">
        <BotAvatar ref={dawn} avatar={avatar} seed="night-dawn" state="idle" size={size} />
      </Captioned>
    </div>
  );
}
