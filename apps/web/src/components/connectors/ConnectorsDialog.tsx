// SPDX-License-Identifier: AGPL-3.0-or-later
import { Dialog } from "@base-ui/react/dialog";
import type { ConnectorsPlace } from "@j3-bots/client-runtime/presentation";
import type { Bot, Connector, Skill } from "@j3-bots/contracts";
import { ArrowLeftIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useI18n } from "../../app/context";
import { useHeldWhileClosing } from "../../lib/useHeldWhileClosing";
import { PageStack, useFocusOnPage } from "../PageStack";
import { placeKey } from "../settings/place";
import { Button } from "../ui/button";
import { dialogBackdrop, DialogHeader, panelDialog } from "../ui/dialog";
import { ConnectorPage } from "./ConnectorPage";
import { ConnectorsHome } from "./ConnectorsHome";
import type { ConnectorsIntents } from "./screen";
import { SkillRemoval } from "./SkillRemoval";
import { skillAt, type SkillPlace, SkillPage, type SkillsIntents } from "./Skills";
import { Icon } from "../ui/icon";

interface ConnectorsDialogProps {
  /** Where it opens; null while it is closed. */
  readonly opening: ConnectorsPlace | null;
  /**
   * Put aside for another dialog, as Settings when the operator goes to their
   * secrets: closed, with its pages and what they hold kept, to come back as
   * they were.
   */
  readonly aside: boolean;
  /** Null until they load. */
  readonly connectors: ReadonlyArray<Connector> | null;
  /** The connectors are as last heard, not as the server has them now: which bots may use one waits. */
  readonly stale: boolean;
  readonly bots: ReadonlyArray<Bot>;
  /** Every bot's skills and each bot's own; null until they load. */
  readonly skills: ReadonlyArray<Skill> | null;
  /** A connection to the server is open now: changing a connector needs one. */
  readonly connected: boolean;
  readonly intents: ConnectorsIntents;
  readonly skillsIntents: SkillsIntents;
  readonly onClose: () => void;
}

/**
 * Where the operator looks after the services and skills their bots added:
 * their connectors and the skills, and a page for each. Each page opens over
 * the one before, and Back returns to it. On a phone it takes the screen;
 * from the tablet layout up it is a panel.
 */
export function ConnectorsDialog({ opening, aside, onClose, ...rest }: ConnectorsDialogProps) {
  const shown = useHeldWhileClosing(opening);
  const titleId = useId();
  return (
    <Dialog.Root
      open={opening !== null && !aside}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onOpenChangeComplete={(open) => {
        if (!open) shown.closed();
      }}
    >
      <Dialog.Portal keepMounted={opening !== null && aside}>
        <Dialog.Backdrop className={dialogBackdrop} />
        <Dialog.Popup
          aria-labelledby={titleId}
          className={panelDialog({ size: "lg", phone: "page", fill: true })}
        >
          {shown.held !== null && (
            <ConnectorsScreen
              key={shown.held.opening}
              titleId={titleId}
              opening={shown.held.value}
              onClose={onClose}
              {...rest}
            />
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export type ConnectorsScreenProps = Omit<ConnectorsDialogProps, "opening" | "aside"> & {
  /** The id its title takes, which names the dialog that holds it. */
  readonly titleId: string;
  readonly opening: ConnectorsPlace;
};

/** A page's key, which the row that opens it carries too. */
const keyOfPage = (place: ConnectorsPlace | SkillPlace) =>
  placeKey({ page: "connectors", sub: place._tag === "home" ? null : place });

/**
 * What the connectors dialog holds: its pages, as a stack. The last is shown,
 * and Back takes it off.
 */
export function ConnectorsScreen({ titleId, opening, onClose, ...props }: ConnectorsScreenProps) {
  const { t } = useI18n();
  const from = (place: ConnectorsPlace): ReadonlyArray<ConnectorsPlace | SkillPlace> =>
    place._tag === "home" ? [place] : [{ _tag: "home" }, place];
  const [stack, setStack] = useState(() => from(opening));
  // Opened at another place while it shows, as from the desktop app's quick
  // access with this screen already up: it goes there, over its list.
  const [openedAt, setOpenedAt] = useState(opening);
  if (openedAt !== opening) {
    setOpenedAt(opening);
    setStack(from(opening));
  }
  const place = stack.at(-1) ?? { _tag: "home" };
  const go = (next: ConnectorsPlace | SkillPlace) => setStack([...stack, next]);
  const back = () => setStack(stack.slice(0, -1));
  const skill = place._tag === "skill" ? skillAt(props.skills, place) : null;
  // Asked here: a skill's page goes as it is removed.
  const [removing, setRemoving] = useState<Skill | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const path = stack.map((each) => keyOfPage(each));
  useFocusOnPage(path.at(-1) ?? "", page, () => null);

  return (
    <>
      <DialogHeader
        titleId={titleId}
        title={place._tag === "skill" ? t("skills.title") : t("connectors.title")}
        start={
          stack.length > 1 && (
            <Button
              variant="ghost-muted"
              size="icon"
              aria-label={t("connectors.back")}
              onClick={back}
            >
              <Icon icon={ArrowLeftIcon} className="rtl:-scale-x-100" />
            </Button>
          )
        }
        closeLabel={t("connectors.close")}
        onClose={onClose}
      />
      <PageStack path={path} pageRef={page} focusable className="overflow-y-auto px-4 py-5">
        {place._tag === "home" && (
          <div className="flex flex-col gap-8">
            {!props.connected && (
              <p className="text-sm text-muted-foreground">{t("connection.changes.offline")}</p>
            )}
            <ConnectorsHome
              connectors={props.connectors}
              skills={props.skills}
              bots={props.bots}
              onOpen={go}
            />
          </div>
        )}
        {place._tag === "connector" && (
          <ConnectorPage
            key={place.connectorId}
            connector={
              props.connectors?.find((candidate) => candidate.id === place.connectorId) ?? null
            }
            loading={props.connectors === null}
            stale={props.stale}
            signInOnOpen={place.signIn}
            bots={props.bots}
            connected={props.connected}
            intents={props.intents}
            onRemoved={back}
          />
        )}
        {place._tag === "skill" && (
          <SkillPage
            key={`${place.scope._tag === "bot" ? place.scope.botId : "all-bots"}/${place.name}`}
            skill={skill}
            loading={props.skills === null}
            bots={props.bots}
            connected={props.connected}
            intents={props.skillsIntents}
            onRemove={() => setRemoving(skill)}
          />
        )}
      </PageStack>
      <SkillRemoval
        about={removing}
        onConfirm={(removed) => {
          // Its page goes first, so it never shows the skill gone.
          back();
          props.skillsIntents.remove(removed);
        }}
        onClose={() => setRemoving(null)}
        focusAfter={() => page.current}
      />
    </>
  );
}
