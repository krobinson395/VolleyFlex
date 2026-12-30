"use client";

import { useEffect, useRef, useState } from "react";
import { removeEntry } from "../actions";
import { describeChoices, type Entry } from "../entry";
import { ClosingTime } from "./closing-time";
import { HOW_TO_PLAY, JoinForm } from "./join-form";
import { PlayerName } from "./player-name";
import { Problem } from "./problem";
import { RemoveQuestion } from "./remove-question";
import { headingStyle, otherButtonStyle, subheadingStyle } from "./styles";
import { useKeptForm, useUpdates } from "./updates";

const HEADINGS = {
  join: "Join this pickup session",
  full: "This session is full",
  notOpen: "This session is closed to new players",
  joined: "You're in",
  change: "Change your entry",
  remove: "Remove your entry?",
};

interface Props {
  joinCode: string;
  closesAt: string;
  isFull: boolean;
  /** False while the host has closed the session to new players. */
  isOpen: boolean;
  me: Entry | null;
  /** What a player who has joined is told about their place. */
  standing: { place: string | null; note: string | null };
}

/** Everything about this device's own entry: joining, changing and removing it. */
export function EntryPanel({
  joinCode,
  closesAt,
  isFull,
  isOpen,
  me,
  standing,
}: Props) {
  const [step, setStep] = useState<"joined" | "change" | "remove">("joined");
  // A form someone has started stays, with its answers, even if the session fills
  // up, or this device joins or loses its entry in another tab.
  const [keepsForm, setKeepsForm] = useState(false);
  function showEntry() {
    setStep("joined");
    setKeepsForm(false);
  }

  // Someone is told that their entry has gone, unless they asked for it here. Also
  // if the reply was lost.
  const [asked, setAsked] = useState(false);
  const hasEntry = me !== null;
  const [hadEntry, setHadEntry] = useState(hasEntry);
  const [wasRemoved, setWasRemoved] = useState(false);
  if (hadEntry !== hasEntry) {
    setHadEntry(hasEntry);
    setWasRemoved(!hasEntry && !asked);
    setAsked(false);
  }

  let view: keyof typeof HEADINGS = step;
  if (!me) {
    if (keepsForm || step === "change") view = "join";
    else if (!isOpen) view = "notOpen";
    else view = isFull ? "full" : "join";
  } else if (step === "joined" && keepsForm) view = "change";
  const showsForm = view === "join" || view === "change";

  const { mayMoveFocus } = useUpdates();
  useKeptForm(showsForm && keepsForm);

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

      {wasRemoved && (
        <Problem message="Your entry has been removed. If that's a mistake, ask the host." />
      )}

      {view === "notOpen" && <p>{HOW_TO_PLAY}</p>}

      {view === "full" && (
        <p>Every place is taken. If someone leaves, press Refresh to join.</p>
      )}

      {showsForm && (
        <JoinForm
          joinCode={joinCode}
          me={me}
          isFull={isFull}
          isOpen={isOpen}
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
          <RemoveQuestion
            remove={() => {
              setAsked(true);
              return removeEntry(joinCode);
            }}
            onRemoved={showEntry}
            onKeep={() => {
              setAsked(false);
              showEntry();
            }}
            labels={{
              remove: "Yes, remove me",
              waiting: "Yes, remove me",
              keep: "Keep my entry",
            }}
          >
            <p>You can join again later if there&apos;s still a place.</p>
          </RemoveQuestion>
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
