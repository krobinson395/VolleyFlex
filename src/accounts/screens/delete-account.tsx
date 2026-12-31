"use client";

import {
  createContext,
  startTransition,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { deleteAccount } from "../actions";
import { managePath, type TeamSummary } from "../teams";
import { DeleteForm } from "./delete-form";
import { isTooSoon, useIsPaused, useMovesPage, useOpened } from "./moves";
import { Opening } from "./opening";
import { TeamLink } from "./team-link";

const DeletedContext = createContext(() => {});

interface AreaProps {
  isSignedOut: boolean;
  children: ReactNode;
}

/**
 * Goes around everything below the heading of the account page. It stays when the account
 * is deleted and the page changes, so it can say so, until the page is opened again.
 */
export function DeletedArea({ isSignedOut, children }: AreaProps) {
  const [isDeleted, setIsDeleted] = useState(false);
  return (
    <DeletedContext value={() => setIsDeleted(true)}>
      {isDeleted && isSignedOut && <p className="font-medium">Your account is deleted.</p>}
      {children}
    </DeletedContext>
  );
}

interface Props {
  userId: string;
  /** Every team they are on. */
  teams: TeamSummary[];
}

/** The button "Delete account", and what it opens. Goes inside a `DeletedArea`. */
export function DeleteAccount({ userId, teams }: Props) {
  const ledTeams = teams.filter(({ isCaptain }) => isCaptain);
  return (
    <div>
      <Opening label="Delete account">
        {(close) =>
          ledTeams.length > 0 ? (
            <StillCaptain teams={ledTeams} onClose={close} />
          ) : (
            <DeleteAccountForm userId={userId} teamCount={teams.length} onClose={close} />
          )
        }
      </Opening>
    </div>
  );
}

interface StillCaptainProps {
  teams: TeamSummary[];
  onClose: () => void;
}

/** A captain has to do something about each of their teams first. */
function StillCaptain({ teams, onClose }: StillCaptainProps) {
  useMovesPage();
  const isPaused = useIsPaused();
  const box = useRef<HTMLDivElement>(null);
  useOpened(box);
  return (
    <div ref={box} tabIndex={-1} className="flex flex-col items-start gap-3">
      <p>
        {teams.length === 1 ? "You lead this team." : "You lead these teams."} Make someone
        else the captain or delete the team first, and then you can delete your account.
      </p>
      <ul className="flex w-full flex-col gap-3">
        {teams.map((team) => (
          <li key={team.id}>
            <TeamLink team={team} href={managePath(team.id)} />
          </li>
        ))}
      </ul>
      <button
        type="button"
        aria-disabled={isPaused}
        onClick={() => {
          if (!isTooSoon()) onClose();
        }}
        className={otherButtonStyle}
      >
        Close
      </button>
    </div>
  );
}

interface FormProps {
  userId: string;
  teamCount: number;
  onClose: () => void;
}

function DeleteAccountForm({ userId, teamCount, onClose }: FormProps) {
  const tellDeleted = useContext(DeletedContext);
  const teams = teamCount === 1 ? "team" : `${teamCount} teams`;
  return (
    <DeleteForm
      confirm={async () => {
        const answer = await deleteAccount(userId);
        if (answer.isDeleted) startTransition(tellDeleted);
        // For a new captain, `StillCaptain` takes the place of this form.
        return answer;
      }}
      onClose={onClose}
      label="Delete account"
      cancelLabel="Keep my account"
      maybeDone="If you deleted your account, it's gone. If not, "
      todo="delete it"
      outcome="nothing was deleted"
    >
      <p>
        This permanently deletes your account and your name
        {teamCount > 0 && `, and takes you off your ${teams}`}. It can&apos;t be undone.
      </p>
    </DeleteForm>
  );
}
