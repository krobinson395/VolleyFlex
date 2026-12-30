"use client";

import { useEffect, useRef, useState } from "react";
import { PlayerName } from "@/pickup/screens/player-name";
import { subheadingStyle } from "@/pickup/screens/styles";
import { teamPath, type Team } from "../teams";
import { InviteLink } from "./invite-link";
import { DeleteTeam, LeaveTeam } from "./leave-team";
import { ManagePlayer } from "./manage-player";
import { Opening } from "./opening";
import { ChangeTeamForm } from "./team-form";

interface Props {
  userId: string;
  team: Team;
  /** The site's address, as the request for the page had it. */
  site: string;
}

/** The players, and everything that someone can do on their team's page. */
export function TeamParts({ userId, team, site }: Props) {
  const { id: teamId, inviteCode, players } = team;
  /** The invite code that may have been replaced, because an answer got lost. */
  const [lostCode, setLostCode] = useState<string | null>(null);

  const heading = useRef<HTMLHeadingElement>(null);
  const lastTeam = useRef(team);
  useEffect(() => {
    // The page changed in place, and what had focus is gone, for example because the
    // player is, or someone else is the captain now.
    if (lastTeam.current !== team && document.activeElement === document.body) {
      heading.current?.focus();
    }
    lastTeam.current = team;
  }, [team]);

  return (
    <>
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <h2 ref={heading} tabIndex={-1} className={subheadingStyle}>
            Players ({players.length})
          </h2>
          {/* The page doesn't update by itself. */}
          <a href={teamPath(teamId)} className="underline">
            Refresh
          </a>
        </div>
        <ul className="flex flex-col gap-1">
          {players.map(({ id, name, isCaptain, isYou }, index) => (
            <li
              key={id ?? index}
              className="flex flex-wrap items-baseline justify-end gap-x-4"
            >
              {/* Long names wrap beside "Manage", which only goes below with large text. */}
              <div className="flex min-w-0 grow basis-32 flex-wrap items-baseline gap-x-4">
                <div className="min-w-0">
                  <PlayerName name={name} isBold />
                </div>
                {isCaptain && <span className="text-muted">Captain</span>}
                {isYou && <span className="text-muted">You</span>}
              </div>
              {id && (
                <Opening label="Manage">
                  {(close) => (
                    <div className="w-full pt-1 pb-4">
                      <ManagePlayer
                        userId={userId}
                        teamId={teamId}
                        player={{ id, name }}
                        onClose={close}
                        onLinkLost={() => setLostCode(inviteCode)}
                      />
                    </div>
                  )}
                </Opening>
              )}
            </li>
          ))}
        </ul>
      </section>
      {inviteCode ? (
        <>
          <InviteLink
            userId={userId}
            teamId={teamId}
            code={inviteCode}
            site={site}
            isLost={lostCode === inviteCode}
            onLost={() => setLostCode(inviteCode)}
          />
          <div>
            <Opening label="Change team">
              {(close) => (
                <ChangeTeamForm
                  userId={userId}
                  team={team}
                  onSaved={close}
                  onCancel={close}
                />
              )}
            </Opening>
          </div>
          <DeleteTeam userId={userId} team={team} />
        </>
      ) : (
        <LeaveTeam userId={userId} team={team} />
      )}
    </>
  );
}
