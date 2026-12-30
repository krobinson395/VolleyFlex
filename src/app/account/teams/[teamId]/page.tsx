import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { TEAM_UNAVAILABLE, UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { CaptainTools } from "@/accounts/screens/captain-tools";
import { getAccount, siteOf } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import { isTeamId, teamPath, type Team } from "@/accounts/teams";
import { timeZoneLabel } from "@/accounts/time-zones";
import { MAX_PLAYERS, MIN_PLAYERS } from "@/matching/rules";
import { PlayerName } from "@/pickup/screens/player-name";
import {
  headingStyle,
  nameBoxStyle,
  subheadingStyle,
  warningStyle,
} from "@/pickup/screens/styles";

// Every part of this page depends on who is signed in.
export const instant = false;

export default async function TeamPage({ params }: PageProps<"/account/teams/[teamId]">) {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const { teamId } = await params;
  const account = await getAccount(async (read) =>
    isTeamId(teamId) ? read<Team>("get_team", { p_team_id: teamId }) : null,
  );

  if (account === "unreachable") {
    return (
      <AccountFrame title="Your team">
        <h1 className={headingStyle}>Your team</h1>
        <p>{UNREACHABLE}</p>
      </AccountFrame>
    );
  }
  const team = account?.more;
  // The same whether the team exists or not, so that nobody can find out.
  if (!team) {
    return (
      <AccountFrame title={TEAM_UNAVAILABLE}>
        <h1 className={headingStyle}>{TEAM_UNAVAILABLE}</h1>
        {!account && (
          <p>
            If you&apos;re on this team,{" "}
            <a href="/account" className="underline">
              sign in
            </a>
            .
          </p>
        )}
      </AccountFrame>
    );
  }

  const { name, timeZone, inviteCode, players } = team;
  const missing = MIN_PLAYERS - players.length;
  return (
    <AccountFrame title={name}>
      <h1 className={`${headingStyle} ${nameBoxStyle}`}>
        <bdi>{name}</bdi>
      </h1>
      {missing > 0 && (
        <p className={warningStyle}>
          This team is incomplete. It needs {missing} more{" "}
          {missing === 1 ? "player" : "players"}.
        </p>
      )}
      {players.length >= MAX_PLAYERS && <p className="font-medium">This team is full.</p>}
      <p>Time zone: {timeZoneLabel(timeZone)}</p>
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <h2 className={subheadingStyle}>Players ({players.length})</h2>
          {/* The page doesn't update by itself. */}
          <a href={teamPath(team.id)} className="underline">
            Refresh
          </a>
        </div>
        <ul className="flex flex-col gap-1">
          {players.map((player, index) => (
            <li key={index} className="flex flex-wrap items-baseline gap-x-4">
              <div className="min-w-0">
                <PlayerName name={player.name} isBold />
              </div>
              {player.isCaptain && <span className="text-muted">Captain</span>}
              {player.isYou && <span className="text-muted">You</span>}
            </li>
          ))}
        </ul>
      </section>
      {inviteCode && (
        <CaptainTools
          // Gives another account a page of its own, instead of this one's open form.
          key={account.userId}
          userId={account.userId}
          team={{ ...team, inviteCode }}
          site={siteOf(await headers())}
        />
      )}
    </AccountFrame>
  );
}
