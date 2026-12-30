"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { changePlayer, removePlayer, type ActionResult } from "../actions";
import { describeChoices, type Entry, type HostedEntry, type ShownEntry } from "../entry";
import { updateRows, type Row } from "../rows";
import { AddPlayer } from "./add-player";
import { EntryForm } from "./entry-form";
import { PlayerName } from "./player-name";
import { RemoveQuestion } from "./remove-question";
import { otherButtonStyle, subheadingStyle, warningStyle } from "./styles";
import { useKeptForm, useUpdates, WithRefresh } from "./updates";

interface Props {
  hostToken: string;
  players: HostedEntry[];
  isFull: boolean;
  /** Shown when the teams were made for other players. */
  warning: string | false;
}

/** Everyone in the session, where the host adds, changes and removes them. */
export function HostPlayers({ hostToken, players, isFull, warning }: Props) {
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  /** The name of the player who was just removed, until the host does something else. */
  const [removed, setRemoved] = useState<string | null>(null);
  function setIsOpen(id: string, isOpen: boolean) {
    setRemoved(null);
    setOpenIds((current) => {
      const next = new Set(current);
      if (isOpen) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  const [list, setList] = useState(() => ({
    players,
    openIds,
    rows: updateRows([], players, openIds),
  }));
  if (list.players !== players || list.openIds !== openIds) {
    setList({ players, openIds, rows: updateRows(list.rows, players, openIds) });
  }

  // A player can go with the button or form that had focus.
  const heading = useRef<HTMLHeadingElement>(null);
  const { hasLostFocus, needsFocus } = useUpdates();
  useEffect(() => {
    if (hasLostFocus() && needsFocus()) heading.current?.focus();
  }, [list, hasLostFocus, needsFocus]);

  return (
    <section className="flex flex-col gap-5">
      <WithRefresh>
        <h2 ref={heading} tabIndex={-1} className={subheadingStyle}>
          Players ({players.length})
        </h2>
      </WithRefresh>
      {removed !== null && <PlayerName name={removed} after=" removed." isBold />}
      {warning && <p className={warningStyle}>{warning}</p>}
      <AddPlayer
        hostToken={hostToken}
        players={players}
        isFull={isFull}
        onStart={() => setRemoved(null)}
      />
      {players.length === 0 && <p>Nobody has joined yet.</p>}
      <ol className="list-decimal space-y-5 pl-8">
        {list.rows.map((row) => (
          <PlayerRow
            key={row.player.id}
            {...row}
            hostToken={hostToken}
            isOpen={openIds.has(row.player.id)}
            setIsOpen={(isOpen) => setIsOpen(row.player.id, isOpen)}
            onRemoved={() => {
              setIsOpen(row.player.id, false);
              setRemoved(row.player.name);
            }}
          />
        ))}
      </ol>
    </section>
  );
}

interface RowProps extends Row {
  hostToken: string;
  /** Whether the host is changing this player. */
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
  onRemoved: () => void;
}

function PlayerRow({
  player,
  isGone,
  hostToken,
  isOpen,
  setIsOpen,
  onRemoved,
}: RowProps) {
  const changeButton = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(isOpen);
  const { needsFocus } = useUpdates();
  useEffect(() => {
    if (wasOpen.current && !isOpen && needsFocus()) changeButton.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen, needsFocus]);

  return (
    // Someone who has gone isn't counted.
    <li className={isGone ? "list-none [counter-increment:list-item_0]" : undefined}>
      {isOpen ? (
        <ChangePlayer
          hostToken={hostToken}
          player={player}
          isGone={isGone}
          onDone={() => setIsOpen(false)}
          onRemoved={onRemoved}
        />
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 flex-[1_1_8rem]">
            <PlayerName name={player.name} isBold />
            <Choices entry={player} />
          </div>
          <button
            ref={changeButton}
            type="button"
            onClick={() => setIsOpen(true)}
            className={otherButtonStyle}
          >
            Change
          </button>
        </div>
      )}
    </li>
  );
}

function Choices({ entry }: { entry: Entry }) {
  return (
    <>
      <p>{describeChoices(entry)}</p>
      {entry.willingToSub && <p>Willing to be a sub</p>}
    </>
  );
}

interface ChangeProps {
  hostToken: string;
  player: HostedEntry;
  isGone: boolean;
  onDone: () => void;
  onRemoved: () => void;
}

/** The host's form for one player, which can also remove them. */
function ChangePlayer({ hostToken, player, isGone, onDone, onRemoved }: ChangeProps) {
  useKeptForm(true);
  const [wantsToRemove, setWantsToRemove] = useState(false);
  const isAsking = wantsToRemove && !isGone;

  const question = useRef<HTMLDivElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const gone = useRef<HTMLDivElement>(null);
  const last = useRef({ isAsking, isGone });
  const { needsFocus } = useUpdates();
  useEffect(() => {
    const { current: before } = last;
    last.current = { isAsking, isGone };
    // Only pressing "Remove player" asks, and that button is hidden now.
    if (isAsking && !before.isAsking) question.current?.focus();
    else if (isGone && !before.isGone && needsFocus()) gone.current?.focus();
    else if (!isAsking && before.isAsking && needsFocus()) removeButton.current?.focus();
  }, [isAsking, isGone, needsFocus]);

  const hasTyped = useRef(false);
  async function save(data: FormData, shown: ShownEntry): Promise<ActionResult> {
    hasTyped.current = false;
    const answer = await changePlayer(hostToken, player.id, data, shown);
    // Something typed while it was being saved isn't saved yet, so the form stays.
    if (Object.keys(answer).length === 0 && !hasTyped.current) startTransition(onDone);
    return answer;
  }

  return (
    <>
      {isAsking && (
        <RemoveQuestion
          remove={() => removePlayer(hostToken, player.id)}
          onRemoved={onRemoved}
          onKeep={() => setWantsToRemove(false)}
          labels={{ remove: "Yes, remove", waiting: "Removing…", keep: "Keep player" }}
        >
          <div ref={question} tabIndex={-1}>
            <PlayerName name={player.name} before="Remove " after="?" isBold />
            <Choices entry={player} />
          </div>
        </RemoveQuestion>
      )}
      <EntryForm
        // Hidden rather than removed, so that it keeps what was typed.
        hidden={isAsking}
        kind="host"
        entry={player}
        purpose="change"
        send={save}
        label="Save changes"
        waitingLabel="Saving…"
        onCancel={onDone}
        onChange={() => {
          hasTyped.current = true;
        }}
        focusAtStart="form"
        note={
          isGone && (
            <div ref={gone} tabIndex={-1} className="font-medium text-danger">
              <PlayerName name={player.name} after=" isn't in this session anymore." />
            </div>
          )
        }
        onRemove={isGone ? undefined : () => setWantsToRemove(true)}
        removeButton={removeButton}
      />
    </>
  );
}
