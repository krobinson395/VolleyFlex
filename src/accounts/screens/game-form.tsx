"use client";

import { useRouter } from "next/navigation";
import { startTransition, useId, useRef, useState, type ComponentProps } from "react";
import { inputStyle } from "@/pickup/screens/styles";
import { describeClearing, type Clearing } from "../answers";
import { addGame, changeGame } from "../game-actions";
import {
  CLEARS_ANSWERS,
  gameContent,
  gamePath,
  readGame,
  type Game,
  type GameErrors,
} from "../games";
import { tabPath } from "../teams";
import { AccountForm, type About, type FormQuestion } from "./account-form";

type Field = keyof GameErrors;
const contentOf = (data: FormData) => readGame(data).content;
/** What the fields start with. */
type Start = Partial<Pick<Game, Field>>;

/** What to ask before a move clears something. */
const askAbout = ({ answerCount, hasLineup }: Clearing): FormQuestion => ({
  text: describeClearing(answerCount, hasLineup),
  name: CLEARS_ANSWERS,
  labels: { yes: "Yes, move it", waiting: "Moving…", no: "Go back" },
});

interface AddProps {
  userId: string;
  teamId: string;
  start: Start;
  /** Where the team has played, to suggest. */
  places: string[];
}

/** Adds a game, and then opens it. */
export function AddGameForm({ userId, teamId, start, places }: AddProps) {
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
        const { isAdded, wasAdded, clears, ...problem } = await addGame(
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
        // An earlier try added it, on another day, and someone has answered since.
        if (clears) return { question: askAbout(clears) };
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
      {(about) => <GameFields about={about} start={start} places={places} />}
    </AccountForm>
  );
}

interface ChangeProps {
  userId: string;
  game: Game;
  places: string[];
  onClose: () => void;
}

/** Changes a game, or moves it. Goes inside an `Opening`. */
export function ChangeGameForm({ userId, game, places, onClose }: ChangeProps) {
  // Something else on the page can load a newer one while the form is open.
  const [start] = useState(game);
  return (
    <AccountForm<Field>
      send={async (data, lost) => {
        const known = [gameContent(start), ...lost.map(contentOf)];
        const { clears, ...result } = await changeGame(
          userId,
          start.teamId,
          start.id,
          known,
          data,
        );
        return clears ? { question: askAbout(clears) } : result;
      }}
      onSaved={onClose}
      onCancel={onClose}
      label="Save"
      waitingLabel="Saving…"
      todo="save"
      outcome="nothing was saved"
    >
      {(about) => <GameFields about={about} start={start} places={places} />}
    </AccountForm>
  );
}

interface FieldsProps {
  about: About<Field>;
  start: Start;
  places: string[];
}

function GameFields({ about, start, places }: FieldsProps) {
  const notes = about("notes");
  const placesId = useId();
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
        note="The lineup is generated at 8:00 AM that day, or 2 hours before a game that starts earlier than 10:00 AM. Players can answer until then."
      />
      <GameField
        field={about("location")}
        label="Location"
        list={placesId}
        defaultValue={start.location}
      />
      <datalist id={placesId}>
        {places.map((place) => (
          <option key={place} value={place} />
        ))}
      </datalist>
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
  note?: string;
}

function GameField({ field, label, note, ...attributes }: FieldProps) {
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
      {note && <p className="text-sm text-muted">{note}</p>}
      {field.error}
    </div>
  );
}
