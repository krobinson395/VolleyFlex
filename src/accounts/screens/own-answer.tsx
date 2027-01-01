"use client";

import {
  startTransition,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { describeChoices } from "@/pickup/entry";
import { ChoiceFields, SubField } from "@/pickup/screens/choice-fields";
import { Problem } from "@/pickup/screens/problem";
import { otherButtonStyle, subheadingStyle } from "@/pickup/screens/styles";
import { describeAnswer, hasSubs, type AnswerErrors } from "../answers";
import { saveAnswer } from "../game-actions";
import { takesAnswers, type Game } from "../games";
import { GAME_HAS_MOVED } from "../messages";
import { AccountForm, type About } from "./account-form";
import { isTooSoon, useIsPaused } from "./moves";

type Field = keyof AnswerErrors;

interface Props {
  userId: string;
  game: Game;
}

interface OwnAnswerProps extends Props {
  /** What is shown instead, such as their place once there is a lineup. */
  place?: ReactNode;
}

/** The reader's own answer for a game, or the form for it while the game takes answers. */
export function OwnAnswer({ userId, game, place }: OwnAnswerProps) {
  const { myAnswer } = game;
  const isOpen = takesAnswers(game);
  /**
   * Whether "Change my answer" is open or something was chosen. The form then stays, also
   * if an answer from another device turns up.
   */
  const [keepsForm, setKeepsForm] = useState(false);
  const [wasTooLate, setWasTooLate] = useState(false);
  // When a game that was closed moves to a new day, that starts afresh.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (isOpen) setWasTooLate(false);
    else setKeepsForm(false);
  }
  const showsForm = isOpen && (keepsForm || !myAnswer);

  const isPaused = useIsPaused();
  const changeButton = useRef<HTMLButtonElement>(null);
  const isClosing = useRef(false);
  useEffect(() => {
    // What had focus went with the form.
    if (!showsForm && isClosing.current) changeButton.current?.focus();
    if (!showsForm) isClosing.current = false;
  }, [showsForm]);

  if (showsForm) {
    return (
      <AnswerForm
        userId={userId}
        game={game}
        startsOpened={keepsForm}
        onStart={() => setKeepsForm(true)}
        onClose={() => {
          isClosing.current = true;
          setKeepsForm(false);
        }}
        onTooLate={() => setWasTooLate(true)}
      />
    );
  }
  return (
    <section className="flex flex-col items-start gap-3">
      {wasTooLate && !isOpen && (
        <p role="alert" className="font-medium text-danger">
          It&apos;s too late to answer for this game.
        </p>
      )}
      {place ?? (
        <div>
          <h2 className={subheadingStyle}>
            {myAnswer ? describeAnswer(myAnswer.isComing) : "You didn't answer"}
          </h2>
          {myAnswer?.isComing && (
            <>
              <p>{describeChoices(myAnswer)}</p>
              {hasSubs(game.playerCount) && myAnswer.willingToSub && (
                <p>Willing to be a sub</p>
              )}
            </>
          )}
        </div>
      )}
      {isOpen && (
        <button
          ref={changeButton}
          type="button"
          // Not `disabled`, which would make keyboard users lose their place.
          aria-disabled={isPaused}
          onClick={() => {
            if (!isTooSoon()) setKeepsForm(true);
          }}
          className={otherButtonStyle}
        >
          Change my answer
        </button>
      )}
    </section>
  );
}

interface FormProps extends Props {
  /** Whether "Change my answer" opened it. */
  startsOpened: boolean;
  /** From the first choice on. */
  onStart: () => void;
  onClose: () => void;
  onTooLate: () => void;
}

function AnswerForm(props: FormProps) {
  const { userId, game, startsOpened, onStart, onClose, onTooLate } = props;
  // The page can change while the form is open, and that doesn't change what is chosen.
  const [{ myAnswer, lastChoices }] = useState(game);
  // Whether there is something in it that was meant for the day it shows. Still so after
  // "Save", because a move can clear the answer before the page shows it.
  const [isStarted, setIsStarted] = useState(startsOpened);
  // An answer is for the day that the page shows. If that changes under a form with something
  // in it, the person has to know. Counting the moves here, and which of them came before the
  // last "Save" below, keeps the two apart: they can happen at the same time.
  const [day, setDay] = useState(game.day);
  const [moves, setMoves] = useState(0);
  if (day !== game.day) {
    setDay(game.day);
    if (isStarted) setMoves(moves + 1);
  }
  const [saved, setSaved] = useState({ moves: 0, wasRefused: false });
  // After a refusal, the form already has this message.
  const showsMove = moves !== saved.moves && !saved.wasRefused;
  return (
    <AccountForm<Field>
      send={async (data) => {
        setSaved({ moves, wasRefused: false });
        const { isClosed, hasMoved, ...result } = await saveAnswer(
          userId,
          game.id,
          game.day,
          data,
        );
        if (isClosed) startTransition(onTooLate);
        if (hasMoved) startTransition(() => setSaved({ moves, wasRefused: true }));
        return result;
      }}
      onSaved={onClose}
      onCancel={game.myAnswer ? onClose : undefined}
      isRisky
      isRiskyToCancel
      isThere={!myAnswer}
      label="Save"
      waitingLabel="Saving…"
      todo="save"
      outcome="nothing was saved"
    >
      {(about) => (
        <>
          <AnswerFields
            about={about}
            isComing={myAnswer?.isComing}
            choices={myAnswer?.isComing ? myAnswer : lastChoices}
            showsSubs={hasSubs(game.playerCount)}
            onStart={() => {
              setIsStarted(true);
              onStart();
            }}
          />
          <p className="text-sm text-muted">
            Your teammates see whether you&apos;re coming. Only your captain sees your
            choices.
          </p>
          {showsMove && <Problem message={GAME_HAS_MOVED} />}
        </>
      )}
    </AccountForm>
  );
}

interface FieldsProps {
  about: About<Field>;
  /** What the fields start with. */
  isComing?: boolean;
  choices: Game["lastChoices"];
  showsSubs: boolean;
  onStart: () => void;
}

function AnswerFields({ about, isComing, choices, showsSubs, onStart }: FieldsProps) {
  const id = useId();
  const question = about("isComing");
  const [showsChoices, setShowsChoices] = useState(isComing === true);
  const options = useRef<HTMLFieldSetElement>(null);
  const choose = (value: string) => {
    setShowsChoices(value === "yes");
    onStart();
  };
  const catchChoice = useEffectEvent(() => {
    const chosen = options.current?.querySelector<HTMLInputElement>("input:checked");
    if (chosen) choose(chosen.value);
  });
  // For a choice made before the page became interactive.
  useEffect(() => catchChoice(), []);

  const option = (value: "yes" | "no", label: string) => (
    <div className="flex items-center gap-3">
      <input
        {...question.attributes}
        id={`${id}-${value}`}
        type="radio"
        value={value}
        defaultChecked={isComing === (value === "yes")}
        autoComplete="off"
        onChange={() => choose(value)}
        className="size-6 shrink-0"
      />
      <label htmlFor={`${id}-${value}`} className="py-1">
        {label}
      </label>
    </div>
  );
  return (
    <>
      <fieldset ref={options} className="flex flex-col gap-2">
        <legend className={`${subheadingStyle} mb-2`}>Are you coming?</legend>
        {option("yes", "I'm coming")}
        {option("no", "I can't come")}
        {question.error}
      </fieldset>
      {/* Hidden rather than removed, so that they keep what was chosen. */}
      <div hidden={!showsChoices} className="flex flex-col gap-5">
        <ChoiceFields
          about={(field) => {
            const { attributes, error } = about(field);
            return { attributes: { ...attributes, autoComplete: "off" }, error };
          }}
          start={choices}
        />
        {showsSubs && (
          <SubField
            label="I'm willing to be a sub"
            note="There are only subs in a game with 8 or more players."
            isWilling={choices?.willingToSub}
          />
        )}
      </div>
    </>
  );
}
