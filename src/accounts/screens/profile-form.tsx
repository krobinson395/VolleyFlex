"use client";

import { startTransition, useActionState, useEffect, useId, useRef } from "react";
import { CONNECTION_PROBLEM, Problem } from "@/pickup/screens/problem";
import { inputStyle, mainButtonStyle, otherButtonStyle } from "@/pickup/screens/styles";
import { saveProfile, type ProfileResult } from "../actions";

interface Props {
  /** The account that this form is for. */
  userId: string;
  /** The name to change, or `null` to finish signing up, which asks about age. */
  displayName: string | null;
  onSaved: () => void;
  onCancel?: () => void;
}

export function ProfileForm({ userId, displayName, onSaved, onCancel }: Props) {
  const id = useId();
  const isNew = displayName === null;
  const form = useRef<HTMLFormElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  const [result, submit, pending] = useActionState(
    async (_previous: ProfileResult, data: FormData): Promise<ProfileResult> => {
      try {
        const answer = await saveProfile(userId, isNew, data);
        if (Object.keys(answer).length === 0) startTransition(onSaved);
        return answer;
      } catch {
        return { message: CONNECTION_PROBLEM };
      }
    },
    {},
  );
  const { errors = {} } = result;

  useEffect(() => {
    // The button that opened the form is gone.
    if (!isNew) nameInput.current?.focus();
  }, [isNew]);

  useEffect(() => {
    if (result.errors) {
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [result]);

  const errorProps = (field: "displayName" | "isAdult") => ({
    id: `${id}-${field}`,
    name: field,
    "aria-invalid": errors[field] !== undefined,
    "aria-describedby": errors[field] ? `${id}-${field}-error` : undefined,
  });
  const errorText = (field: "displayName" | "isAdult") =>
    errors[field] && (
      <p id={`${id}-${field}-error`} className="font-medium text-danger">
        {errors[field]}
      </p>
    );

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
      {isNew && <p>To finish signing up, choose a name. Your teammates will see it.</p>}
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-displayName`} className="font-semibold">
          Display name
        </label>
        <input
          {...errorProps("displayName")}
          ref={nameInput}
          required
          autoComplete="nickname"
          defaultValue={displayName ?? ""}
          className={inputStyle}
        />
        {errorText("displayName")}
      </div>

      {isNew && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <input
              {...errorProps("isAdult")}
              type="checkbox"
              required
              className="size-6 shrink-0"
            />
            <label htmlFor={`${id}-isAdult`}>I&apos;m 18 or older</label>
          </div>
          {errorText("isAdult")}
        </div>
      )}

      <div>
        <Problem message={result.message} isWaiting={pending} />
        <div role="alert">
          {result.problem === "signed out" && !pending && (
            <p className="font-medium text-danger">
              You&apos;re not signed in anymore.{" "}
              {/* In a new tab, so that nothing typed is lost. */}
              <a href="/account" target="_blank" className="underline">
                Sign in again
              </a>
              , then save.
            </p>
          )}
          {result.problem === "someone else" && !pending && (
            <p className="font-medium text-danger">
              Someone else has signed in since you opened this page, so nothing was saved.{" "}
              <a href="/account" className="underline">
                Open your account
              </a>
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap gap-3">
        {/* Not `disabled`, which would make keyboard users lose their place. */}
        <button aria-disabled={pending} className={mainButtonStyle}>
          {pending ? "Saving…" : "Save"}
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
