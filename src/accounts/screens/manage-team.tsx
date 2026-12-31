"use client";

import { useEffect, useRef, useState } from "react";
import { PlayerName } from "@/pickup/screens/player-name";
import { subheadingStyle } from "@/pickup/screens/styles";
import type { Team } from "../teams";
import { InviteLink } from "./invite-link";
import { DeleteTeam, LeaveTeam } from "./leave-team";
import { ManagePlayer } from "./manage-player";
import { Opening } from "./opening";
import { ChangeTeamForm } from "./team-form";

interface Props {
  userId: string;
  team: Team;
  hasGames: boolean;
  /** The site's address, as the request for the page had it. */
  site: string;
}

/** Everything that the captain or a player can do about their team. */
export function ManageTeam({ userId, team, hasGames, site }: Props) {
  const { id: teamId, inviteCode, players } = team;
  /** The invite code that may have been replaced, because an answer got lost. */
  const [lostCode, setLostCode] = useState<string | null>(null);

  const heading = useRef<HTMLHeadingElement>(null);
  /** What has the focus in the list. React sends no blur when it goes with its player. */
  const focused = useRef<Element | null>(null);
  useEffect(() => {
    if (!focused.current || focused.current.isConnected) return;
    focused.current = null;
    // When this heading goes too, the one of the page gets the focus.
    heading.current?.focus();
  }, [team]);

  if (!inviteCode) return <LeaveTeam userId={userId} team={team} />;
  return (
    <>
      <InviteLink
        userId={userId}
        teamId={teamId}
        code={inviteCode}
        site={site}
        isLost={lostCode === inviteCode}
        onLost={() => setLostCode(inviteCode)}
      />
      {players.length > 1 && (
        <section className="flex flex-col gap-3">
          <h2 ref={heading} tabIndex={-1} className={subheadingStyle}>
            Players
          </h2>
          <ul
            onFocus={(event) => {
              focused.current = event.target;
            }}
            onBlur={() => {
              focused.current = null;
            }}
            className="flex flex-col gap-1"
          >
            {players.map(
              ({ id, name }) =>
                // Every player except the captain has one.
                id && (
                  <li
                    key={id}
                    className="flex flex-wrap items-baseline justify-end gap-x-4"
                  >
                    {/* Long names wrap beside "Manage", which only goes below with large
                        text. */}
                    <div className="min-w-0 grow basis-32">
                      <PlayerName name={name} isBold />
                    </div>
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
                  </li>
                ),
            )}
          </ul>
        </section>
      )}
      <div>
        <Opening label="Change team">
          {(close) => (
            <ChangeTeamForm
              userId={userId}
              team={team}
              hasGames={hasGames}
              onSaved={close}
              onCancel={close}
            />
          )}
        </Opening>
      </div>
      <DeleteTeam userId={userId} team={team} hasGames={hasGames} />
    </>
  );
}
