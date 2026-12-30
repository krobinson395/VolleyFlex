"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { addPlayer, type ActionResult } from "../actions";
import {
  isSameEntry,
  readEntry,
  TICK_FOR_THEM,
  type Entry,
  type HostedEntry,
} from "../entry";
import { EntryForm } from "./entry-form";
import { PlayerName } from "./player-name";
import { PrivacyLink } from "./privacy-link";
import { CONNECTION_PROBLEM } from "./problem";
import { otherButtonStyle } from "./styles";
import { useKeptForm, useUpdates } from "./updates";

interface OpenForm {
  /** The new player's ID. It stays the same until the list shows them, so that
      sending the form again after a lost reply doesn't add them twice. */
  playerId: string;
  /** The name that was sent with that ID, unless it was clearly refused. Another
      name is someone else, who needs an ID and a tick of their own. */
  triedName: string | null;
  /** The ID after that one. */
  nextId: string;
  /** What was sent last, unless something was typed since. */
  sent: Entry | null;
  isEmpty: boolean;
  /** Goes up when what was typed turns out to be for someone else. */
  round: number;
  /** The ID of the player who was added just before this. */
  previousId: string | null;
  /** Changes when the form is emptied. */
  key: string;
}

function emptyForm(playerId: string, previousId: string | null): OpenForm {
  return {
    playerId,
    triedName: null,
    nextId: playerId,
    sent: null,
    isEmpty: true,
    round: 0,
    previousId,
    key: playerId,
  };
}

interface Props {
  hostToken: string;
  players: HostedEntry[];
  isFull: boolean;
  /** When the host opens the form, or sends it. */
  onStart: () => void;
}

/** Where the host adds people, one after the other. */
export function AddPlayer({ hostToken, players, isFull, onStart }: Props) {
  const [form, setForm] = useState<OpenForm | null>(null);
  const [addedId, setAddedId] = useState<string | null>(null);
  /** The player who was added last, unless they have gone again. */
  const added = players.find(({ id }) => id === addedId);
  const isOpen = form !== null;
  useKeptForm(isOpen);

  // The list decides whether someone was added, because the reply can be lost.
  const newest = form && players.find(({ id }) => id === form.playerId);
  if (newest) {
    setAddedId(newest.id);
    if (!form.sent || !isSameEntry(form.sent, newest)) {
      // Something else was typed since. It is for the next person.
      setForm({
        ...form,
        playerId: form.nextId,
        triedName: null,
        sent: null,
        round: form.round + 1,
        previousId: newest.id,
      });
    } else {
      setForm(isFull ? null : emptyForm(form.nextId, newest.id));
    }
  } else if (!isOpen && !isFull && addedId !== null) {
    setAddedId(null);
  }

  // The box moves when the form empties. Without this, the second tap of a double
  // tap on "Add player" could tick it for the next person.
  const previousId = form?.previousId ?? null;
  const [settledId, setSettledId] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettledId(previousId), 1000);
    return () => clearTimeout(timer);
  }, [previousId]);

  const addButton = useRef<HTMLButtonElement>(null);
  const full = useRef<HTMLDivElement>(null);
  const last = useRef({ isOpen, isFull });
  const { needsFocus } = useUpdates();
  useEffect(() => {
    // The form and the button take each other's place, or the session is full.
    const hasChanged = last.current.isOpen !== isOpen || last.current.isFull !== isFull;
    last.current = { isOpen, isFull };
    if (hasChanged && !isOpen && needsFocus()) (isFull ? full : addButton).current?.focus();
  }, [isOpen, isFull, needsFocus]);

  if (!form) {
    if (isFull) {
      return (
        <div ref={full} tabIndex={-1} className="flex flex-wrap items-center gap-x-4">
          {added && <PlayerName name={added.name} after=" added." />}
          <p>This session is full.</p>
        </div>
      );
    }
    return (
      <button
        ref={addButton}
        type="button"
        onClick={() => {
          setForm(emptyForm(crypto.randomUUID(), null));
          onStart();
        }}
        className={`self-start ${otherButtonStyle}`}
      >
        Add a player
      </button>
    );
  }
  return (
    <EntryForm
      key={form.key}
      kind="host"
      entry={null}
      purpose={form.round}
      isTickOff={previousId !== null && previousId !== settledId}
      news={isFull ? "This session is full. If someone leaves, you can still add them." : undefined}
      send={async (data): Promise<ActionResult> => {
        const { entry } = readEntry(data, false);
        const nextId = crypto.randomUUID();
        if (entry && form.triedName !== null && entry.name !== form.triedName) {
          setForm(
            (current) =>
              current && {
                ...current,
                playerId: nextId,
                triedName: null,
                round: current.round + 1,
              },
          );
          return { errors: { isAdult: TICK_FOR_THEM } };
        }

        setForm((current) => current && { ...current, nextId, sent: entry });
        if (entry) setAddedId(null);
        onStart();
        let answer: ActionResult;
        try {
          answer = await addPlayer(hostToken, form.playerId, data);
        } catch {
          answer = { message: CONNECTION_PROBLEM, isUnclear: true };
        }
        // Also when it worked, because the list may not show them yet, or anymore.
        const isRefused = !answer.isUnclear && Object.keys(answer).length > 0;
        if (entry && !isRefused) {
          startTransition(() =>
            setForm((current) =>
              // Once the list shows them, the form has another ID.
              current?.playerId === form.playerId
                ? { ...current, triedName: entry.name }
                : current,
            ),
          );
        }
        return answer;
      }}
      label="Add player"
      waitingLabel="Adding…"
      onChange={(data) => {
        const isEmpty = [...data.values()].every((value) => value === "");
        setForm((current) => current && { ...current, sent: null, isEmpty });
      }}
      onCancel={() => {
        setForm(null);
        setAddedId(null);
      }}
      cancelLabel={added && form.isEmpty ? "Done" : "Cancel"}
      focusAtStart="name"
      top={added && <PlayerName name={added.name} after=" added." isBold />}
      note={
        <div>
          <p>
            People you add can&apos;t change their entry themselves, so check with them
            first.
          </p>
          <PrivacyLink />
        </div>
      }
    />
  );
}
