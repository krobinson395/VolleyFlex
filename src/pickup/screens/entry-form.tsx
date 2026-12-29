"use client";

import { useRouter } from "next/navigation";
import {
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { saveEntry, type ActionResult } from "../actions";
import { CHOICE_LABELS, CHOICES, type Entry } from "../entry";
import { CONNECTION_PROBLEM, Problem } from "./problem";
import { inputStyle, mainButtonStyle, otherButtonStyle } from "./styles";

const COOKIES_NEEDED =
  "You haven't been added, because your browser is blocking cookies. We use one to remember which entry is yours. Allow cookies for this site, then try again.";

const ENTRY_REMOVED =
  "Your entry has been removed. To rejoin, confirm that you're 18 or older and press Join.";

interface Props {
  joinCode: string;
  /** The entry to change, or `null` to join. */
  me: Entry | null;
  onSend: () => void;
  onSaved: () => void;
  onCancel: () => void;
}

export function EntryForm({ joinCode, me, onSend, onSaved, onCancel }: Props) {
  const router = useRouter();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const firstSelect = useRef<HTMLSelectElement>(null);
  const [firstChoice, setFirstChoice] = useState<string>(me?.firstChoice ?? "");

  const [result, save, pending] = useActionState(
    async (_previous: ActionResult, data: FormData): Promise<ActionResult> => {
      onSend();
      let answer: ActionResult;
      try {
        answer = await saveEntry(joinCode, data);
        // Once only. A browser that refuses cookies would be asked forever.
        if (answer.sendAgain) answer = await saveEntry(joinCode, data);
      } catch {
        return { message: CONNECTION_PROBLEM };
      }
      if (answer.sendAgain) return { message: COOKIES_NEEDED };
      if (!answer.message && !answer.errors) startTransition(onSaved);
      // Changing an entry never asks about age, so the entry must be gone. The
      // new page turns this form into one for joining.
      if (answer.errors?.isAdult && me) {
        router.refresh();
        return { ...answer, message: ENTRY_REMOVED };
      }
      return answer;
    },
    {},
  );
  const { message, errors = {} } = result;
  const waiting = me ? "Saving…" : "Joining…";

  useEffect(() => {
    // Catches a choice made before the page became interactive.
    if (firstSelect.current) setFirstChoice(firstSelect.current.value);
  }, []);

  useEffect(() => {
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    // Also when `me` goes, because that adds the question about age.
  }, [result, me]);

  const errorProps = (field: keyof typeof errors) => ({
    id: `${id}-${field}`,
    name: field,
    "aria-invalid": errors[field] !== undefined,
    "aria-describedby": errors[field] ? `${id}-${field}-error` : undefined,
  });
  const errorText = (field: keyof typeof errors) =>
    errors[field] && (
      <p id={`${id}-${field}-error`} className="font-medium text-danger">
        {errors[field]}
      </p>
    );

  return (
    <form
      ref={form}
      noValidate
      action={save}
      onSubmit={(event) => {
        if (pending) event.preventDefault();
      }}
      // React empties a form after its action. This keeps what the person typed.
      onReset={(event) => event.preventDefault()}
      className="flex flex-col gap-5"
    >
      <noscript>
        <p className="font-medium text-danger">Turn on JavaScript to use this form.</p>
      </noscript>

      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-name`} className="font-semibold">
          Your name
        </label>
        <input
          {...errorProps("name")}
          required
          autoComplete="nickname"
          defaultValue={me?.name}
          className={inputStyle}
        />
        {errorText("name")}
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-firstChoice`} className="font-semibold">
          First choice
        </label>
        <select
          {...errorProps("firstChoice")}
          ref={firstSelect}
          required
          defaultValue={me?.firstChoice}
          onChange={(event) => setFirstChoice(event.target.value)}
          className={inputStyle}
        >
          <ChoiceOptions />
        </select>
        {errorText("firstChoice")}
      </div>

      {/* Hidden rather than removed, so it keeps its answer. */}
      <div hidden={firstChoice === "fill"} className="flex flex-col gap-2">
        <label htmlFor={`${id}-secondChoice`} className="font-semibold">
          Second choice
        </label>
        <select
          {...errorProps("secondChoice")}
          required
          defaultValue={me?.secondChoice ?? ""}
          className={inputStyle}
        >
          <ChoiceOptions except={firstChoice} />
        </select>
        {errorText("secondChoice")}
      </div>

      <div className="flex items-center gap-3">
        <input
          type="checkbox"
          id={`${id}-willingToSub`}
          name="willingToSub"
          defaultChecked={me?.willingToSub}
          className="size-6 shrink-0"
        />
        <label htmlFor={`${id}-willingToSub`}>I&apos;m willing to be a sub</label>
      </div>

      {!me && (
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

      {!me && (
        <p>
          Everyone with the link can see your name. Only the host can see your choices.
        </p>
      )}
      <Problem message={message} isWaiting={pending} />
      <div className="flex flex-wrap gap-3">
        {/* Not `disabled`, which would make keyboard users lose their place. */}
        <button aria-disabled={pending} className={mainButtonStyle}>
          {pending ? waiting : me ? "Save changes" : "Join"}
        </button>
        {me && (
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
        <span role="status" className="sr-only">
          {pending && waiting}
        </span>
      </div>
    </form>
  );
}

function ChoiceOptions({ except }: { except?: string }) {
  return (
    <>
      <option value="">Choose a position</option>
      {CHOICES.filter((choice) => choice === "fill" || choice !== except).map(
        (choice) => (
          <option key={choice} value={choice}>
            {CHOICE_LABELS[choice]}
          </option>
        ),
      )}
    </>
  );
}
