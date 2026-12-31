"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import type { ActionResult } from "../actions";
import {
  CHOICE_LABELS,
  CHOICES,
  readEntry,
  unchangedParts,
  type Entry,
  type ShownEntry,
} from "../entry";
import { CONNECTION_PROBLEM, Problem } from "./problem";
import { inputStyle, mainButtonStyle, otherButtonStyle } from "./styles";
import { useCancel, useSending, useUpdates } from "./updates";
import type { usePause } from "./use-pause";

const LABELS = {
  own: {
    name: "Your name",
    willingToSub: "I'm willing to be a sub",
    isAdult: "I'm 18 or older",
  },
  host: {
    name: "Name",
    willingToSub: "Willing to be a sub",
    isAdult: "They're 18 or older",
  },
};

interface Props {
  /** Whether people fill it in about themselves, or the host about someone else. */
  kind: keyof typeof LABELS;
  /**
   * The entry to change, or `null` for a new one, which needs an answer about age.
   * The form starts from it, and an update doesn't change what it shows.
   */
  entry: Entry | null;
  /**
   * What the form is for. When it changes, an older answer and the tick about age
   * go, because they were about something else.
   */
  purpose: string | number;
  /** While the question about age can't be ticked. */
  tickPause?: ReturnType<typeof usePause>;
  /** What to know about the session, whether or not the form is sent. */
  news?: string;
  /** Gives back an empty result when it worked. */
  send: (data: FormData, shown: ShownEntry) => Promise<ActionResult>;
  /** What the main button says. */
  label: string;
  waitingLabel: string;
  onCancel?: () => void;
  cancelLabel?: string;
  /** From the first touch, so that the form can stay with everything typed. */
  onStart?: () => void;
  /** Whenever something is typed or chosen, also while the form is being sent. */
  onChange?: (data: FormData) => void;
  /** What gets focus when the form opens, if what was pressed is gone. */
  focusAtStart?: "form" | "name";
  /** Above the first field. */
  top?: ReactNode;
  /** Just above the messages and buttons. */
  note?: ReactNode;
  /** Adds a "Remove player" button. */
  onRemove?: () => void;
  removeButton?: Ref<HTMLButtonElement>;
  hidden?: boolean;
}

/** The form for an entry: joining, or changing one, or the host doing that. */
export function EntryForm({
  kind,
  entry,
  purpose,
  tickPause,
  news,
  send,
  label,
  waitingLabel,
  onCancel,
  cancelLabel = "Cancel",
  onStart,
  onChange,
  focusAtStart,
  top,
  note,
  onRemove,
  removeButton,
  hidden,
}: Props) {
  const id = useId();
  const labels = LABELS[kind];
  const form = useRef<HTMLFormElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const firstSelect = useRef<HTMLSelectElement>(null);
  const mainButton = useRef<HTMLButtonElement>(null);
  const ageBox = useRef<HTMLInputElement>(null);
  const [start] = useState(entry);
  const [firstChoice, setFirstChoice] = useState<string>(start?.firstChoice ?? "");
  /** What the person hasn't changed, so that saving doesn't change it either. */
  const shownEntry = useRef<ShownEntry>(start ? unchangedParts(start, start) : {});
  const { closedMessage, reportClosed, hasLostFocus, needsFocus } = useUpdates();

  const [result, submit, pending] = useActionState(
    async (_previous: ActionResult, data: FormData): Promise<ActionResult> => {
      const sent = readEntry(data).entry;
      const before = shownEntry.current;
      // Even if the reply is lost, what they changed may be saved. If they change it
      // back, that is a change too.
      if (sent) shownEntry.current = unchangedParts(sent, before);
      try {
        const answer = await send(data, before);
        if (answer.isClosed) startTransition(() => reportClosed(answer.message));
        // Something typed in the meantime is a change to what was just saved.
        if (sent && Object.keys(answer).length === 0) shownEntry.current = sent;
        return answer;
      } catch {
        return { message: CONNECTION_PROBLEM };
      }
    },
    {},
  );
  const { errors = {} } = result;
  useSending(pending);
  const cancel = useCancel(() => onCancel?.());

  // An answer and news about the session take each other's place.
  const latest = closedMessage ?? news;
  const [shown, setShown] = useState({ result, latest, purpose, message: latest });
  if (shown.result !== result) {
    setShown({ result, latest, purpose, message: result.message ?? latest });
  } else if (shown.latest !== latest || shown.purpose !== purpose) {
    setShown({ result, latest, purpose, message: latest });
  }

  useEffect(() => {
    // Catches a choice made before the page became interactive.
    if (firstSelect.current) setFirstChoice(firstSelect.current.value);
  }, []);

  const isNew = useRef(true);
  useEffect(() => {
    if (isNew.current && focusAtStart && needsFocus()) {
      (focusAtStart === "name" ? nameInput : form).current?.focus();
    }
    isNew.current = false;
  }, [focusAtStart, needsFocus]);

  const lastPurpose = useRef(purpose);
  useEffect(() => {
    if (lastPurpose.current !== purpose && ageBox.current) ageBox.current.checked = false;
    lastPurpose.current = purpose;
  }, [purpose]);

  const asksAge = entry === null;
  const lastExplained = useRef(result);
  useEffect(() => {
    // Once for each answer. The page can change later for other reasons.
    if (lastExplained.current === result) return;
    const mistake = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!mistake) return;
    mistake.focus();
    lastExplained.current = result;
    // Also when the question about age is added, because that can be the mistake.
  }, [result, asksAge]);

  const lastAskedAge = useRef(asksAge);
  useEffect(() => {
    // Cancel goes with the entry, and the question about age when there is one.
    if (lastAskedAge.current !== asksAge && hasLostFocus()) mainButton.current?.focus();
    lastAskedAge.current = asksAge;
  }, [asksAge, hasLostFocus]);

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
      hidden={hidden}
      tabIndex={focusAtStart === "form" ? -1 : undefined}
      noValidate
      action={submit}
      onSubmit={(event) => {
        if (pending) event.preventDefault();
      }}
      // React empties a form after its action. This keeps what the person typed.
      onReset={(event) => event.preventDefault()}
      // Not every browser gives focus to a checkbox that is pressed.
      onFocus={() => {
        if (!pending) onStart?.();
      }}
      onChange={(event) => {
        if (!pending) onStart?.();
        onChange?.(new FormData(event.currentTarget));
      }}
      className="flex flex-col gap-5"
    >
      {top}

      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-name`} className="font-semibold">
          {labels.name}
        </label>
        <input
          {...errorProps("name")}
          ref={nameInput}
          required
          autoComplete={kind === "own" ? "nickname" : "off"}
          defaultValue={start?.name}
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
          defaultValue={start?.firstChoice}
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
          defaultValue={start?.secondChoice ?? ""}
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
          defaultChecked={start?.willingToSub}
          aria-describedby={`${id}-willingToSub-note`}
          className="size-6 shrink-0"
        />
        <div>
          <label htmlFor={`${id}-willingToSub`}>{labels.willingToSub}</label>
          <p id={`${id}-willingToSub-note`} className="text-sm text-muted">
            There are only subs in a team of 8 or more.
          </p>
        </div>
      </div>

      {asksAge && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-3">
            <input
              {...errorProps("isAdult")}
              ref={ageBox}
              type="checkbox"
              required
              // Not `disabled`, which would make keyboard users lose their place.
              aria-disabled={tickPause?.isPaused ?? false}
              onChange={(event) => {
                if (!tickPause?.isPaused) return;
                event.target.checked = false;
                tickPause.press();
              }}
              className="size-6 shrink-0 aria-disabled:opacity-60"
            />
            <label htmlFor={`${id}-isAdult`}>{labels.isAdult}</label>
          </div>
          {errorText("isAdult")}
        </div>
      )}

      {note}
      <Problem message={shown.message} isWaiting={pending} />
      <div className="flex flex-wrap gap-3">
        {/* Not `disabled`, which would make keyboard users lose their place. */}
        <button ref={mainButton} aria-disabled={pending} className={mainButtonStyle}>
          {pending ? waitingLabel : label}
        </button>
        {onCancel && (
          <button
            type="button"
            aria-disabled={pending}
            onClick={() => {
              if (!pending) cancel();
            }}
            className={otherButtonStyle}
          >
            {cancelLabel}
          </button>
        )}
        {onRemove && (
          <button
            ref={removeButton}
            type="button"
            aria-disabled={pending}
            onClick={() => {
              if (!pending) onRemove();
            }}
            className={otherButtonStyle}
          >
            Remove player
          </button>
        )}
        <span role="status" className="sr-only">
          {pending && waitingLabel}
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
