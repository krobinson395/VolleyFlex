"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { MAX_PLAYERS } from "@/matching/rules";
import { LinkField } from "@/pickup/screens/link-field";
import { Problem as ProblemText } from "@/pickup/screens/problem";
import {
  mainButtonStyle,
  otherButtonStyle,
  subheadingStyle,
} from "@/pickup/screens/styles";
import { usePause } from "@/pickup/screens/use-pause";
import type { Problem } from "../change";
import { resetInvite } from "../team-actions";
import { invitePath, teamPath, type Team } from "../teams";
import { SessionProblem } from "./session-problem";
import { ChangeTeamForm } from "./team-form";

interface Props {
  userId: string;
  team: Team & { inviteCode: string };
  /** The site's address, as the request for the page had it. */
  site: string;
}

/** What only the captain sees: the invite link, and changing the team. */
export function CaptainTools({ userId, team, site }: Props) {
  const [isResetting, setIsResetting] = useState(false);
  const [isChanging, setIsChanging] = useState(false);
  /** What closed last. Always a new object, so that each time counts. */
  const [closed, setClosed] = useState<{ what: "question" | "form" } | null>(null);
  // The page moves then, so a double tap could hit a button that wasn't there before.
  const { isPaused } = usePause(closed);

  const resetButton = useRef<HTMLButtonElement>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // What had focus went with it.
    if (closed) (closed.what === "form" ? changeButton : resetButton).current?.focus();
  }, [closed]);

  const closeForm = () => {
    setIsChanging(false);
    setClosed({ what: "form" });
  };

  const [copied, setCopied] = useState({ code: "", result: "" });
  /** The code that may have been replaced, because the answer got lost. */
  const [lostCode, setLostCode] = useState<string>();
  return (
    <>
      <section className="flex flex-col gap-3">
        <h2 className={subheadingStyle}>Invite players</h2>
        {lostCode === team.inviteCode ? (
          <MaybeReset teamId={team.id} />
        ) : (
          <>
            <LinkField
              label="Invite link"
              site={site}
              path={invitePath(team.inviteCode)}
              isMain
              // "Copied" was about the old link once it is reset.
              result={copied.code === team.inviteCode ? copied.result : ""}
              onCopy={(result) => setCopied({ code: team.inviteCode, result })}
            />
            <p className="text-muted">
              Anyone with this link can see your name and join, until the team has{" "}
              {MAX_PLAYERS} players or you reset the link.
            </p>
            {isResetting ? (
              <ResetQuestion
                userId={userId}
                teamId={team.id}
                lastClosed={closed}
                onClose={() => {
                  setIsResetting(false);
                  setClosed({ what: "question" });
                }}
                onLost={() => {
                  setIsResetting(false);
                  setLostCode(team.inviteCode);
                }}
              />
            ) : (
              <button
                ref={resetButton}
                type="button"
                // Not `disabled`, which would make keyboard users lose their place.
                aria-disabled={isPaused}
                onClick={() => {
                  if (!isPaused) setIsResetting(true);
                }}
                className={`${otherButtonStyle} self-start`}
              >
                Reset invite link
              </button>
            )}
          </>
        )}
      </section>
      {isChanging ? (
        <ChangeTeamForm
          userId={userId}
          team={team}
          onSaved={closeForm}
          onCancel={closeForm}
        />
      ) : (
        <button
          ref={changeButton}
          type="button"
          aria-disabled={isPaused}
          onClick={() => {
            if (!isPaused) setIsChanging(true);
          }}
          className={`${otherButtonStyle} self-start`}
        >
          Change team
        </button>
      )}
    </>
  );
}

interface QuestionProps {
  userId: string;
  teamId: string;
  /** What else closed last on the page. */
  lastClosed: object | null;
  onClose: () => void;
  /** Nobody can know whether the link was reset. */
  onLost: () => void;
}

/** Asks before the invite link is reset. */
function ResetQuestion({ userId, teamId, lastClosed, onClose, onLost }: QuestionProps) {
  const [result, reset, pending] = useActionState(async (): Promise<Problem> => {
    try {
      const answer = await resetInvite(userId, teamId);
      if (answer.isLost) startTransition(onLost);
      else if (Object.keys(answer).length === 0) startTransition(onClose);
      return answer;
    } catch {
      startTransition(onLost);
      return {};
    }
  }, {});
  // A double tap on "Reset invite link" could otherwise answer before anyone has read
  // the question.
  const { isPaused } = usePause(lastClosed ?? "opened");
  const question = useRef<HTMLFormElement>(null);
  useEffect(() => question.current?.focus(), []);
  return (
    <form
      ref={question}
      tabIndex={-1}
      action={reset}
      onSubmit={(event) => {
        if (pending || isPaused) event.preventDefault();
      }}
      className="flex flex-col gap-3"
    >
      <p>The old link will stop working. Everyone who has joined stays on the team.</p>
      <div>
        <ProblemText message={result.message} isWaiting={pending} />
        <SessionProblem
          problem={result.problem}
          isWaiting={pending}
          todo="reset the link"
          outcome="the link wasn't reset"
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <button aria-disabled={pending || isPaused} className={mainButtonStyle}>
          {pending ? "Resetting…" : "Yes, reset it"}
        </button>
        <button
          type="button"
          aria-disabled={pending}
          onClick={() => {
            if (!pending) onClose();
          }}
          className={otherButtonStyle}
        >
          Keep it
        </button>
      </div>
    </form>
  );
}

/** Instead of the invite link, because it may not work anymore. */
function MaybeReset({ teamId }: { teamId: string }) {
  const link = useRef<HTMLAnchorElement>(null);
  // The button that was pressed is gone.
  useEffect(() => link.current?.focus(), []);
  return (
    <p className="font-medium text-danger">
      The link may have been reset.{" "}
      <a ref={link} href={teamPath(teamId)} className="underline">
        Reload this page
      </a>{" "}
      to see the one that works.
    </p>
  );
}
