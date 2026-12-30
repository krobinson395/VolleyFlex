"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
  type ReactNode,
} from "react";
import { CONNECTION_PROBLEM, Problem as ProblemText } from "@/pickup/screens/problem";
import { mainButtonStyle, otherButtonStyle } from "@/pickup/screens/styles";
import type { Problem } from "../change";
import { useMovesPage } from "./just-moved";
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
  /** Gives back an empty result when it worked. */
  send: (data: FormData) => Promise<Result<Field>>;
  onSaved?: () => void;
  /** Adds a "Cancel" button. The form then takes the place of the button that opened it. */
  onCancel?: () => void;
  /** What the main button says. */
  label: string;
  waitingLabel: string;
  /** See `SessionProblem`. */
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
  label,
  waitingLabel,
  todo,
  outcome,
  whenLost,
  children,
}: Props<Field>) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [result, submit, pending] = useActionState(
    async (_previous: Result<Field>, data: FormData): Promise<Result<Field>> => {
      try {
        const answer = await send(data);
        if (onSaved && Object.keys(answer).length === 0) startTransition(onSaved);
        return answer;
      } catch {
        return { message: CONNECTION_PROBLEM, isLost: true };
      }
    },
    {},
  );
  useMovesPage();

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
        if (pending) event.preventDefault();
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
          todo={todo}
          outcome={outcome}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        {/* Not `disabled`, which would make keyboard users lose their place. */}
        <button aria-disabled={pending} className={mainButtonStyle}>
          {pending ? waitingLabel : label}
        </button>
        {onCancel && (
          <button
            type="button"
            aria-disabled={pending}
            onClick={() => {
              if (!pending) onCancel();
            }}
            className={otherButtonStyle}
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
