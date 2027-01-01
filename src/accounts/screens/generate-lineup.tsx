"use client";

import { useRef, useState } from "react";
import { otherButtonStyle } from "@/pickup/screens/styles";
import type { Game } from "../games";
import { generateLineup, undoLineup } from "../lineup-actions";
import { describeTooFew, describeTurnout, isEnough } from "../lineup-form";
import { isTooSoon, useIsPaused, useMovesPage, useOpened } from "./moves";
import { Opening } from "./opening";
import { Question } from "./question";

const GO_BACK = "Go back";
const MAYBE_WORKED = "We got no answer. It may have worked. Trying again is safe.";

interface QuestionProps {
  onClose: () => void;
}

interface GenerateProps {
  userId: string;
  game: Game;
  /** When answers close by themselves, in words. */
  until: string;
}

/** The button with which the captain generates a lineup before its time (LOCK-14). */
export function GenerateLineup(props: GenerateProps) {
  return (
    <Opening label="Generate lineup now">
      {(close) =>
        isEnough(props.game.coming.length) ? (
          <GenerateQuestion {...props} onClose={close} />
        ) : (
          <TooFew comingCount={props.game.coming.length} onClose={close} />
        )
      }
    </Opening>
  );
}

function GenerateQuestion({ userId, game, until, onClose }: GenerateProps & QuestionProps) {
  // Something else on the page can load a newer one while the question is open.
  const [{ id, day }] = useState(game);
  return (
    <Question
      confirm={() => generateLineup(userId, id, day)}
      onClose={onClose}
      whenLost={MAYBE_WORKED}
      labels={{ yes: "Yes, generate it", waiting: "Generating…", no: GO_BACK }}
      todo="try again"
      outcome="nothing was generated"
    >
      <p>
        Generate the lineup now? Your team sees it right away, and players can&apos;t change
        their answers anymore.
      </p>
      <p>{describeTurnout(game.coming.length, game.noAnswer.length)}</p>
      <p>You can undo this until {until}.</p>
    </Question>
  );
}

/** Takes the place of the question while there can't be a lineup. */
function TooFew({ comingCount, onClose }: QuestionProps & { comingCount: number }) {
  useMovesPage();
  const isPaused = useIsPaused();
  const box = useRef<HTMLDivElement>(null);
  useOpened(box);
  return (
    <div ref={box} tabIndex={-1} className="flex w-full flex-col items-start gap-3">
      <p>{describeTooFew(comingCount)}</p>
      <button
        type="button"
        aria-disabled={isPaused}
        onClick={() => {
          if (!isTooSoon()) onClose();
        }}
        className={otherButtonStyle}
      >
        {GO_BACK}
      </button>
    </div>
  );
}

interface UndoProps {
  userId: string;
  gameId: string;
  /** Of the lineup on the page, or `null` without one. */
  version: string | null;
  /** Whether there is a lineup to see. */
  hasLineup: boolean;
  /** When answers would have closed by themselves, in words. */
  until: string;
}

/** The button with which the captain undoes that (LOCK-15). */
export function UndoLineup(props: UndoProps) {
  return (
    <Opening label="Undo lineup">
      {(close) => <UndoQuestion {...props} onClose={close} />}
    </Opening>
  );
}

function UndoQuestion({
  userId,
  gameId,
  version,
  hasLineup,
  until,
  onClose,
}: UndoProps & QuestionProps) {
  // As above.
  const [asked] = useState({ version, hasLineup });
  return (
    <Question
      confirm={() => undoLineup(userId, gameId, asked.version)}
      onClose={onClose}
      whenLost={MAYBE_WORKED}
      labels={{ yes: "Yes, undo it", waiting: "Undoing…", no: GO_BACK }}
      todo="try again"
      outcome="nothing was undone"
    >
      <p>
        {asked.hasLineup
          ? "Undo this lineup? Your team won't see it anymore, and changes you made to it are lost."
          : "Undo this?"}
      </p>
      <p>
        Everyone&apos;s answers stay as they are. Players can change them until {until}, when a
        new lineup is generated.
      </p>
    </Question>
  );
}
