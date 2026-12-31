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
import { isTooSoon, useIsPaused, useMovesPage } from "./moves";
import { SessionProblem } from "./session-problem";

type Result<Field extends string> = Problem & { errors?: Partial<Record<Field, string>> };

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
   * Gives back an empty result when it worked. `isRetry` says whether an earlier answer got
   * lost, so that it may have worked already.
   */
  send: (data: FormData, isRetry: boolean) => Promise<Result<Field>>;
  onSaved?: () => void;
  /**
   * Adds a "Cancel" button. The form then takes the place of the button that opened it.
   * After a lost answer, that button loads the page again instead.
   */
  onCancel?: () => void;
  cancelLabel?: string;
  /** Whether sending it by accident, with a double tap, would matter. */
  isRisky?: boolean;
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
  const [wasLost, setWasLost] = useState(false);
  const [result, submit, pending] = useActionState(
    async (_previous: Result<Field>, data: FormData): Promise<Result<Field>> => {
      try {
        const answer = await send(data, wasLost);
        if (answer.isLost) startTransition(() => setWasLost(true));
        if (onSaved && Object.keys(answer).length === 0) startTransition(onSaved);
        return answer;
      } catch {
        startTransition(() => setWasLost(true));
        return { message: CONNECTION_PROBLEM, isLost: true };
      }
    },
    {},
  );
  useMovesPage();
  const isPaused = useIsPaused() && isRisky;

  const wasOpened = onCancel !== undefined;
  useEffect(() => {
    // The button that opened the form is gone.
    if (wasOpened) form.current?.querySelector("input")?.focus();
  }, [wasOpened]);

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
        if (pending || (isRisky && isTooSoon())) event.preventDefault();
      }}
      // React empties a form after its action. This keeps what the person typed.
      onReset={(event) => event.preventDefault()}
      className="flex flex-col gap-5"
    >
      {children(about)}
      <div>
        <ProblemText message={isLost ? undefined : result.message} isWaiting={pending} />
        <div role="alert">{isLost && !pending && whenLost}</div>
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
        <button aria-disabled={pending || isPaused} className={mainButtonStyle}>
          {pending ? waitingLabel : label}
        </button>
        {onCancel && (
          <button
            type="button"
            aria-disabled={pending}
            onClick={() => {
              if (pending) return;
              // The page may be out of date.
              if (wasLost) window.location.reload();
              else onCancel();
            }}
            className={otherButtonStyle}
          >
            {cancelLabel}
          </button>
        )}
      </div>
    </form>
  );
}
