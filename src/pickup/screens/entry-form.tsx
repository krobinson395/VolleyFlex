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
import { useSending, useUpdates } from "./updates";

const COOKIES_NEEDED =
  "You haven't been added, because your browser is blocking cookies. We use one to remember which entry is yours. Allow cookies for this site, then try again.";

/** What someone filling in the form should know, whether or not they press Join. */
function explainPage(isFull: boolean, wasRemoved: boolean): string | undefined {
  const next = isFull
    ? "This session is full. If someone leaves, you can still join."
    : wasRemoved && "To rejoin, confirm that you're 18 or older and press Join.";
  if (!next) return undefined;
  return wasRemoved ? `Your entry has been removed. ${next}` : next;
}

interface Props {
  joinCode: string;
  /** The entry to change, or `null` to join. */
  me: Entry | null;
  isFull: boolean;
  /** From the first touch, so that the form can stay with everything typed. */
  onStart: () => void;
  onSend: () => void;
  onSaved: () => void;
  onCancel: () => void;
}

export function EntryForm({
  joinCode,
  me,
  isFull,
  onStart,
  onSend,
  onSaved,
  onCancel,
}: Props) {
  const router = useRouter();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const firstSelect = useRef<HTMLSelectElement>(null);
  const mainButton = useRef<HTMLButtonElement>(null);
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
      // new page turns this form into one for joining, and says so.
      if (answer.errors?.isAdult && me) router.refresh();
      return answer;
    },
    {},
  );
  const { errors = {} } = result;
  const waiting = me ? "Saving…" : "Joining…";
  useSending(pending);

  const hasEntry = me !== null;
  const [hadEntry, setHadEntry] = useState(hasEntry);
  if (hasEntry && !hadEntry) setHadEntry(true);
  const { closedMessage, hasLostFocus } = useUpdates();
  const isClosed = closedMessage !== undefined || result.isClosed;
  const news = closedMessage ?? (hasEntry ? undefined : explainPage(isFull, hadEntry));
  // An answer and news about the session take each other's place. An entry that
  // appears is news too, because joining may have worked after all.
  const [shown, setShown] = useState({ result, news, hasEntry, message: news });
  if (shown.result !== result) {
    setShown({ result, news, hasEntry, message: result.message ?? news });
  } else if (shown.news !== news || shown.hasEntry !== hasEntry) {
    setShown({ result, news, hasEntry, message: news });
  }

  useEffect(() => {
    // Catches a choice made before the page became interactive.
    if (firstSelect.current) setFirstChoice(firstSelect.current.value);
  }, []);

  const lastExplained = useRef(result);
  useEffect(() => {
    // Once for each answer. The page can change later for other reasons.
    if (lastExplained.current === result) return;
    const mistake = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!mistake) return;
    mistake.focus();
    lastExplained.current = result;
    // Also when `me` goes, because that adds the question about age.
  }, [result, me]);

  const lastHadEntry = useRef(hasEntry);
  useEffect(() => {
    // Cancel goes with the entry, and the question about age when there is one.
    if (lastHadEntry.current !== hasEntry && hasLostFocus()) mainButton.current?.focus();
    lastHadEntry.current = hasEntry;
  }, [hasEntry, hasLostFocus]);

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
      // Not every browser gives focus to a checkbox that is pressed.
      onFocus={() => {
        if (!pending) onStart();
      }}
      onChange={() => {
        if (!pending) onStart();
      }}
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
          aria-describedby={`${id}-willingToSub-note`}
          className="size-6 shrink-0"
        />
        <div>
          <label htmlFor={`${id}-willingToSub`}>I&apos;m willing to be a sub</label>
          <p id={`${id}-willingToSub-note`} className="text-sm text-muted">
            There are only subs in a team of 8 or more.
          </p>
        </div>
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
          Everyone with the link can see your name and, once positions are assigned, your
          team, your position and whether you&apos;re a sub. Only the host can see your
          choices.
        </p>
      )}
      <Problem message={shown.message} isWaiting={pending} />
      <div className="flex flex-wrap gap-3">
        {/* Not `disabled`, which would make keyboard users lose their place. */}
        <button ref={mainButton} aria-disabled={pending} className={mainButtonStyle}>
          {pending ? waiting : me ? "Save changes" : "Join"}
        </button>
        {me && (
          <button
            type="button"
            aria-disabled={pending}
            onClick={() => {
              if (pending) return;
              if (!isClosed) return onCancel();
              // Together, so that the entry doesn't show before the page says
              // that the session isn't available.
              startTransition(() => {
                onCancel();
                router.refresh();
              });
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
