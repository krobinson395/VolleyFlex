"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { CONNECTION_PROBLEM, Problem as ProblemText } from "@/pickup/screens/problem";
import { mainButtonStyle, otherButtonStyle } from "@/pickup/screens/styles";
import type { Problem } from "../change";
import { isTooSoon, useIsPaused, useMovesPage, useOpened } from "./moves";
import { SessionProblem } from "./session-problem";

/** Asked in place of the fields before the form is saved. */
export interface FormQuestion {
  text: string;
  /** What "yes" adds to the form when it is sent again. */
  name: string;
  labels: { yes: string; waiting: string; no: string };
}

type Result<Field extends string> = Problem & {
  errors?: Partial<Record<Field, string>>;
  /** What is wrong, if it isn't only text. */
  details?: ReactNode;
  question?: FormQuestion;
  /** Whether the form stays, also if nothing is wrong. */
  staysOpen?: true;
};

/** Gives the attributes of a field, and what is wrong with it. */
export type About<Field extends string> = (field: Field) => {
  attributes: {
    id: string;
    name: string;
    required: true;
    "aria-invalid": boolean;
    "aria-describedby": string | undefined;
  };
  error: ReactNode;
};

interface Props<Field extends string> {
  /**
   * Gives back an empty result when it worked. `lost` is everything that was sent before
   * and got no answer, so that it may have worked already.
   */
  send: (data: FormData, lost: FormData[]) => Promise<Result<Field>>;
  onSaved?: () => void;
  /**
   * Adds a "Cancel" button. The form then takes the place of the button that opened it.
   * If the page may be out of date by then, that button loads it again instead.
   */
  onCancel?: () => void;
  cancelLabel?: string;
  /** Whether sending it by accident, with a double tap, would matter. */
  isRisky?: boolean;
  /** The same for "Cancel", in a form so short that it is near the button that opened it. */
  isRiskyToCancel?: boolean;
  /** Whether the page starts with this form. Then nothing moved when it appeared. */
  isThere?: boolean;
  /** What the main button says. */
  label: string;
  waitingLabel: string;
  /** See `SessionProblem`. */
  maybeDone?: string;
  todo: string;
  outcome: string;
  /** What to say instead of the message if nobody can know whether it worked. */
  whenLost?: ReactNode;
  /** The fields. */
  children: (about: About<Field>) => ReactNode;
}

/** What the forms on the account pages share. They keep what was typed in them. */
export function AccountForm<Field extends string>({
  send,
  onSaved,
  onCancel,
  cancelLabel = "Cancel",
  isRisky = false,
  isRiskyToCancel = false,
  isThere = false,
  label,
  waitingLabel,
  maybeDone,
  todo,
  outcome,
  whenLost,
  children,
}: Props<Field>) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [lost, setLost] = useState<FormData[]>([]);
  const [isOutdated, setIsOutdated] = useState(false);
  const [wasAsked, setWasAsked] = useState(false);
  /** Whether "yes" to the last question gave a message, which is below the fields. */
  const [hasFailed, setHasFailed] = useState(false);
  const [result, submit, pending] = useActionState(
    async (previous: Result<Field>, data: FormData): Promise<Result<Field>> => {
      const addToLost = () => startTransition(() => setLost([...lost, data]));
      const isYes = previous.question !== undefined && data.has(previous.question.name);
      try {
        const answer = await send(data, lost);
        if (answer.isLost) addToLost();
        if (answer.isOutdated) startTransition(() => setIsOutdated(true));
        if (answer.question) startTransition(() => setWasAsked(true));
        if (isYes) {
          const { message, details, problem } = answer;
          startTransition(() => setHasFailed(Boolean(message || details || problem)));
        }
        if (onSaved && Object.keys(answer).length === 0) startTransition(onSaved);
        return answer;
      } catch {
        addToLost();
        if (isYes) startTransition(() => setHasFailed(true));
        return { message: CONNECTION_PROBLEM, isLost: true };
      }
    },
    {},
  );
  /** The answer with the question that was answered with "no". */
  const [declined, setDeclined] = useState<Result<Field>>();
  const question = result === declined ? undefined : result.question;
  const isAsking = question !== undefined;
  useMovesPage(isAsking, isThere);
  const isPaused = useIsPaused();
  // The buttons of the question and of the form take each other's place.
  const canSendByAccident = isRisky || wasAsked;
  const canCancelByAccident = isRiskyToCancel || wasAsked;

  // Not when "Cancel" is added later, while someone is filling it in.
  const [opens] = useState(onCancel !== undefined);
  useOpened(form, !isAsking && !hasFailed && (opens || wasAsked));
  /** The question or message, with the buttons. */
  const buttonBox = useRef<HTMLDivElement>(null);
  useOpened(buttonBox, isAsking);
  // The form is back then, and can be so long that nobody would see the message from its start.
  useOpened(buttonBox, !isAsking && hasFailed);

  useEffect(() => {
    if (result.errors) {
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [result]);

  const about: About<Field> = (field) => {
    const error = result.errors?.[field];
    const errorId = `${id}-${field}-error`;
    return {
      attributes: {
        id: `${id}-${field}`,
        name: field,
        required: true,
        "aria-invalid": error !== undefined,
        "aria-describedby": error ? errorId : undefined,
      },
      error: error && (
        <p id={errorId} className="font-medium text-danger">
          {error}
        </p>
      ),
    };
  };

  const isLost = Boolean(result.isLost && whenLost);
  return (
    <form
      ref={form}
      noValidate
      action={submit}
      onSubmit={(event) => {
        if (pending || (canSendByAccident && isTooSoon())) event.preventDefault();
      }}
      // React empties a form after its action. This keeps what the person typed.
      onReset={(event) => event.preventDefault()}
      className="flex flex-col gap-5"
    >
      {/* Hidden rather than removed, so that it keeps what was typed. */}
      <div hidden={isAsking} className="flex flex-col gap-5">
        {children(about)}
      </div>
      <div
        ref={buttonBox}
        tabIndex={isAsking || hasFailed ? -1 : undefined}
        className="flex scroll-mb-4 flex-col gap-5"
      >
        {question && <p>{question.text}</p>}
        <div>
          <ProblemText message={isLost ? undefined : result.message} isWaiting={pending} />
          <div role="alert">{!pending && (isLost ? whenLost : result.details)}</div>
          <SessionProblem
            problem={result.problem}
            isWaiting={pending}
            maybeDone={maybeDone}
            todo={todo}
            outcome={outcome}
          />
        </div>
        <div className="flex flex-wrap gap-3">
          {/* Not `disabled`, which would make keyboard users lose their place. */}
          <button
            name={question?.name}
            aria-disabled={pending || (canSendByAccident && isPaused)}
            className={mainButtonStyle}
          >
            {pending
              ? (question?.labels.waiting ?? waitingLabel)
              : (question?.labels.yes ?? label)}
          </button>
          {question && (
            <button
              type="button"
              aria-disabled={pending || isPaused}
              onClick={() => {
                if (pending || isTooSoon()) return;
                setDeclined(result);
                setHasFailed(false);
              }}
              className={otherButtonStyle}
            >
              {question.labels.no}
            </button>
          )}
          {onCancel && !question && (
            <button
              type="button"
              aria-disabled={pending || (canCancelByAccident && isPaused)}
              onClick={(event) => {
                if (pending) return;
                // Not with the keyboard (0 clicks), because that takes going there first.
                if (canCancelByAccident && event.detail > 0 && isTooSoon()) return;
                if (lost.length > 0 || isOutdated) window.location.reload();
                else onCancel();
              }}
              className={otherButtonStyle}
            >
              {cancelLabel}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
