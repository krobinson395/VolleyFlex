"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useRef,
  useState,
} from "react";
import { removeEntry, type ActionResult } from "../actions";
import { describeChoices, type Entry } from "../entry";
import { ClosingTime } from "./closing-time";
import { EntryForm } from "./entry-form";
import { PlayerName } from "./player-name";
import { CONNECTION_PROBLEM, Problem } from "./problem";
import {
  headingStyle,
  mainButtonStyle,
  otherButtonStyle,
  subheadingStyle,
} from "./styles";
import { useSending, useUpdates } from "./updates";

const HEADINGS = {
  join: "Join this pickup session",
  full: "This session is full",
  joined: "You're in",
  change: "Change your entry",
  remove: "Remove your entry?",
};

interface Props {
  joinCode: string;
  closesAt: string;
  isFull: boolean;
  me: Entry | null;
  /** What a player who has joined is told about their place. */
  standing: { place: string | null; note: string | null };
}

/** Everything about this device's own entry: joining, changing and removing it. */
export function EntryPanel({ joinCode, closesAt, isFull, me, standing }: Props) {
  const [step, setStep] = useState<"joined" | "change" | "remove">("joined");
  // A form someone has started stays, with its answers, even if the session fills
  // up, or this device joins or loses its entry in another tab.
  const [keepsForm, setKeepsForm] = useState(false);
  function showEntry() {
    setStep("joined");
    setKeepsForm(false);
  }

  let view: keyof typeof HEADINGS = step;
  if (!me) view = isFull && !keepsForm && step !== "change" ? "full" : "join";
  else if (step === "joined" && keepsForm) view = "change";
  const showsForm = view === "join" || view === "change";

  const { setHasStartedForm, mayMoveFocus } = useUpdates();
  const isStarted = showsForm && keepsForm;
  useEffect(() => {
    setHasStartedForm(isStarted);
  }, [setHasStartedForm, isStarted]);

  // Moves keyboard and screen reader users along when the screen changes. While
  // the form stays, it moves them to its own mistakes instead.
  const heading = useRef<HTMLHeadingElement>(null);
  const screen = showsForm ? "form" : view;
  const lastScreen = useRef(screen);
  useEffect(() => {
    if (lastScreen.current !== screen && mayMoveFocus()) heading.current?.focus();
    lastScreen.current = screen;
  }, [screen, mayMoveFocus]);

  return (
    <section className="flex flex-col gap-5">
      <h1 ref={heading} tabIndex={-1} className={headingStyle}>
        {HEADINGS[view]}
      </h1>

      {view === "full" && (
        <p>Every place is taken. If someone leaves, press Refresh to join.</p>
      )}

      {showsForm && (
        <EntryForm
          joinCode={joinCode}
          me={me}
          isFull={isFull}
          onStart={() => setKeepsForm(true)}
          onSend={() => setKeepsForm(true)}
          onSaved={showEntry}
          onCancel={showEntry}
        />
      )}

      {me && view === "joined" && (
        <>
          {standing.place && <p className={subheadingStyle}>{standing.place}</p>}
          {standing.note && <p>{standing.note}</p>}
          <EntryDetails entry={me} />
          <p>
            To make changes later, open the same link on this device. The session
            closes <ClosingTime closesAt={closesAt} />.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setStep("change")}
              className={otherButtonStyle}
            >
              Change my entry
            </button>
            <button
              type="button"
              onClick={() => setStep("remove")}
              className={otherButtonStyle}
            >
              Remove my entry
            </button>
          </div>
        </>
      )}

      {me && view === "remove" && (
        <>
          <EntryDetails entry={me} />
          <RemoveQuestion joinCode={joinCode} onDone={showEntry} />
        </>
      )}
    </section>
  );
}

function EntryDetails({ entry }: { entry: Entry }) {
  return (
    <div>
      <PlayerName name={entry.name} isBold />
      <p>{describeChoices(entry)}</p>
      <p>{entry.willingToSub ? "Willing to be a sub" : "Prefers not to be a sub"}</p>
    </div>
  );
}

function RemoveQuestion({
  joinCode,
  onDone,
}: {
  joinCode: string;
  onDone: () => void;
}) {
  const [{ message }, remove, pending] = useActionState(
    async (): Promise<ActionResult> => {
      try {
        const result = await removeEntry(joinCode);
        if (!result.message) startTransition(onDone);
        return result;
      } catch {
        return { message: CONNECTION_PROBLEM };
      }
    },
    {},
  );
  useSending(pending);
  return (
    <form
      action={remove}
      onSubmit={(event) => {
        if (pending) event.preventDefault();
      }}
      className="flex flex-col gap-5"
    >
      <p>You can join again later if there&apos;s still a place.</p>
      <Problem message={message} isWaiting={pending} />
      <div className="flex flex-wrap gap-3">
        {/* Not `disabled`, which would make keyboard users lose their place. */}
        <button aria-disabled={pending} className={mainButtonStyle}>
          Yes, remove me
        </button>
        <button
          type="button"
          aria-disabled={pending}
          onClick={() => {
            if (!pending) onDone();
          }}
          className={otherButtonStyle}
        >
          Keep my entry
        </button>
      </div>
    </form>
  );
}
