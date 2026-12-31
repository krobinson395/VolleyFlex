"use client";

import { useRouter } from "next/navigation";
import { startTransition, useRef, useState, type ComponentProps } from "react";
import { inputStyle } from "@/pickup/screens/styles";
import { addGame, changeGame } from "../game-actions";
import {
  gameContent,
  gamePath,
  readGame,
  type Game,
  type GameErrors,
} from "../games";
import { tabPath } from "../teams";
import { AccountForm, type About } from "./account-form";

type Field = keyof GameErrors;
const contentOf = (data: FormData) => readGame(data).content;
/** What the fields start with. */
type Start = Partial<Pick<Game, Field>>;

interface AddProps {
  userId: string;
  teamId: string;
  start: Start;
}

/** Adds a game, and then opens it. */
export function AddGameForm({ userId, teamId, start }: AddProps) {
  const router = useRouter();
  // The same for as long as the form is open, so that trying again after a lost answer
  // never adds a second game.
  const gameId = useRef<string>(undefined);
  const teamsGames = (
    // In a new tab, so that nothing typed is lost.
    <a href={tabPath(teamId, "schedule")} target="_blank" className="underline">
      team&apos;s games
    </a>
  );
  return (
    <AccountForm<Field>
      send={async (data, lost) => {
        const id = (gameId.current ??= crypto.randomUUID());
        const known = lost.map(contentOf);
        const { isAdded, wasAdded, ...problem } = await addGame(
          userId,
          teamId,
          id,
          known,
          data,
        );
        if (wasAdded) {
          const details = (
            <p className="font-medium text-danger">
              This game was already added, and has changed since. Nothing was saved. Check
              the {teamsGames}.
            </p>
          );
          return { details };
        }
        // As part of the form's action, which keeps the button from working again until
        // the game is there. Not `push`, because Back shouldn't lead to the sent form.
        if (isAdded) startTransition(() => router.replace(gamePath(teamId, id)));
        return problem;
      }}
      label="Add game"
      waitingLabel="Adding…"
      todo="add the game"
      outcome="no game was added"
      whenLost={
        <p className="font-medium text-danger">
          We got no answer. The game may have been added. Trying again here is safe. Before
          you start over, check the {teamsGames}.
        </p>
      }
    >
      {(about) => <GameFields about={about} start={start} />}
    </AccountForm>
  );
}

interface ChangeProps {
  userId: string;
  game: Game;
  onClose: () => void;
}

/** Changes a game, or moves it. Goes inside an `Opening`. */
export function ChangeGameForm({ userId, game, onClose }: ChangeProps) {
  // Something else on the page can load a newer one while the form is open.
  const [start] = useState(game);
  return (
    <AccountForm<Field>
      send={(data, lost) => {
        const known = [gameContent(start), ...lost.map(contentOf)];
        return changeGame(userId, start.teamId, start.id, known, data);
      }}
      onSaved={onClose}
      onCancel={onClose}
      label="Save"
      waitingLabel="Saving…"
      todo="save"
      outcome="nothing was saved"
    >
      {(about) => <GameFields about={about} start={start} />}
    </AccountForm>
  );
}

function GameFields({ about, start }: { about: About<Field>; start: Start }) {
  const notes = about("notes");
  return (
    <>
      {/* The date it can have at most keeps the year to 4 digits while typing. */}
      <GameField
        field={about("day")}
        label="Date"
        type="date"
        max="9999-12-31"
        defaultValue={start.day}
      />
      <GameField
        field={about("startTime")}
        label="Start time"
        type="time"
        defaultValue={start.startTime}
      />
      <GameField field={about("location")} label="Location" defaultValue={start.location} />
      <GameField
        field={about("opponent")}
        label="Opponent (optional)"
        required={false}
        defaultValue={start.opponent ?? ""}
      />
      <div className="flex flex-col gap-2">
        <label htmlFor={notes.attributes.id} className="font-semibold">
          Notes (optional)
        </label>
        <textarea
          {...notes.attributes}
          required={false}
          rows={4}
          defaultValue={start.notes ?? ""}
          className={inputStyle}
        />
        {notes.error}
      </div>
    </>
  );
}

interface FieldProps extends ComponentProps<"input"> {
  field: ReturnType<About<Field>>;
  label: string;
}

function GameField({ field, label, ...attributes }: FieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={field.attributes.id} className="font-semibold">
        {label}
      </label>
      <input
        {...field.attributes}
        autoComplete="off"
        {...attributes}
        className={inputStyle}
      />
      {field.error}
    </div>
  );
}
