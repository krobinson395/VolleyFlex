"use client";

import {
  startTransition,
  useActionState,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CONNECTION_PROBLEM, Problem as ProblemText } from "@/pickup/screens/problem";
import { mainButtonStyle, otherButtonStyle } from "@/pickup/screens/styles";
import type { Problem } from "../change";
import { isTooSoon, useIsPaused, useMovesPage, useOpened } from "./moves";
import { SessionProblem } from "./session-problem";

interface Answer extends Problem {
  /** What is wrong, if it isn't only text. */
  details?: ReactNode;
}

interface Props {
  /** What is asked. */
  children: ReactNode;
  /**
   * What "yes" does. Gives back an empty result when the question can close. `isRetry`
   * says whether an earlier answer got lost, so that it may have worked already.
   */
  confirm: (isRetry: boolean) => Promise<Answer>;
  /**
   * If the page may be out of date by then, as after a lost answer, the button that says no loads
   * it again instead.
   */
  onClose: () => void;
  onLost?: () => void;
  /** What to say after a lost answer, instead of the usual message. */
  whenLost?: string;
  labels: { yes: string; waiting: string; no: string };
  /** See `SessionProblem`. */
  todo: string;
  outcome: string;
}

/** Asks before something that can't simply be undone. Goes inside an `Opening`. */
export function Question(props: Props) {
  const { children, confirm, onClose, onLost, whenLost, labels, todo, outcome } = props;
  const [wasLost, setWasLost] = useState(false);
  const [isOutdated, setIsOutdated] = useState(false);
  const [result, submit, pending] = useActionState(
    async (): Promise<Answer> => {
      let answer: Answer;
      try {
        answer = await confirm(wasLost);
      } catch {
        answer = { message: CONNECTION_PROBLEM, isLost: true };
      }
      if (answer.isLost) {
        startTransition(() => {
          setWasLost(true);
          onLost?.();
        });
      }
      if (answer.isOutdated) startTransition(() => setIsOutdated(true));
      if (Object.keys(answer).length === 0) startTransition(onClose);
      return answer;
    },
    {},
  );
  // A double tap on the button that asks could otherwise answer before anyone has read
  // the question.
  useMovesPage();
  const isPaused = useIsPaused();
  const question = useRef<HTMLFormElement>(null);
  useOpened(question);
  const message = (result.isLost && whenLost) || result.message;
  return (
    <form
      ref={question}
      tabIndex={-1}
      action={submit}
      onSubmit={(event) => {
        if (pending || isTooSoon()) event.preventDefault();
      }}
      className="flex w-full flex-col gap-3"
    >
      {children}
      <div>
        <ProblemText message={message} isWaiting={pending} />
        <div role="alert">{!pending && result.details}</div>
        <SessionProblem
          problem={result.problem}
          isWaiting={pending}
          todo={todo}
          outcome={outcome}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        {/* Not `disabled`, which would make keyboard users lose their place. */}
        <button aria-disabled={pending || isPaused} className={mainButtonStyle}>
          {pending ? labels.waiting : labels.yes}
        </button>
        <button
          type="button"
          aria-disabled={pending}
          onClick={() => {
            if (pending) return;
            // The page may be out of date, or is.
            if (wasLost || isOutdated) window.location.reload();
            else onClose();
          }}
          className={otherButtonStyle}
        >
          {labels.no}
        </button>
      </div>
    </form>
  );
}
