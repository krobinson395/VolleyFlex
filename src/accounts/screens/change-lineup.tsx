"use client";

import {
  startTransition,
  useEffect,
  useId,
  useOptimistic,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { FULL_LINEUP } from "@/matching/rules";
import { CHOICE_LABELS, readChoices } from "@/pickup/entry";
import { ChoiceFields } from "@/pickup/screens/choice-fields";
import { PlayerName } from "@/pickup/screens/player-name";
import { CONNECTION_PROBLEM } from "@/pickup/screens/problem";
import {
  inputStyle,
  nameBoxStyle,
  otherButtonStyle,
  subheadingStyle,
  warningStyle,
} from "@/pickup/screens/styles";
import { publishLineup, workOutLineup, type WorkOutResult } from "../lineup-actions";
import {
  describeNeeded,
  dropMissingPlaces,
  findProblems,
  isEnough,
  isSamePlace,
  placesFor,
  type DraftPlayer,
  type LineupDraft,
  type SentPlayer,
} from "../lineup-form";
import type { Numbers, Place } from "../lineups";
import { AccountForm, type About, type FormQuestion } from "./account-form";
import { Choices } from "./choices";
import { isTooSoon, useIsPaused, useMovesPage } from "./moves";
import { Opening } from "./opening";

interface Props {
  userId: string;
  gameId: string;
  draft: LineupDraft;
  /** What the button is between, and the form takes the place of. */
  above: ReactNode;
  below: ReactNode;
  /** The other button for a lineup, if there is one. */
  beside: ReactNode;
}

/** The button with which the captain changes the lineup, and its form (LOCK-6). */
export function ChangeLineup({ above, below, beside, ...props }: Props) {
  return (
    <Opening label="Change lineup" above={above} below={below} beside={beside}>
      {(close) => <ChangeLineupForm {...props} onClose={close} />}
    </Opening>
  );
}

/** What is chosen in the box of a player who was added. Empty while nothing is. */
interface Entered {
  firstChoice: string;
  secondChoice: string;
}

/** Someone in the form. */
interface FormPlayer extends Pick<DraftPlayer, "id" | "name" | "answer"> {
  place: Place | null;
  /** The place from when the form opened, or when it was last worked out. */
  start: { place: Place | null; isChosen: boolean };
  /** Only counts for someone without an answer. Kept while they aren't coming. */
  entered: Entered;
  /** What their place was worked out with. */
  numbers: Numbers;
}

const openWith = (player: DraftPlayer): FormPlayer => {
  const { id, name, answer, place, isPlaceChosen, addedChoices, madeWith } = player;
  const { missPoints, subAppearances } = madeWith ?? player;
  return {
    id,
    name,
    answer,
    place,
    start: { place, isChosen: isPlaceChosen },
    entered: {
      firstChoice: addedChoices?.firstChoice ?? "fill",
      secondChoice: addedChoices?.secondChoice ?? "",
    },
    numbers: { missPoints, subAppearances },
  };
};

/** Whether the captain chose this place, now or in an earlier change. */
const isChosen = ({ place, start }: FormPlayer) =>
  place !== null && (start.isChosen || !isSamePlace(place, start.place));

const readEntered = ({ entered }: FormPlayer) =>
  readChoices(new Map(Object.entries(entered)), false);

/** The fields of a player's box. */
const fieldOf = (player: FormPlayer, field: keyof Entered) => `${player.id}-${field}`;

/** What to show until something in the form changes. */
interface Notice {
  text: string;
  /** Whether it's at the start of the form, and not beside "Work it out again". */
  isOnTop: boolean;
}

const INCOMPLETE = "This lineup isn't complete yet.";
const STAYS = "The lineup stays the same, because nothing has changed.";
const STAYS_WITH_NEW = "The lineup stays the same, also with the new miss points.";

type Worked = NonNullable<WorkOutResult["workedOut"]>;

/** The names of the buttons, which say what to do. "Publish" has none. */
const WORKS_OUT = "worksOut";
const REPLACES = "replaces";
const askToReplace: FormQuestion = {
  text: "This replaces the places you chose.",
  name: REPLACES,
  labels: { yes: "Yes, replace them", waiting: "Working it out…", no: "Go back" },
};

interface FormProps extends Omit<Props, "above" | "below" | "beside"> {
  onClose: () => void;
}

function ChangeLineupForm({ userId, gameId, draft, onClose }: FormProps) {
  const id = useId();
  // Something else on the page can load a newer one while the form is open.
  const [{ version, players }] = useState(draft);
  const startsEmpty = players.every(({ place }) => !place);
  const [coming, setComing] = useState(() =>
    dropMissingPlaces(players.filter(({ isComing }) => isComing).map(openWith)),
  );
  const [others, setOthers] = useState(() =>
    players.filter(({ isComing }) => !isComing).map(openWith),
  );
  const [notice, setNotice] = useState<Notice | null>(null);
  /** What waits for an answer. Until then nothing can be changed, so that nothing gets lost. */
  const [waiting, setWaiting] = useOptimistic<"publishing" | "working out" | null>(null);
  const isWaiting = waiting !== null;

  // Counts what moves the buttons, so that a second tap can't press another one.
  const [moves, setMoves] = useState(0);
  useMovesPage(moves);
  const isPaused = useIsPaused();

  /** The player whose field or button gets the focus, because what had it is gone. */
  const focusNext = useRef<string>(null);
  const focusId = (playerId: string) => `${id}-${playerId}`;
  useEffect(() => {
    if (focusNext.current) document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  }, [coming]);
  /** What is needed, far above the button that was pressed. */
  const needed = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (notice?.text === INCOMPLETE) needed.current?.focus();
  }, [notice]);

  const change = (next: FormPlayer[]) => {
    setComing(dropMissingPlaces(next));
    setNotice(null);
  };
  const update = (player: FormPlayer, changes: Partial<FormPlayer>) =>
    change(coming.map((one) => (one === player ? { ...one, ...changes } : one)));
  const add = (player: FormPlayer) => {
    change([...coming, player]);
    setOthers(others.filter((one) => one !== player));
    setMoves(moves + 1);
    focusNext.current = focusId(player.id);
  };
  const takeOut = (player: FormPlayer) => {
    const index = coming.indexOf(player);
    change(coming.filter((one) => one !== player));
    setOthers([...others, { ...player, place: null }]);
    setMoves(moves + 1);
    focusNext.current = focusId((coming[index + 1] ?? coming[index - 1] ?? player).id);
  };

  const problems = findProblems(coming);
  const canPlay = isEnough(coming.length);

  /** What is wrong with the choices that the captain entered. */
  const findErrors = () => {
    const errors: Record<string, string> = {};
    for (const player of coming) {
      if (player.answer) continue;
      for (const [field, error] of Object.entries(readEntered(player).errors ?? {})) {
        errors[fieldOf(player, field as keyof Entered)] = error;
      }
    }
    return Object.keys(errors).length > 0 ? errors : null;
  };

  const workOut = async (isSure: boolean) => {
    const errors = findErrors();
    if (errors) return { errors };
    if (!isSure && coming.some(isChosen)) return { question: askToReplace };
    setWaiting("working out");
    const sent = coming.map((player) => ({ playerId: player.id, ...readEntered(player).choices }));
    try {
      const { workedOut, ...problem } = await workOutLineup(userId, gameId, version, sent);
      if (!workedOut) return problem;
      // After the question, the form is shown from its start.
      fillIn(workedOut, isSure);
      return { staysOpen: true } as const;
    } catch {
      // Not as a lost answer, because nothing was going to be published.
      return { message: CONNECTION_PROBLEM };
    }
  };

  const fillIn = ({ places, numbers }: Worked, isOnTop: boolean) => {
    const next = coming.map((player): FormPlayer => {
      const { position, isSub } = places.find(({ playerId }) => playerId === player.id)!;
      const place = { position, isSub };
      return { ...player, place, start: { place, isChosen: false }, numbers: numbers[player.id] };
    });
    const isSame = next.every(({ place }, index) => isSamePlace(place, coming[index].place));
    const hasNewNumbers = next.some(({ numbers: now }, index) => {
      const before = coming[index].numbers;
      return now.missPoints !== before.missPoints || now.subAppearances !== before.subAppearances;
    });
    startTransition(() => {
      setComing(next);
      // Whoever isn't coming now is new when they are added later.
      setOthers(
        others.map((player) => ({
          ...player,
          start: { place: null, isChosen: false },
          // They can have left the team.
          numbers: numbers[player.id] ?? player.numbers,
        })),
      );
      setNotice(isSame ? { text: hasNewNumbers ? STAYS_WITH_NEW : STAYS, isOnTop } : null);
      // Otherwise nothing above the buttons changes.
      if (!isSame) setMoves(moves + 1);
    });
  };

  const publish = async () => {
    if (problems.length > 0) {
      startTransition(() => {
        setNotice({ text: INCOMPLETE, isOnTop: true });
        setMoves(moves + 1);
      });
      return { staysOpen: true } as const;
    }
    const errors = findErrors();
    if (errors) return { errors };
    const sent = coming.map((player): SentPlayer => {
      const choices = player.answer ? null : readEntered(player).choices;
      // Without a lineup, the places in the form don't count.
      const place = canPlay ? player.place : null;
      return {
        playerId: player.id,
        position: place?.position ?? null,
        isSub: place?.isSub ?? false,
        isPlaceChosen: canPlay && isChosen(player),
        firstChoice: choices?.firstChoice ?? null,
        secondChoice: choices?.secondChoice ?? null,
        ...player.numbers,
      };
    });
    setWaiting("publishing");
    return publishLineup(userId, gameId, version, sent);
  };

  const label = canPlay ? "Publish" : "Publish without a lineup";
  return (
    <AccountForm<string>
      send={(data) =>
        data.has(WORKS_OUT) || data.has(REPLACES) ? workOut(data.has(REPLACES)) : publish()
      }
      onSaved={onClose}
      onCancel={onClose}
      isRisky
      isRiskyToCancel
      label={label}
      waitingLabel={waiting === "working out" ? label : "Publishing…"}
      todo="try again"
      outcome="nothing was published"
      whenLost={
        <p className="font-medium text-danger">
          We got no answer. The lineup may have been published. Trying again is safe.
        </p>
      }
    >
      {(about) => (
        <>
          <h2 className={subheadingStyle}>Change lineup</h2>
          <div ref={needed} tabIndex={-1} className="flex scroll-mt-4 flex-col gap-3">
            {notice?.isOnTop && (
              <p
                role="alert"
                className={`font-medium ${notice.text === INCOMPLETE ? "text-danger" : ""}`}
              >
                {notice.text}
              </p>
            )}
            <p>{describeNeeded(coming.length)}</p>
            {problems.length > 0 && (
              <div className={warningStyle}>
                {problems.map((problem) => (
                  <p key={problem} className="wrap-anywhere">
                    {problem}
                  </p>
                ))}
              </div>
            )}
          </div>
          {coming.length > 0 && (
            <section className="flex flex-col gap-3">
              <h3 className="font-semibold">Coming ({coming.length})</h3>
              <ul className="flex flex-col gap-4">
                {coming.map((player) => (
                  <li key={player.id} className="flex flex-col gap-3">
                    <PlaceField
                      id={focusId(player.id)}
                      player={player}
                      comingCount={coming.length}
                      showsSubs={players.length > FULL_LINEUP}
                      isWaiting={isWaiting}
                      onChange={(place) => update(player, { place })}
                      onTakeOut={() => takeOut(player)}
                    />
                    {!player.answer && (
                      <ChoicesBox
                        about={about}
                        player={player}
                        isWaiting={isWaiting}
                        onChange={(entered) => update(player, { entered })}
                      />
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {others.length > 0 && (
            <section className="flex flex-col gap-3">
              <h3 className="font-semibold">Not coming ({others.length})</h3>
              <ul className="flex flex-col gap-2">
                {others.map((player) => (
                  <li key={player.id} className="flex items-center justify-between gap-x-4">
                    <div className="min-w-0">
                      <PlayerName name={player.name} isBold />
                    </div>
                    <button
                      id={focusId(player.id)}
                      type="button"
                      // Not `disabled`, which would make keyboard users lose their place.
                      aria-disabled={isWaiting || isPaused}
                      onClick={() => {
                        if (!isWaiting && !isTooSoon()) add(player);
                      }}
                      className={otherButtonStyle}
                    >
                      Add
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {canPlay && (
            <div className="flex flex-col items-start gap-3">
              <button
                name={WORKS_OUT}
                aria-disabled={isWaiting || isPaused}
                className={otherButtonStyle}
              >
                {waiting === "working out"
                  ? askToReplace.labels.waiting
                  : startsEmpty
                    ? "Work it out"
                    : "Work it out again"}
              </button>
              {notice && !notice.isOnTop && (
                <p role="alert" className="font-medium">
                  {notice.text}
                </p>
              )}
            </div>
          )}
          <p>Your team sees nothing until you publish.</p>
        </>
      )}
    </AccountForm>
  );
}

interface PlaceProps {
  id: string;
  player: FormPlayer;
  comingCount: number;
  showsSubs: boolean;
  isWaiting: boolean;
  onChange: (place: Place | null) => void;
  onTakeOut: () => void;
}

const NOT_COMING = "not coming";
const valueOf = (place: Place | null) =>
  place ? `${place.position}${place.isSub ? " sub" : ""}` : "";

/** A player who is coming, with the list of places. */
function PlaceField(props: PlaceProps) {
  const { id, player, comingCount, showsSubs, isWaiting, onChange, onTakeOut } = props;
  const places = placesFor(comingCount);
  return (
    // Beside each other, or below each other when the text is large.
    <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
      <div className="min-w-0 flex-[1_1_9rem]">
        <label
          htmlFor={id}
          className={`${nameBoxStyle} block leading-relaxed font-semibold`}
        >
          <bdi>{player.name}</bdi>
        </label>
        {player.answer && <Choices player={player.answer} showsSubs={showsSubs} />}
      </div>
      <div className="min-w-0 flex-[1_1_9rem]">
        <select
          id={id}
          value={valueOf(player.place)}
          disabled={isWaiting}
          onChange={({ target: { value } }) => {
            if (value === NOT_COMING) onTakeOut();
            else onChange(places.find((place) => valueOf(place) === value) ?? null);
          }}
          className={inputStyle}
        >
          {places.map((place) => (
            <option key={valueOf(place)} value={valueOf(place)}>
              {CHOICE_LABELS[place.position]}
              {place.isSub && " (sub)"}
            </option>
          ))}
          <option value="">No place yet</option>
          <option value={NOT_COMING}>Not coming</option>
        </select>
      </div>
    </div>
  );
}

interface BoxProps {
  about: About<string>;
  player: FormPlayer;
  isWaiting: boolean;
  onChange: (entered: Entered) => void;
}

/** What a player whom the captain added would like to play. */
function ChoicesBox({ about, player, isWaiting, onChange }: BoxProps) {
  // The fields keep what is chosen by themselves, until the player is taken out.
  const [start] = useState(player.entered);
  const { name, entered } = player;
  return (
    <section
      onChange={(event) => {
        const { name: field, value } = event.target as unknown as HTMLSelectElement;
        const next =
          field === fieldOf(player, "firstChoice")
            ? { ...entered, firstChoice: value }
            : { ...entered, secondChoice: value };
        // The list of second choices doesn't have the first one, except for Fill.
        if (next.secondChoice === next.firstChoice && value !== "fill") next.secondChoice = "";
        onChange(next);
      }}
      className="flex flex-col gap-3 rounded-md border border-muted p-[min(1rem,4vw)]"
    >
      <h4 className={`${nameBoxStyle} font-semibold`}>
        <bdi>{name}</bdi>&apos;s choices
      </h4>
      <p className="text-sm wrap-anywhere text-muted">
        You added <bdi>{name}</bdi>. Choose what they&apos;d like to play, or leave Fill.
      </p>
      <ChoiceFields
        about={(field) => {
          const { attributes, error } = about(fieldOf(player, field));
          return { attributes: { ...attributes, disabled: isWaiting }, error };
        }}
        start={start}
      />
    </section>
  );
}
