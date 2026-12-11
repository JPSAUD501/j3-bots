// SPDX-License-Identifier: AGPL-3.0-or-later
import type { FormationPhase } from "@j3-bots/client-runtime/presentation";
import {
  avatarEye,
  playAvatar,
  resolveAvatar,
  roomPicture,
  teamMotion,
} from "@j3-bots/design-tokens";
import { type CSSProperties, type Ref, useEffect, useEffectEvent, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import { reducedMotion } from "../../lib/motion";
import type { AvatarEntrance, AvatarHandle } from "../avatar/BotAvatar";
import { RoomAvatar, type RoomAvatarMember } from "../avatar/RoomAvatar";
import "./teamDrag.css";

/** How long after the faces are in they melt into the blob, in ms, when they came in with no entrance. */
const MELT_AFTER = 350;

/**
 * Where a formed room's picture is: its faces, as any room's (`faces`);
 * melted into one blob while its team builds (`blob`); or split back out of
 * it once ready, with a ring and a greeting (`split`).
 */
type Showing = "faces" | "blob" | "split";

/** The share of each member's part of the blob that runs into the next one's. */
const BLEND = 0.2;

/**
 * The blob's colors: a part of it for each member, in the room's order, each
 * running softly into the next, so two members of close colors still read
 * as two as it turns.
 */
const blobStyle = (members: ReadonlyArray<RoomAvatarMember>, size: number): CSSProperties => {
  const colors = members.map((member) => `var(--bot-${resolveAvatar(member.avatar).color})`);
  const part = 360 / Math.max(1, colors.length);
  const blend = part * BLEND;
  const parts = colors.map(
    (color, index) =>
      `${color} ${(index * part + blend / 2).toFixed(1)}deg ${((index + 1) * part - blend / 2).toFixed(1)}deg`,
  );
  const first = colors[0] ?? "var(--muted)";
  return {
    width: size,
    height: size,
    "--team-blob": `conic-gradient(${first} 0deg, ${parts.join(", ")}, ${first} 360deg)`,
    "--team-ring": `conic-gradient(${[...colors, colors[0] ?? "var(--muted)"].join(", ")})`,
    "--team-swirl": `${teamMotion.building.swirl}s`,
    "--team-melt": `${teamMotion.building.melt}s`,
    "--team-ring-from": String(teamMotion.building.ring.from),
    "--team-ring-to": String(teamMotion.building.ring.to),
    "--team-ring-time": `${teamMotion.building.ring.seconds}s`,
    "--team-lens": avatarEye.lens,
    "--team-pupil": avatarEye.pupil,
  } as CSSProperties;
};

/**
 * A formed room's picture while its team builds and as it becomes ready
 * (decision 0188, `teamMotion.building`): its faces melt into one soft blob
 * of their colors, which swirls slowly with a pair of eyes for as long as the
 * server says the team is building (`formationPhase`). Ready, the blob
 * splits back into the faces with a pop, a thin ring of their colors grows
 * out from it and fades, and the faces greet each other: a blink, a look at
 * the others, a bounce (`teamMotion.greet`). Then they rest. A picture first
 * shown ready is the room's own. Under reduced motion the blob stands still
 * and every change is a fade.
 */
export function FormationPicture({
  members,
  phase,
  size,
  entrance = false,
  hidden,
}: {
  readonly members: ReadonlyArray<RoomAvatarMember>;
  readonly phase: FormationPhase;
  readonly size: number;
  readonly entrance?: false | AvatarEntrance;
  /** Members whose faces are still flying in from a drag: they melt once every one has landed. */
  readonly hidden?: ReadonlySet<string>;
}) {
  const [showing, setShowing] = useState<Showing>("faces");
  // With an entrance, they melt once they have landed; one that does not play never lands.
  const [melting, setMelting] = useState(
    () => phase === "building" && (entrance === false || reducedMotion()),
  );
  const [awake, setAwake] = useState(false);
  const faces = useRef(new Map<string, AvatarHandle>());

  // Building, the faces melt into the blob once they are in; ready, a blob splits.
  if (phase === "building" && showing === "split") setShowing("faces");
  if (phase === "ready" && showing === "blob") setShowing("split");
  const landed = hidden === undefined || members.every((member) => !hidden.has(member.id));
  useEffect(() => {
    if (phase !== "building" || !melting || !landed) return;
    const melt = window.setTimeout(() => setShowing("blob"), MELT_AFTER);
    return () => window.clearTimeout(melt);
  }, [phase, melting, landed]);

  // Split, they greet each other once they are out, and then rest.
  useEffect(() => {
    if (showing !== "split" || reducedMotion()) return;
    const wake = window.setTimeout(() => setAwake(true), teamMotion.picture.spring.duration * 0.6);
    return () => window.clearTimeout(wake);
  }, [showing]);
  const greet = useEffectEvent(() => {
    const picture = roomPicture(members.length);
    members.forEach((member, index) => {
      const slot = picture.faces[index];
      if (slot === undefined) return;
      // Each looks toward the others: across the picture's middle.
      const side = slot.x + slot.size / 2 < 0.5 ? 1 : -1;
      faces.current.get(member.id)?.change((sim) => playAvatar(sim, teamMotion.greet, side));
    });
  });
  useEffect(() => {
    if (!awake) return;
    greet();
    const last = teamMotion.greet.at(-1)?.until ?? 0;
    const rest = window.setTimeout(() => setAwake(false), last * 1000 + 300);
    return () => window.clearTimeout(rest);
  }, [awake]);

  const faceRef =
    (id: string): Ref<AvatarHandle> =>
    (handle) => {
      if (handle === null) faces.current.delete(id);
      else faces.current.set(id, handle);
    };

  const style = blobStyle(members, size);
  return (
    <span className="team-picture relative inline-block shrink-0" style={style}>
      {showing === "split" && <span aria-hidden className="team-ring" />}
      <span
        className={cn("team-faces absolute inset-0", showing === "blob" && "team-melted")}
        aria-hidden
      >
        <RoomAvatar
          key={showing === "split" ? "split" : "faces"}
          members={members}
          size={size}
          split={showing === "split"}
          awake={awake}
          faceRef={faceRef}
          {...(hidden === undefined ? {} : { hidden })}
          entrance={
            entrance === false || showing !== "faces"
              ? false
              : {
                  ...entrance,
                  onLanded: () => {
                    entrance.onLanded?.();
                    setMelting(true);
                  },
                }
          }
        />
      </span>
      {(showing === "blob" || showing === "split") && (
        <span aria-hidden className={cn("team-blob", showing === "split" && "team-blob-gone")}>
          <span className="team-blob-swirl" />
          <span className="team-blob-eyes">
            <span className="team-blob-eye">
              <span />
            </span>
            <span className="team-blob-eye">
              <span />
            </span>
          </span>
        </span>
      )}
    </span>
  );
}
