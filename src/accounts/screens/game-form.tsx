"use client";

import { useRouter } from "next/navigation";
import {
  startTransition,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { inputStyle } from "@/pickup/screens/styles";
import { useBrowserValue } from "@/pickup/screens/use-browser-value";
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
import { describeLineupTime, readLineupTime, type LineupTime } from "../lineup-times";
import { tabPath } from "../teams";
import { AccountForm, type About, type FormQuestion } from "./account-form";
import { LineupTimeFields } from "./lineup-time-fields";

type Field = keyof GameErrors;
const contentOf = (data: FormData) => readGame(data).content;
/** What the fields start with. */
type Start = Partial<Pick<Game, Field | "lineupTime">>;

/** What to ask before a move clears something. */
const askAbout = ({ answerCount, hasLineup }: Clearing): FormQuestion => ({
  text: describeClearing(answerCount, hasLineup),
  name: CLEARS_ANSWERS,
  labels: { yes: "Yes, move it", waiting: "Moving…", no: "Go back" },
});

/** What decides when the lineup is generated, apart from what is in the form. */
interface Timing {
  timeZone: string;
  teamLineupTime: LineupTime;
  /** The game as it is saved, unless it is a new one. */
  saved?: Game;
}

interface AddProps {
  userId: string;
  teamId: string;
  start: Start;
  timing: Timing;
  /** Where the team has played, to suggest. */
  places: string[];
}

/** Adds a game, and then opens it. */
export function AddGameForm({ userId, teamId, start, timing, places }: AddProps) {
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
      {(about) => (
        <GameFields about={about} start={start} timing={timing} places={places} />
      )}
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
  // The newest is right for the text about the lineup, because that is what saving goes by.
  const timing = {
    timeZone: game.timeZone,
    teamLineupTime: game.teamLineupTime!,
    saved: game,
  };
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
      {(about) => (
        <GameFields about={about} start={start} timing={timing} places={places} />
      )}
    </AccountForm>
  );
}

interface TimeProps {
  about: About<Field>;
  start: Start;
  timing: Timing;
}

interface FieldsProps extends TimeProps {
  places: string[];
}

function GameFields({ about, start, timing, places }: FieldsProps) {
  const notes = about("notes");
  const placesId = useId();
  return (
    <>
      <TimeFields about={about} start={start} timing={timing} />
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

/** The fields that decide when the lineup is generated. Only these change while typing in them. */
function TimeFields({ about, start, timing }: TimeProps) {
  const { timeZone, teamLineupTime, saved } = timing;
  const fields = useRef<HTMLDivElement>(null);
  const [filled, setFilled] = useState({
    day: start.day ?? "",
    startTime: start.startTime ?? "",
    lineupTime: start.lineupTime ?? null,
  });
  const read = () => {
    const form = new FormData(fields.current!.closest("form")!);
    setFilled({
      day: String(form.get("day")),
      startTime: String(form.get("startTime")),
      lineupTime: readLineupTime(form).lineupTime,
    });
  };
  // Catches what was typed before the page became interactive.
  useEffect(read, []);
  // Only in the browser, so that its clock and the server's can't disagree about the first page.
  const text = useBrowserValue(() => {
    const lineupTime = filled.lineupTime ?? teamLineupTime;
    const now = new Date();
    // The page can be from before the game locked.
    const isLocked =
      saved && (saved.areAnswersClosed || Date.parse(saved.answersCloseAt) <= now.getTime());
    const lockedDay = isLocked ? saved.day : undefined;
    try {
      return describeLineupTime(filled, { timeZone, lineupTime, now, lockedDay }) ?? "";
    } catch {
      // An old browser may not know the time zone. The form works without the text.
      return "";
    }
  }, "");
  return (
    <div ref={fields} onChange={read} className="flex flex-col gap-5">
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
      <LineupTimeFields start={start.lineupTime ?? null} usual={teamLineupTime}>
        {text && <p className="text-sm text-muted">{text}</p>}
      </LineupTimeFields>
    </div>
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
