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
import { headingStyle, mainButtonStyle, otherButtonStyle } from "./styles";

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
}

/** Everything about this device's own entry: joining, changing and removing it. */
export function EntryPanel({ joinCode, closesAt, isFull, me }: Props) {
  const [step, setStep] = useState<"joined" | "change" | "remove">("joined");
  // A form that has been sent stays, with its answers, if there is no place left.
  const [keepsForm, setKeepsForm] = useState(false);
  function showEntry() {
    setStep("joined");
    setKeepsForm(false);
  }

  let view: keyof typeof HEADINGS = step;
  if (!me) view = isFull && !keepsForm ? "full" : "join";
  const showsForm = view === "join" || view === "change";

  // Moves keyboard and screen reader users along when the screen changes. While
  // the form stays, it moves them to its own mistakes instead.
  const heading = useRef<HTMLHeadingElement>(null);
  const screen = showsForm ? "form" : view;
  const lastScreen = useRef(screen);
  useEffect(() => {
    if (lastScreen.current !== screen) heading.current?.focus();
    lastScreen.current = screen;
  }, [screen]);

  return (
    <section className="flex flex-col gap-5">
      <h1 ref={heading} tabIndex={-1} className={headingStyle}>
        {HEADINGS[view]}
      </h1>

      {view === "full" && (
        <p>Every place is taken. If someone leaves, you can reload this page to join.</p>
      )}

      {showsForm && (
        <EntryForm
          joinCode={joinCode}
          me={me}
          onSend={() => setKeepsForm(true)}
          onSaved={showEntry}
          onCancel={showEntry}
        />
      )}

      {me && view === "joined" && (
        <>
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
