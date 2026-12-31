import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ListedGame } from "@/accounts/games";
import { TEAM_UNAVAILABLE, UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { GameList } from "@/accounts/screens/game-list";
import { Roster } from "@/accounts/screens/roster";
import { SignInHint } from "@/accounts/screens/sign-in-hint";
import { TeamSize } from "@/accounts/screens/team-size";
import { TeamTabs } from "@/accounts/screens/team-tabs";
import { getAccount } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import { isId, managePath, type Team } from "@/accounts/teams";
import { timeZoneLabel } from "@/accounts/time-zones";

// Every part of this page depends on who is signed in.
export const instant = false;

export default async function TeamPage({ params }: PageProps<"/account/teams/[teamId]">) {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const { teamId } = await params;
  const account = await getAccount(async (read) =>
    isId(teamId)
      ? Promise.all([
          read<Team>("get_team", { p_team_id: teamId }),
          read<ListedGame[]>("get_games", { p_team_id: teamId }),
        ])
      : null,
  );

  if (account === "unreachable") {
    return (
      <AccountFrame title="Your team">
        <AccountHeading state="unreachable">Your team</AccountHeading>
        <p>{UNREACHABLE}</p>
      </AccountFrame>
    );
  }
  const [team, games] = account?.more ?? [];
  // The same whether the team exists or not, so that nobody can find out.
  if (!account || !team) {
    return (
      <AccountFrame title={TEAM_UNAVAILABLE}>
        <AccountHeading state="unavailable">{TEAM_UNAVAILABLE}</AccountHeading>
        {!account && <SignInHint />}
      </AccountFrame>
    );
  }

  return (
    <AccountFrame title={team.name}>
      <AccountHeading state="team">
        <bdi>{team.name}</bdi>
      </AccountHeading>
      <TeamSize
        playerCount={team.players.length}
        invitesAt={team.isCaptain ? managePath(team.id) : undefined}
      />
      <p>Time zone: {timeZoneLabel(team.timeZone)}</p>
      <TeamTabs
        teamId={team.id}
        // A new team first needs its players.
        firstTab={games?.length ? "schedule" : "roster"}
        schedule={<GameList team={team} games={games ?? []} />}
        roster={<Roster team={team} />}
      />
    </AccountFrame>
  );
}
