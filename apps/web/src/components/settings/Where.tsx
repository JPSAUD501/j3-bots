// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import type { DesktopLocal, DesktopServer } from "../../shell/data";
import { StopUsingComputer } from "../LocalMode";
import { LeftHere, MoveToAnotherServer, UseThisComputer } from "../LocalSettings";
import { ChangeServer } from "../ServerAddress";
import { Section } from "../SettingsSection";
import { SettingAnchor } from "./found";
import { SettingRow } from "./rows";

/**
 * Settings → Where your bots live, in the desktop app: on this computer,
 * moving them and stopping using it; on a server, its address, changing it
 * and using this computer instead.
 */
export function WherePage({
  server,
  local,
}: {
  readonly server: DesktopServer | undefined;
  readonly local: DesktopLocal | undefined;
}) {
  const [leftHereDeleted, setLeftHereDeleted] = useState(false);
  if (local !== undefined) {
    return (
      <>
        <SettingRow setting="botsHere" />
        {/* Moving and stopping take the bots off this computer: ruled off from the rest. */}
        <Section apart>
          <div className="flex flex-wrap items-start gap-2">
            <SettingAnchor setting="moveBots">
              <MoveToAnotherServer onMove={local.moveAway} />
            </SettingAnchor>
            <SettingAnchor setting="stopUsingComputer">
              <StopUsingComputer onStop={local.stopUsing} />
            </SettingAnchor>
          </div>
        </Section>
      </>
    );
  }
  if (server === undefined) return null;
  return (
    <Section>
      <SettingRow setting="botsOnServer">
        <p className="font-mono text-2xs break-all text-muted-foreground">{server.address}</p>
      </SettingRow>
      <div className="flex flex-wrap items-start gap-2">
        {server.chooseThisComputer !== undefined && (
          <UseThisComputer address={server.address} onUse={server.chooseThisComputer} />
        )}
        <SettingAnchor setting="changeServer">
          <ChangeServer
            address={server.address}
            onChange={server.forget}
            paired
            className="items-start"
          />
        </SettingAnchor>
      </div>
      {server.leftHere !== undefined && !leftHereDeleted && (
        <LeftHere
          moved={server.leftHere.moved}
          onDelete={() =>
            server.leftHere === undefined
              ? Promise.resolve(false)
              : server.leftHere.deleteData().then((deleted) => {
                  if (deleted) setLeftHereDeleted(true);
                  return deleted;
                })
          }
        />
      )}
    </Section>
  );
}
