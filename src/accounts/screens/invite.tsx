import { MAX_PLAYERS } from "@/matching/rules";
import { PlayerName } from "@/pickup/screens/player-name";
import { nameBoxStyle } from "@/pickup/screens/styles";
import { inviteState, teamPath, type Invite } from "../teams";
import { InviteButtons } from "./invite-buttons";

/** The heading of an invite. Without an `invite`, the link is wrong or was reset. */
export function InviteTitle({ invite }: { invite: Invite | null }) {
  if (!invite) return "Team invite";
  if (invite.teamId) return "You're already on this team";
  const name = <bdi>{invite.teamName}</bdi>;
  return invite.isFull ? name : <>Join {name}?</>;
}

interface Props {
  invite: Invite | null;
  code: string;
  userId: string;
  displayName: string;
  /** Whether it was kept while signing in, and can be put away. */
  isKept?: boolean;
}

/** What goes below the heading of an invite, for someone who has finished signing up. */
export function InviteDetails({ invite, code, userId, displayName, isKept = false }: Props) {
  const canJoin = inviteState(invite) === "open";
  return (
    <>
      {!invite && <p>This invite link doesn&apos;t work. Ask your captain for a new one.</p>}
      {invite?.teamId && (
        <p className={nameBoxStyle}>
          <a href={teamPath(invite.teamId)} className="underline">
            Open <bdi>{invite.teamName}</bdi>
          </a>
        </p>
      )}
      {invite && !invite.teamId && (
        <div>
          <PlayerName name={invite.captainName} before="Captain: " />
          {canJoin ? (
            <PlayerName
              name={displayName}
              before="Your teammates will see your name, "
              after="."
            />
          ) : (
            <p>This team is full. It already has {MAX_PLAYERS} players.</p>
          )}
        </div>
      )}
      {(canJoin || isKept) && (
        <InviteButtons
          // Gives another account or invite buttons of its own, without an old answer.
          key={`${userId} ${code}`}
          userId={userId}
          code={code}
          canJoin={canJoin}
          isKept={isKept}
        />
      )}
    </>
  );
}
